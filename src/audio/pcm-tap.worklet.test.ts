import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

type Pcm = {
  type: 'pcm';
  seq: number;
  startSample: number;
  startFrame: number;
  samples: Float32Array;
};
type Message = Pcm | { type: 'flushed' };
type Tap = {
  process(inputs: Float32Array[][]): boolean;
  port: { onmessage: (event: { data: { type: 'flush' } }) => void };
};

function setup(size = 1600) {
  const messages: Message[] = [];
  let Processor!: new (options: {
    processorOptions: { blockSize: number };
  }) => Tap;
  // Execute the actual worklet source. Transfer/detachment and stereo mixing
  // are covered here without requesting a microphone or downloading a model.
  const scope = {
    currentFrame: 8000,
    Float32Array,
    AudioWorkletProcessor: class {
      port = {
        onmessage: null,
        postMessage: (message: Message, transfer: ArrayBuffer[] = []) =>
          messages.push(structuredClone(message, { transfer })),
      };
    },
    registerProcessor: (_name: string, value: typeof Processor) => {
      Processor = value;
    },
  };
  runInNewContext(
    readFileSync(new URL('./pcm-tap.worklet.js', import.meta.url), 'utf8'),
    scope,
  );
  const tap = new Processor({ processorOptions: { blockSize: size } });
  const process = tap.process.bind(tap);
  tap.process = (inputs) => {
    const result = process(inputs);
    scope.currentFrame += inputs[0]?.[0]?.length ?? 128;
    return result;
  };
  return {
    tap,
    messages,
    flush: () => tap.port.onmessage({ data: { type: 'flush' } }),
  };
}

it('mixes stereo to mono across varying render quanta and transfers every sample including the tail', () => {
  const { tap, messages, flush } = setup();
  // Deliberately use different quantum sizes; Web Audio does not guarantee
  // that every render call will always contain 128 samples.
  for (const length of [128, 256, 1200, 128])
    expect(
      tap.process([
        [
          new Float32Array(length).fill(0.8),
          new Float32Array(length).fill(-0.2),
        ],
      ]),
    ).toBe(true);
  expect(messages).toHaveLength(1);
  flush();
  expect(messages).toHaveLength(3);
  const [first, tail] = messages as Pcm[];
  expect(first).toMatchObject({ type: 'pcm', seq: 0, startSample: 0 });
  expect(tail).toMatchObject({ type: 'pcm', seq: 1, startSample: 1600 });
  expect(first.startFrame).toBe(8000);
  expect(tail.startFrame).toBe(9600);
  expect(first.samples).toHaveLength(1600);
  expect(tail.samples).toHaveLength(112);
  for (const sample of [...first.samples, ...tail.samples])
    expect(sample).toBeCloseTo(0.3);
  expect(messages[2]).toEqual({ type: 'flushed' });
  expect(tap.process([[new Float32Array(128)]])).toBe(false);
  flush();
  expect(messages).toHaveLength(3);
});

it('flushes an empty or exact-sized capture without inventing another block', () => {
  const empty = setup();
  empty.tap.process([]);
  empty.flush();
  expect(empty.messages).toEqual([{ type: 'flushed' }]);
  const exact = setup(256);
  exact.tap.process([[new Float32Array(256).fill(0.2)]]);
  exact.flush();
  expect(exact.messages.map(({ type }) => type)).toEqual(['pcm', 'flushed']);
});
