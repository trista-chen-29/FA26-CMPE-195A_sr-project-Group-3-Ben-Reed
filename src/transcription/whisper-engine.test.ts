import { expect, it, vi } from 'vitest';
import { TranscriptionError } from './protocol';
import {
  createWhisperEngine,
  wasmThreads,
  type Asr,
  type EngineDeps,
} from './whisper-engine';

const second = new Float32Array(16_000).fill(0.1);
const noProgress = () => {};

function fakeAsr(output = { text: ' Hello there.', chunks: undefined }) {
  return Object.assign(
    vi.fn(async () => output),
    { dispose: vi.fn(async () => {}) },
  ) as unknown as Asr & ReturnType<typeof vi.fn>;
}

function deps(overrides: Partial<EngineDeps> = {}) {
  return {
    createPipeline: vi.fn(async () => fakeAsr()),
    requestAdapter: vi.fn(async () => ({
      isFallbackAdapter: false,
      features: new Set(['shader-f16']),
      vendor: 'amd',
    })),
    ...overrides,
  } satisfies EngineDeps;
}

it('uses WebGPU with an fp16 encoder when the adapter supports shader-f16', async () => {
  const d = deps();
  expect(await createWhisperEngine(d).load(noProgress)).toEqual({
    backend: 'webgpu',
    encoder: 'fp16',
    decoder: 'webgpu',
  });
  expect(d.createPipeline).toHaveBeenCalledWith(
    'webgpu',
    { encoder_model: 'fp16', decoder_model_merged: 'q4' },
    noProgress,
  );
});

it('keeps the encoder at fp32 without shader-f16', async () => {
  const d = deps({
    requestAdapter: async () => ({
      isFallbackAdapter: false,
      features: new Set(),
      vendor: 'amd',
    }),
  });
  expect(await createWhisperEngine(d).load(noProgress)).toEqual({
    backend: 'webgpu',
    encoder: 'fp32',
    decoder: 'webgpu',
  });
});

it.each([
  ['no adapter', async () => null],
  [
    'a software fallback adapter',
    async () => ({
      isFallbackAdapter: true,
      features: new Set(['shader-f16']),
      vendor: '',
    }),
  ],
  [
    'an adapter request that throws',
    async () => {
      throw new Error('GPU process crashed');
    },
  ],
])('uses WASM with %s', async (_label, requestAdapter) => {
  const d = deps({ requestAdapter });
  expect(await createWhisperEngine(d).load(noProgress)).toEqual({
    backend: 'wasm',
    encoder: 'q8',
    decoder: 'wasm',
  });
  expect(d.createPipeline).toHaveBeenCalledOnce();
  expect(d.createPipeline).toHaveBeenCalledWith('wasm', 'q8', noProgress);
});

it('runs the decoder on WASM on Intel GPUs, keeping the encoder on WebGPU', async () => {
  // The WebGPU decoder returns wrong text on Intel (onnxruntime#24442).
  const d = deps({
    requestAdapter: async () => ({
      isFallbackAdapter: false,
      features: new Set(['shader-f16']),
      vendor: 'intel',
    }),
  });
  expect(await createWhisperEngine(d).load(noProgress)).toEqual({
    backend: 'webgpu',
    encoder: 'fp16',
    decoder: 'wasm',
  });
  expect(d.createPipeline).toHaveBeenCalledWith(
    { encoder_model: 'webgpu', decoder_model_merged: 'wasm' },
    { encoder_model: 'fp16', decoder_model_merged: 'q8' },
    noProgress,
  );
});

it('falls back to WASM when the Intel split cannot start', async () => {
  const d = deps({
    requestAdapter: async () => ({
      isFallbackAdapter: false,
      features: new Set(),
      vendor: 'intel',
    }),
  });
  vi.mocked(d.createPipeline).mockRejectedValueOnce(
    new Error('Unsupported shader'),
  );
  expect(await createWhisperEngine(d).load(noProgress)).toEqual({
    backend: 'wasm',
    encoder: 'q8',
    decoder: 'wasm',
  });
  expect(d.createPipeline).toHaveBeenLastCalledWith('wasm', 'q8', noProgress);
});

it('falls back to WASM when the WebGPU session cannot be created', async () => {
  const d = deps();
  vi.mocked(d.createPipeline).mockRejectedValueOnce(
    new Error('Unsupported shader'),
  );
  expect((await createWhisperEngine(d).load(noProgress)).backend).toBe('wasm');
});

it('reports a failed download and retries cleanly afterwards', async () => {
  const d = deps();
  vi.mocked(d.createPipeline).mockRejectedValueOnce(
    new TypeError('Failed to fetch'),
  );
  const engine = createWhisperEngine(d);
  await expect(engine.load(noProgress)).rejects.toMatchObject({
    code: 'download-failed',
  });
  expect(await engine.load(noProgress)).toMatchObject({ backend: 'webgpu' });
  expect(d.createPipeline).toHaveBeenCalledTimes(2);
});

it('reports an init failure when no backend starts', async () => {
  const d = deps({ requestAdapter: async () => null });
  vi.mocked(d.createPipeline).mockRejectedValueOnce(
    new Error('wasm compile error'),
  );
  await expect(createWhisperEngine(d).load(noProgress)).rejects.toMatchObject({
    code: 'init-failed',
  });
});

it('shares one load between concurrent callers', async () => {
  const d = deps();
  const engine = createWhisperEngine(d);
  await Promise.all([engine.load(noProgress), engine.load(noProgress)]);
  expect(d.createPipeline).toHaveBeenCalledOnce();
});

it('returns timestamped segments from chunked inference', async () => {
  const asr = fakeAsr({
    text: 'unused',
    chunks: [
      { timestamp: [0, 2.5], text: ' First part.' },
      { timestamp: [2.5, null], text: ' Second part. ' },
      { timestamp: [3, 3.2], text: '  ' },
    ],
  } as never);
  const d = deps({ createPipeline: vi.fn(async () => asr) });
  const result = await createWhisperEngine(d).transcribe(second, noProgress);
  expect(asr).toHaveBeenCalledWith(second, {
    return_timestamps: true,
    chunk_length_s: 30,
    stride_length_s: 5,
  });
  expect(result).toEqual({
    model: 'onnx-community/whisper-base.en',
    backend: 'webgpu',
    segments: [
      { seq: 0, startMs: 0, endMs: 2500, text: 'First part.' },
      { seq: 1, startMs: 2500, endMs: 1000, text: 'Second part.' },
    ],
  });
});

it('falls back to whole-text output without chunks', async () => {
  const result = await createWhisperEngine(deps()).transcribe(
    second,
    noProgress,
  );
  expect(result.segments).toEqual([
    { seq: 0, startMs: 0, endMs: 1000, text: 'Hello there.' },
  ]);
});

it('rejects empty or corrupt audio before inference', async () => {
  const d = deps();
  const engine = createWhisperEngine(d);
  for (const samples of [new Float32Array(), new Float32Array([0, Number.NaN])])
    await expect(engine.transcribe(samples, noProgress)).rejects.toMatchObject({
      code: 'invalid-audio',
    });
  expect(d.createPipeline).not.toHaveBeenCalled();
});

it('maps inference errors without leaking their message', async () => {
  const asr = fakeAsr();
  asr.mockRejectedValueOnce(new Error('secret transcript fragment'));
  const engine = createWhisperEngine(
    deps({ createPipeline: vi.fn(async () => asr) }),
  );
  const error = await engine
    .transcribe(second, noProgress)
    .catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(TranscriptionError);
  expect((error as Error).message).not.toContain('secret');
  expect(error).toMatchObject({ code: 'inference-failed' });
  expect((await engine.transcribe(second, noProgress)).segments).toHaveLength(
    1,
  );
});

it.each([
  [16, true, 4],
  [8, true, 4],
  [4, true, 2],
  [2, true, 1],
  [1, true, 1],
  [16, false, 1],
])(
  'uses WASM threads for %i CPUs, isolated=%s: %i',
  (cpus, isolated, threads) => {
    expect(wasmThreads(cpus, isolated)).toBe(threads);
  },
);
