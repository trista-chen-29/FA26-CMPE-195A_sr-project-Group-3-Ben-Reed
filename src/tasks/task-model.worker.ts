/// <reference lib="webworker" />
// Runs the task model off the UI thread, one request at a time.
import { env, pipeline } from '@huggingface/transformers';
import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import {
  loadWithFallback,
  pickTaskBackend,
  TASK_MODEL,
  type FromTaskWorker,
  type TaskBackend,
  type ToTaskWorker,
} from './task-model-protocol';

env.allowLocalModels = false;
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown } };
if (onnx.wasm) onnx.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm };

const post = (message: FromTaskWorker) => self.postMessage(message);

type Generator = (
  messages: unknown,
  options: Record<string, unknown>,
) => Promise<{ generated_text: string | { content: string }[] }[]>;

let loading: Promise<{ model: Generator; backend: TaskBackend }> | undefined;

async function detectBackend(): Promise<TaskBackend> {
  type MaybeFallback = { isFallbackAdapter?: boolean };
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  return pickTaskBackend(
    adapter
      ? {
          isFallbackAdapter: Boolean(
            (adapter.info as MaybeFallback).isFallbackAdapter ??
            (adapter as MaybeFallback).isFallbackAdapter,
          ),
          features: adapter.features,
          vendor: adapter.info.vendor,
        }
      : null,
  );
}

function load() {
  loading ??= (async () => {
    const { model, backend } = await loadWithFallback(
      await detectBackend(),
      (device) =>
        pipeline('text-generation', TASK_MODEL, {
          device,
          dtype: 'q4f16',
          progress_callback: (info) => {
            if (info.status === 'progress_total')
              post({
                type: 'progress',
                loaded: info.loaded,
                total: info.total,
              });
          },
        }),
    );
    return { model: model as unknown as Generator, backend };
  })().catch((error: unknown) => {
    // A failed download must not poison later retries.
    loading = undefined;
    throw error;
  });
  return loading;
}

let queue = Promise.resolve();
self.onmessage = (event: MessageEvent<ToTaskWorker>) => {
  const message = event.data;
  queue = queue.then(async () => {
    if (message.type === 'load') {
      try {
        post({ type: 'loaded', backend: (await load()).backend });
      } catch {
        post({ type: 'load-failed' });
      }
      return;
    }
    try {
      const { model } = await load();
      const [output] = await model(message.messages, {
        max_new_tokens: 120,
        do_sample: false,
        return_full_text: false,
      });
      const generated = output.generated_text;
      post({
        type: 'generated',
        id: message.id,
        text:
          typeof generated === 'string'
            ? generated
            : (generated.at(-1)?.content ?? ''),
      });
    } catch {
      post({ type: 'generate-failed', id: message.id });
    }
  });
};
