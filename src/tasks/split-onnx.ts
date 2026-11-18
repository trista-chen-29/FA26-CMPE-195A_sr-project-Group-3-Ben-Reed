// Rewrites an ONNX file so its large tensors live outside the graph, without
// copying them: each one points back at its own bytes in the original file, which
// then doubles as the weights file. ONNX Runtime can then upload weights straight
// to the GPU, where an embedded model would first pass through the WASM heap.
// Field numbers are from onnx.proto.

const MODEL_GRAPH = 7;
const GRAPH_NODE = 1;
const GRAPH_INITIALIZER = 5;
const NODE_INPUT = 1;
const NODE_OUTPUT = 2;
const NODE_NAME = 3;
const NODE_OP_TYPE = 4;
const TENSOR_DIMS = 1;
const TENSOR_DATA_TYPE = 2;
const TENSOR_NAME = 8;
const TENSOR_RAW_DATA = 9;
const TYPE_INT64 = 7;
const TENSOR_EXTERNAL_DATA = 13;
const TENSOR_DATA_LOCATION = 14;
const LOCATION_EXTERNAL = 1;
const WIRE_VARINT = 0;
const WIRE_64_BIT = 1;
const WIRE_LENGTH = 2;
const WIRE_32_BIT = 5;

// Matches onnx's own default: small tensors aren't worth a separate read.
const MIN_EXTERNAL_BYTES = 1024;

type Field = {
  number: number;
  wire: number;
  from: number; // start of the tag
  start: number; // start of the value
  end: number;
};

function readVarint(bytes: Uint8Array, at: number): [number, number] {
  let value = 0;
  let scale = 1;
  let position = at;
  let byte: number;
  do {
    if (position >= bytes.length) throw new Error('Truncated ONNX file.');
    byte = bytes[position++];
    value += (byte & 127) * scale;
    scale *= 128;
  } while (byte & 128);
  return [value, position];
}

function* fieldsOf(bytes: Uint8Array, from: number, to: number) {
  let position = from;
  while (position < to) {
    const [tag, afterTag] = readVarint(bytes, position);
    const wire = tag % 8;
    let start = afterTag;
    let end: number;
    if (wire === WIRE_VARINT) end = readVarint(bytes, afterTag)[1];
    else if (wire === WIRE_64_BIT) end = afterTag + 8;
    else if (wire === WIRE_32_BIT) end = afterTag + 4;
    else if (wire === WIRE_LENGTH) {
      const [length, afterLength] = readVarint(bytes, afterTag);
      start = afterLength;
      end = afterLength + length;
    } else throw new Error('Unsupported ONNX wire type.');
    if (end > to) throw new Error('Truncated ONNX file.');
    const field: Field = {
      number: Math.floor(tag / 8),
      wire,
      from: position,
      start,
      end,
    };
    yield field;
    position = end;
  }
}

function varint(value: number): Uint8Array {
  const out: number[] = [];
  let rest = value;
  while (rest >= 128) {
    out.push((rest % 128) | 128);
    rest = Math.floor(rest / 128);
  }
  out.push(rest);
  return Uint8Array.from(out);
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const lengthField = (number: number, body: Uint8Array) =>
  concat([varint(number * 8 + WIRE_LENGTH), varint(body.length), body]);

const stringField = (number: number, value: string) =>
  lengthField(number, new TextEncoder().encode(value));

const externalEntry = (key: string, value: string) =>
  lengthField(
    TENSOR_EXTERNAL_DATA,
    concat([stringField(1, key), stringField(2, value)]),
  );

const isLength = (field: Field, number: number) =>
  field.number === number && field.wire === WIRE_LENGTH;

function splitTensor(
  bytes: Uint8Array,
  tensor: Field,
  location: string,
): Uint8Array {
  const kept: Uint8Array[] = [];
  let raw: Field | undefined;
  for (const field of fieldsOf(bytes, tensor.start, tensor.end)) {
    if (
      isLength(field, TENSOR_RAW_DATA) &&
      field.end - field.start >= MIN_EXTERNAL_BYTES
    )
      raw = field;
    else kept.push(bytes.subarray(field.from, field.end));
  }
  if (!raw) return bytes.subarray(tensor.from, tensor.end);
  return lengthField(
    GRAPH_INITIALIZER,
    concat([
      ...kept,
      externalEntry('location', location),
      externalEntry('offset', String(raw.start)),
      externalEntry('length', String(raw.end - raw.start)),
      varint(TENSOR_DATA_LOCATION * 8 + WIRE_VARINT),
      varint(LOCATION_EXTERNAL),
    ]),
  );
}

type NodeInfo = {
  name: string;
  op: string;
  inputs: string[];
  outputs: string[];
};

function nodeInfo(bytes: Uint8Array, node: Field): NodeInfo {
  const decoder = new TextDecoder();
  const info: NodeInfo = { name: '', op: '', inputs: [], outputs: [] };
  for (const field of fieldsOf(bytes, node.start, node.end)) {
    if (field.wire !== WIRE_LENGTH) continue;
    const text = decoder.decode(bytes.subarray(field.start, field.end));
    if (field.number === NODE_INPUT) info.inputs.push(text);
    if (field.number === NODE_OUTPUT) info.outputs.push(text);
    if (field.number === NODE_NAME) info.name = text;
    if (field.number === NODE_OP_TYPE) info.op = text;
  }
  return info;
}

// The output layer multiplies by a transposed copy of the 311 MB embedding
// table. ONNX Runtime builds that copy on the CPU at load, which grows the WASM
// heap by both tables for good, and then keeps the copy on the GPU too. Here the
// table is used as it is and the small hidden state is transposed instead. A
// MatMul keeps the replies identical; Gemm with transB changed one in 78. The
// layer also scored every input token though generation reads only the last, so
// a Slice keeps just that position. On an Iris Xe this freed about 1 GB.
const OUTPUT_LAYER = '/lm_head/MatMul';
const OUT = 'catch/output_layer';

const int64Tensor = (name: string, value: bigint) => {
  const raw = new Uint8Array(8);
  new DataView(raw.buffer).setBigInt64(0, value, true);
  return lengthField(
    GRAPH_INITIALIZER,
    concat([
      varint(TENSOR_DIMS * 8 + WIRE_VARINT),
      varint(1),
      varint(TENSOR_DATA_TYPE * 8 + WIRE_VARINT),
      varint(TYPE_INT64),
      stringField(TENSOR_NAME, name),
      lengthField(TENSOR_RAW_DATA, raw),
    ]),
  );
};

const newNode = (op: string, inputs: string[], output: string) =>
  lengthField(
    GRAPH_NODE,
    concat([
      ...inputs.map((input) => stringField(NODE_INPUT, input)),
      stringField(NODE_OUTPUT, output),
      stringField(NODE_NAME, output),
      stringField(NODE_OP_TYPE, op),
    ]),
  );

const outputLayer = (hidden: string, table: string, logits: string) => [
  int64Tensor(`${OUT}/starts`, -1n),
  int64Tensor(`${OUT}/ends`, 0x7fffffffffffffffn),
  int64Tensor(`${OUT}/axis`, 1n),
  newNode(
    'Slice',
    [hidden, `${OUT}/starts`, `${OUT}/ends`, `${OUT}/axis`],
    `${OUT}/last`,
  ),
  // [batch, 1, hidden] → [hidden, batch], then table × that → [vocab, batch].
  newNode('Squeeze', [`${OUT}/last`, `${OUT}/axis`], `${OUT}/rows`),
  newNode('Transpose', [`${OUT}/rows`], `${OUT}/columns`),
  newNode('MatMul', [table, `${OUT}/columns`], `${OUT}/vocab_by_batch`),
  newNode('Transpose', [`${OUT}/vocab_by_batch`], `${OUT}/scores`),
  newNode('Unsqueeze', [`${OUT}/scores`, `${OUT}/axis`], logits),
];

// The output layer and the Transpose that feeds it, if the graph has that shape.
function findOutputLayer(nodes: NodeInfo[]) {
  const layer = nodes.find(
    ({ name, op }) => name === OUTPUT_LAYER && op === 'MatMul',
  );
  if (!layer || layer.inputs.length !== 2) return null;
  const weights = layer.inputs[1];
  const transpose = nodes.find(
    ({ op, outputs }) => op === 'Transpose' && outputs[0] === weights,
  );
  const users = nodes.filter(({ inputs }) => inputs.includes(weights));
  if (!transpose || users.length !== 1) return null;
  return { layer, transpose, table: transpose.inputs[0] };
}

export type SplitModel = {
  // The model without its large tensors. The weights file is the original bytes.
  graph: Uint8Array<ArrayBuffer>;
  sigmoidNodes: string[];
};

export function splitOnnx(bytes: Uint8Array, location: string): SplitModel {
  const model: Uint8Array[] = [];
  const sigmoidNodes: string[] = [];
  for (const field of fieldsOf(bytes, 0, bytes.length)) {
    if (!isLength(field, MODEL_GRAPH)) {
      model.push(bytes.subarray(field.from, field.end));
      continue;
    }
    const parts = [...fieldsOf(bytes, field.start, field.end)];
    const nodes = new Map(
      parts
        .filter((part) => isLength(part, GRAPH_NODE))
        .map((part) => [part, nodeInfo(bytes, part)]),
    );
    const output = findOutputLayer([...nodes.values()]);
    const graph: Uint8Array[] = [];
    for (const part of parts) {
      if (isLength(part, GRAPH_INITIALIZER)) {
        graph.push(splitTensor(bytes, part, location));
        continue;
      }
      const node = nodes.get(part);
      if (node?.op === 'Sigmoid') sigmoidNodes.push(node.name);
      if (output && node === output.transpose) continue;
      if (output && node === output.layer) {
        graph.push(
          ...outputLayer(node.inputs[0], output.table, node.outputs[0]),
        );
        continue;
      }
      graph.push(bytes.subarray(part.from, part.end));
    }
    model.push(lengthField(MODEL_GRAPH, concat(graph)));
  }
  return { graph: concat(model), sigmoidNodes };
}
