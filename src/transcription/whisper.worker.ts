/// <reference lib="webworker" />
// Runs Whisper off the UI thread. One request at a time: overlapping runs
// would contend for the same GPU/WASM session.
import { env, pipeline } from '@huggingface/transformers';
import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { TranscriptionError, type FromWorker, type ToWorker } from './protocol';
import {
  createWhisperEngine,
  wasmThreads,
  WHISPER_MODEL,
  type Asr,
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

const engine = createWhisperEngine({
  async createPipeline(device, dtype, onProgress) {
    const asr = await pipeline('automatic-speech-recognition', WHISPER_MODEL, {
      device,
      dtype: dtype as never,
      progress_callback: (info) => {
        if (info.status === 'progress_total')
          onProgress({ loaded: info.loaded, total: info.total });
      },
    });
    return asr as unknown as Asr;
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
});

const onProgress = (progress: { loaded: number; total: number }) =>
  post({ type: 'progress', ...progress });

const codeOf = (error: unknown) =>
  error instanceof TranscriptionError ? error.code : 'inference-failed';

let queue = Promise.resolve();
self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  queue = queue.then(async () => {
    if (message.type === 'load') {
      try {
        post({ type: 'loaded', ...(await engine.load(onProgress)) });
      } catch (error) {
        post({ type: 'load-failed', code: codeOf(error) });
      }
      return;
    }
    try {
      const result = await engine.transcribe(message.samples, onProgress);
      post({ type: 'result', id: message.id, result });
    } catch (error) {
      post({ type: 'failed', id: message.id, code: codeOf(error) });
    }
  });
};
