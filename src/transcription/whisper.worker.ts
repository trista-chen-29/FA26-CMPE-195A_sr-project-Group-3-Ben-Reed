/// <reference lib="webworker" />
// Runs Whisper off the UI thread. One request at a time: overlapping runs
// would contend for the same GPU/WASM session.
import { env, ModelRegistry, pipeline } from '@huggingface/transformers';
import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { TranscriptionError, type FromWorker, type ToWorker } from './protocol';
import { TranscriptionModelId } from './model-catalog';
import {
  createWhisperEngine,
  wasmThreads,
  whisperCacheOptions,
  type Asr,
  type EngineDeps,
} from './whisper-engine';

// Model files come from the Hugging Face Hub and are cached by the browser
// Cache API. The ONNX runtime itself is bundled: by default Transformers.js
// would fetch it from a CDN, which breaks offline use.
env.allowLocalModels = false;
const onnx = env.backends.onnx as {
  wasm?: { wasmPaths?: unknown; numThreads?: number };
};
if (onnx.wasm) {
  onnx.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm };
  onnx.wasm.numThreads = wasmThreads(
    navigator.hardwareConcurrency,
    self.crossOriginIsolated,
  );
}

const post = (message: FromWorker) => self.postMessage(message);

const deps = {
  async createPipeline(model, device, dtype, onProgress) {
    const asr = await pipeline('automatic-speech-recognition', model, {
      device,
      dtype: dtype as never,
      progress_callback: (info) => {
        if (info.status === 'progress_total')
          onProgress({ loaded: info.loaded, total: info.total });
      },
    });
    return asr as unknown as Asr;
  },
  async inspectPipeline(model, device, dtype) {
    const options = whisperCacheOptions(device, dtype);
    const status = await ModelRegistry.is_pipeline_cached_files(
      'automatic-speech-recognition',
      model,
      options as never,
    );
    if (status.allCached) return { cached: true, downloadBytes: 0 };
    const missing = status.files.filter((file) => !file.cached);
    const metadata = await Promise.all(
      missing.map((file) => ModelRegistry.get_file_metadata(model, file.file)),
    );
    return {
      cached: false,
      downloadBytes: metadata.reduce(
        (total, file) => total + (file.size ?? 0),
        0,
      ),
    };
  },
  async requestAdapter() {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) return null;
    // Chromium reports this on `info` (newer) or the adapter (older); neither
    // is in the TypeScript DOM typings yet.
    type MaybeFallback = { isFallbackAdapter?: boolean };
    return {
      isFallbackAdapter: Boolean(
        (adapter.info as MaybeFallback).isFallbackAdapter ??
        (adapter as MaybeFallback).isFallbackAdapter,
      ),
      features: adapter.features,
      vendor: adapter.info.vendor,
    };
  },
} satisfies EngineDeps;

let activeModel: TranscriptionModelId | undefined;
let engine: ReturnType<typeof createWhisperEngine> | undefined;
const engineFor = (input: unknown) => {
  const parsed = TranscriptionModelId.safeParse(input);
  if (!parsed.success) throw new TranscriptionError('init-failed');
  if (activeModel && activeModel !== parsed.data)
    throw new TranscriptionError('init-failed');
  activeModel = parsed.data;
  return (engine ??= createWhisperEngine(parsed.data, deps));
};

const onProgress = (progress: { loaded: number; total: number }) =>
  post({ type: 'progress', ...progress });

const codeOf = (
  error: unknown,
  fallback: 'cache-check-failed' | 'init-failed' | 'inference-failed',
) => (error instanceof TranscriptionError ? error.code : fallback);

let queue = Promise.resolve();
self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  queue = queue.then(async () => {
    if (message.type === 'inspect') {
      try {
        post({
          type: 'inspected',
          id: message.id,
          ...(await engineFor(message.model).inspect()),
        });
      } catch (error) {
        post({
          type: 'inspect-failed',
          id: message.id,
          code: codeOf(error, 'cache-check-failed'),
        });
      }
      return;
    }
    if (message.type === 'load') {
      try {
        post({
          type: 'loaded',
          ...(await engineFor(message.model).load(onProgress)),
        });
      } catch (error) {
        post({ type: 'load-failed', code: codeOf(error, 'init-failed') });
      }
      return;
    }
    if (message.type === 'dispose') {
      try {
        await engine?.dispose();
      } finally {
        engine = undefined;
        activeModel = undefined;
        post({ type: 'disposed' });
      }
      return;
    }
    try {
      const result = await engineFor(message.model).transcribe(
        message.samples,
        onProgress,
        message.timestamps,
      );
      post({ type: 'result', id: message.id, result });
    } catch (error) {
      post({
        type: 'failed',
        id: message.id,
        code: codeOf(error, 'inference-failed'),
      });
    }
  });
};
