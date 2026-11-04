// Rewrites an ONNX file so its large tensors live outside the graph, without
// copying them: each one points back at its own bytes in the original file, which
// then doubles as the weights file. ONNX Runtime can then upload weights straight
// to the GPU, where an embedded model would first pass through the WASM heap.
// Field numbers are from onnx.proto.

const MODEL_GRAPH = 7;
const GRAPH_NODE = 1;
const GRAPH_INITIALIZER = 5;
const NODE_NAME = 3;
const NODE_OP_TYPE = 4;
const TENSOR_RAW_DATA = 9;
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

function sigmoidName(bytes: Uint8Array, node: Field): string | null {
  const decoder = new TextDecoder();
  let name = '';
  let isSigmoid = false;
  for (const field of fieldsOf(bytes, node.start, node.end)) {
    if (isLength(field, NODE_NAME))
      name = decoder.decode(bytes.subarray(field.start, field.end));
    if (isLength(field, NODE_OP_TYPE))
      isSigmoid =
        decoder.decode(bytes.subarray(field.start, field.end)) === 'Sigmoid';
  }
  return isSigmoid ? name : null;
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
    const graph: Uint8Array[] = [];
    for (const part of fieldsOf(bytes, field.start, field.end)) {
      if (isLength(part, GRAPH_INITIALIZER)) {
        graph.push(splitTensor(bytes, part, location));
        continue;
      }
      if (isLength(part, GRAPH_NODE)) {
        const name = sigmoidName(bytes, part);
        if (name) sigmoidNodes.push(name);
      }
      graph.push(bytes.subarray(part.from, part.end));
    }
    model.push(lengthField(MODEL_GRAPH, concat(graph)));
  }
  return { graph: concat(model), sigmoidNodes };
}
