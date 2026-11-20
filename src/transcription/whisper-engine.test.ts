import { expect, it, vi } from 'vitest';
import { ModelRegistry, PretrainedConfig } from '@huggingface/transformers';
import { TranscriptionError } from './protocol';
import {
  createWhisperEngine,
  wasmThreads,
  whisperCacheOptions,
  type Asr,
  type EngineDeps,
  type Device,
  type DType,
} from './whisper-engine';

const second = new Float32Array(16_000).fill(0.1);
const noProgress = () => {};
const base = 'onnx-community/whisper-base.en' as const;
const tiny = 'onnx-community/whisper-tiny.en' as const;

function fakeAsr(output = { text: ' Hello there.', chunks: undefined }) {
  return Object.assign(
    vi.fn(async () => output),
    { dispose: vi.fn(async () => {}) },
  ) as unknown as Asr & ReturnType<typeof vi.fn>;
}

function deps(overrides: Partial<EngineDeps> = {}) {
  return {
    createPipeline: vi.fn(async () => fakeAsr()),
    inspectPipeline: vi.fn(async () => ({
      cached: false,
      downloadBytes: 42_000_000,
    })),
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
  expect(await createWhisperEngine(base, d).load(noProgress)).toEqual({
    backend: 'webgpu',
    encoder: 'fp16',
    decoder: 'webgpu',
  });
  expect(d.createPipeline).toHaveBeenCalledWith(
    base,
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
  expect(await createWhisperEngine(base, d).load(noProgress)).toEqual({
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
  expect(await createWhisperEngine(base, d).load(noProgress)).toEqual({
    backend: 'wasm',
    encoder: 'q8',
    decoder: 'wasm',
  });
  expect(d.createPipeline).toHaveBeenCalledOnce();
  expect(d.createPipeline).toHaveBeenCalledWith(base, 'wasm', 'q8', noProgress);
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
  expect(await createWhisperEngine(base, d).load(noProgress)).toEqual({
    backend: 'webgpu',
    encoder: 'fp16',
    decoder: 'wasm',
  });
  expect(d.createPipeline).toHaveBeenCalledWith(
    base,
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
  expect(await createWhisperEngine(base, d).load(noProgress)).toEqual({
    backend: 'wasm',
    encoder: 'q8',
    decoder: 'wasm',
  });
  expect(d.createPipeline).toHaveBeenLastCalledWith(
    base,
    'wasm',
    'q8',
    noProgress,
  );
});

it('falls back to WASM when the WebGPU session cannot be created', async () => {
  const d = deps();
  vi.mocked(d.createPipeline).mockRejectedValueOnce(
    new Error('Unsupported shader'),
  );
  expect((await createWhisperEngine(base, d).load(noProgress)).backend).toBe(
    'wasm',
  );
});

it('reports a failed download and retries cleanly afterwards', async () => {
  const d = deps();
  vi.mocked(d.createPipeline).mockRejectedValueOnce(
    new TypeError('Failed to fetch'),
  );
  const engine = createWhisperEngine(base, d);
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
  await expect(
    createWhisperEngine(base, d).load(noProgress),
  ).rejects.toMatchObject({ code: 'init-failed' });
});

it('shares one load between concurrent callers', async () => {
  const d = deps();
  const engine = createWhisperEngine(base, d);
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
  const result = await createWhisperEngine(base, d).transcribe(
    second,
    noProgress,
  );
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

it('can skip timestamps and return the clip as one segment', async () => {
  const asr = fakeAsr({ text: ' Whole slice. ' } as never);
  const d = deps({ createPipeline: vi.fn(async () => asr) });
  const result = await createWhisperEngine(base, d).transcribe(
    second,
    noProgress,
    false,
  );
  expect(asr).toHaveBeenCalledWith(second, {
    return_timestamps: false,
    chunk_length_s: 30,
    stride_length_s: 5,
  });
  expect(result.segments).toEqual([
    { seq: 0, startMs: 0, endMs: 1000, text: 'Whole slice.' },
  ]);
});

it('falls back to whole-text output without chunks', async () => {
  const result = await createWhisperEngine(base, deps()).transcribe(
    second,
    noProgress,
  );
  expect(result.segments).toEqual([
    { seq: 0, startMs: 0, endMs: 1000, text: 'Hello there.' },
  ]);
});

it('rejects empty or corrupt audio before inference', async () => {
  const d = deps();
  const engine = createWhisperEngine(base, d);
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
    base,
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
it('inspects the exact selected model and runtime plan', async () => {
  const d = deps();
  await expect(createWhisperEngine(tiny, d).inspect()).resolves.toEqual({
    cached: false,
    downloadBytes: 42_000_000,
  });
  expect(d.inspectPipeline).toHaveBeenCalledWith(tiny, 'webgpu', {
    encoder_model: 'fp16',
    decoder_model_merged: 'q4',
  });
});

it('maps cache inspection failures to an actionable error', async () => {
  const d = deps({
    inspectPipeline: vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }),
  });
  await expect(createWhisperEngine(tiny, d).inspect()).rejects.toMatchObject({
    code: 'cache-check-failed',
  });
});

it('returns the selected model and releases the loaded pipeline', async () => {
  const asr = fakeAsr();
  const engine = createWhisperEngine(
    tiny,
    deps({ createPipeline: vi.fn(async () => asr) }),
  );
  expect((await engine.transcribe(second, noProgress)).model).toBe(tiny);
  await engine.dispose();
  expect(asr.dispose).toHaveBeenCalledOnce();
});

it.each([base, tiny])(
  'inspects the loaded encoder files for %s across runtime plans',
  async (model) => {
    const config = new PretrainedConfig({
      model_type: 'whisper',
      is_encoder_decoder: true,
    });
    const plans: [Device, DType, string, string][] = [
      [
        'webgpu',
        { encoder_model: 'fp16', decoder_model_merged: 'q4' },
        'encoder_model_fp16.onnx',
        'decoder_model_merged_q4.onnx',
      ],
      [
        'webgpu',
        { encoder_model: 'fp32', decoder_model_merged: 'q4' },
        'encoder_model.onnx',
        'decoder_model_merged_q4.onnx',
      ],
      [
        { encoder_model: 'webgpu', decoder_model_merged: 'wasm' },
        { encoder_model: 'fp16', decoder_model_merged: 'q8' },
        'encoder_model_fp16.onnx',
        'decoder_model_merged_quantized.onnx',
      ],
      [
        'wasm',
        'q8',
        'encoder_model_quantized.onnx',
        'decoder_model_merged_quantized.onnx',
      ],
    ];
    for (const [device, dtype, encoder, decoder] of plans) {
      // Real installed registry, synthetic config: no model or network access.
      const files = await ModelRegistry.get_model_files(model, {
        config,
        ...whisperCacheOptions(device, dtype),
      } as never);
      expect(files.filter((file) => file.endsWith('.onnx'))).toEqual([
        `onnx/${encoder}`,
        `onnx/${decoder}`,
      ]);
    }
  },
);
