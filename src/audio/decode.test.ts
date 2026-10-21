import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { decodeForWhisper } from './decode';

type FakeBuffer = {
  length: number;
  numberOfChannels: number;
  getChannelData: (channel: number) => Float32Array;
};

let decoded: FakeBuffer;
let contexts: FakeOfflineContext[];

class FakeOfflineContext {
  source = { buffer: null as unknown, connect: vi.fn(), start: vi.fn() };
  constructor(
    readonly channels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    contexts.push(this);
  }
  decodeAudioData = vi.fn(async (bytes: ArrayBuffer) => {
    if (new TextDecoder().decode(bytes) === 'corrupt')
      throw new DOMException('bad', 'EncodingError');
    return decoded;
  });
  createBufferSource() {
    return this.source;
  }
  destination = {};
  startRendering = vi.fn(async () => ({
    getChannelData: () => new Float32Array([0.25, 0.25]),
  }));
}

beforeEach(() => {
  contexts = [];
  vi.stubGlobal('OfflineAudioContext', FakeOfflineContext);
});
afterEach(() => vi.unstubAllGlobals());

const blob = (text: string) => new Blob([text]);

it('decodes mono audio at 16 kHz without a second render', async () => {
  const samples = new Float32Array([0.1, 0.2, 0.3]);
  decoded = { length: 3, numberOfChannels: 1, getChannelData: () => samples };
  expect(await decodeForWhisper(blob('audio'))).toBe(samples);
  expect(contexts).toHaveLength(1);
  expect(contexts[0].sampleRate).toBe(16_000);
});

it('down-mixes multi-channel audio through a one-channel 16 kHz render', async () => {
  decoded = {
    length: 2,
    numberOfChannels: 2,
    getChannelData: () => new Float32Array(2),
  };
  expect(await decodeForWhisper(blob('audio'))).toEqual(
    new Float32Array([0.25, 0.25]),
  );
  const mono = contexts[1];
  expect([mono.channels, mono.length, mono.sampleRate]).toEqual([1, 2, 16_000]);
  expect(mono.source.buffer).toBe(decoded);
  expect(mono.source.start).toHaveBeenCalled();
});

it.each([
  ['an empty clip', ''],
  ['undecodable bytes', 'corrupt'],
])('rejects %s as invalid audio', async (_label, text) => {
  decoded = {
    length: 1,
    numberOfChannels: 1,
    getChannelData: () => new Float32Array(1),
  };
  await expect(decodeForWhisper(blob(text))).rejects.toMatchObject({
    code: 'invalid-audio',
  });
});

it('rejects audio that decodes to no samples', async () => {
  decoded = {
    length: 0,
    numberOfChannels: 1,
    getChannelData: () => new Float32Array(),
  };
  await expect(decodeForWhisper(blob('audio'))).rejects.toMatchObject({
    code: 'invalid-audio',
  });
});
