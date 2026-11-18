import { expect, it } from 'vitest';
import { splitOnnx } from './split-onnx';

// Just enough protobuf to build and read back a tiny ONNX file.
const varint = (value: number) => {
  const out: number[] = [];
  let rest = value;
  while (rest >= 128) {
    out.push((rest % 128) | 128);
    rest = Math.floor(rest / 128);
  }
  out.push(rest);
  return out;
};
const field = (number: number, body: number[]) => [
  ...varint(number * 8 + 2),
  ...varint(body.length),
  ...body,
];
const text = (value: string) => [...new TextEncoder().encode(value)];

function readFields(bytes: Uint8Array) {
  const fields: { number: number; body: Uint8Array; value: number }[] = [];
  let at = 0;
  const next = () => {
    let value = 0;
    let scale = 1;
    let byte: number;
    do {
      byte = bytes[at++];
      value += (byte & 127) * scale;
      scale *= 128;
    } while (byte & 128);
    return value;
  };
  while (at < bytes.length) {
    const tag = next();
    if (tag % 8 === 0) {
      fields.push({
        number: Math.floor(tag / 8),
        body: new Uint8Array(),
        value: next(),
      });
      continue;
    }
    const length = next();
    fields.push({
      number: Math.floor(tag / 8),
      body: bytes.subarray(at, at + length),
      value: 0,
    });
    at += length;
  }
  return fields;
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const large = Array.from({ length: 2000 }, (_, i) => i % 251);
const small = [1, 2, 3, 4];
const tensor = (name: string, raw: number[]) =>
  field(5, [...field(8, text(name)), ...field(9, raw)]);
const node = (name: string, op: string) =>
  field(1, [...field(3, text(name)), ...field(4, text(op))]);

const file = Uint8Array.from([
  ...field(2, text('producer')),
  ...field(7, [
    ...node('/act/Sigmoid', 'Sigmoid'),
    ...node('/act/Mul', 'Mul'),
    ...tensor('weights', large),
    ...tensor('scale', small),
    ...node('/act2/Sigmoid', 'Sigmoid'),
  ]),
]);

const parsed = () => {
  const { graph, sigmoidNodes } = splitOnnx(file, 'model.onnx_data');
  const top = readFields(graph);
  const tensors = readFields(top[1].body)
    .filter(({ number }) => number === 5)
    .map(({ body }) => readFields(body));
  return { graph, sigmoidNodes, top, tensors };
};

it('points a large tensor at its own bytes in the original file', () => {
  const { tensors } = parsed();
  const weights = tensors[0];
  expect(weights.some(({ number }) => number === 9)).toBe(false);
  expect(weights.find(({ number }) => number === 14)?.value).toBe(1);
  const entries = Object.fromEntries(
    weights
      .filter(({ number }) => number === 13)
      .map(({ body }) => {
        const [key, value] = readFields(body);
        return [decode(key.body), decode(value.body)];
      }),
  );
  expect(entries.location).toBe('model.onnx_data');
  const offset = Number(entries.offset);
  const length = Number(entries.length);
  expect(length).toBe(large.length);
  expect([...file.subarray(offset, offset + length)]).toEqual(large);
});

it('keeps small tensors and everything else as they were', () => {
  const { top, tensors, graph } = parsed();
  expect(decode(top[0].body)).toBe('producer');
  const scale = tensors[1];
  expect(decode(scale[0].body)).toBe('scale');
  expect([...scale[1].body]).toEqual(small);
  expect(scale.some(({ number }) => number === 13)).toBe(false);
  expect(graph.length).toBeLessThan(file.length - large.length + 100);
});

it('lists the Sigmoid nodes by name', () => {
  expect(parsed().sigmoidNodes).toEqual(['/act/Sigmoid', '/act2/Sigmoid']);
});

it('rejects a truncated file rather than producing a broken model', () => {
  expect(() => splitOnnx(file.subarray(0, file.length - 5), 'x')).toThrow(
    'Truncated',
  );
});

const wiredNode = (
  name: string,
  op: string,
  inputs: string[],
  output: string,
) =>
  field(1, [
    ...inputs.flatMap((input) => field(1, text(input))),
    ...field(2, text(output)),
    ...field(3, text(name)),
    ...field(4, text(op)),
  ]);

const withOutputLayer = Uint8Array.from([
  ...field(7, [
    ...tensor('embed', large),
    ...wiredNode('/embed/Gather', 'Gather', ['embed', 'ids'], 'hidden0'),
    ...wiredNode(
      '/norm',
      'SimplifiedLayerNormalization',
      ['hidden0'],
      'hidden',
    ),
    ...wiredNode('/lm_head/Transpose', 'Transpose', ['embed'], 'embed_t'),
    ...wiredNode('/lm_head/MatMul', 'MatMul', ['hidden', 'embed_t'], 'logits'),
  ]),
]);

const graphNodes = (graph: Uint8Array) =>
  readFields(readFields(graph)[0].body)
    .filter(({ number }) => number === 1)
    .map(({ body }) => {
      const parts = readFields(body);
      const strings = (n: number) =>
        parts.filter(({ number }) => number === n).map((p) => decode(p.body));
      return { op: strings(4)[0], inputs: strings(1), outputs: strings(2) };
    });

it('scores only the last position, reading the embedding table as it is', () => {
  const nodes = graphNodes(splitOnnx(withOutputLayer, 'x').graph);
  expect(nodes.map(({ op }) => op)).toEqual([
    'Gather',
    'SimplifiedLayerNormalization',
    'Slice',
    'Squeeze',
    'Transpose',
    'MatMul',
    'Transpose',
    'Unsqueeze',
  ]);
  const [, , slice, , , matMul, , last] = nodes;
  expect(slice.inputs[0]).toBe('hidden');
  expect(matMul.inputs[0]).toBe('embed');
  expect(last.outputs).toEqual(['logits']);
  // Nothing transposes the table itself any more.
  expect(
    nodes.some(({ op, inputs }) => op === 'Transpose' && inputs[0] === 'embed'),
  ).toBe(false);
});

it('leaves an output layer it does not recognize alone', () => {
  const shared = Uint8Array.from([
    ...field(7, [
      ...wiredNode('/lm_head/Transpose', 'Transpose', ['embed'], 'embed_t'),
      ...wiredNode(
        '/lm_head/MatMul',
        'MatMul',
        ['hidden', 'embed_t'],
        'logits',
      ),
      ...wiredNode('/other', 'Add', ['embed_t', 'hidden'], 'other'),
    ]),
  ]);
  expect(graphNodes(splitOnnx(shared, 'x').graph).map(({ op }) => op)).toEqual([
    'Transpose',
    'MatMul',
    'Add',
  ]);
});
