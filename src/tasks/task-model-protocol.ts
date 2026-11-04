// Messages between the renderer and the task model worker. Transcript text and
// model output cross this boundary; error messages never carry either.
import type { ChatMessage } from './extract';

export const TASK_MODEL = 'onnx-community/Qwen3-0.6B-ONNX';
export type TaskBackend = 'webgpu' | 'wasm';
export type TaskModelProgress = { loaded: number; total: number };

export type ToTaskWorker =
  | { type: 'load' }
  | { type: 'generate'; id: number; messages: ChatMessage[] };

export type FromTaskWorker =
  | ({ type: 'progress' } & TaskModelProgress)
  | { type: 'loaded'; backend: TaskBackend }
  | { type: 'load-failed' }
  | { type: 'generated'; id: number; text: string }
  | { type: 'generate-failed'; id: number };

// Intel GPUs garble Whisper's WebGPU decoder in Electron, so they get WASM here
// as well until someone has tested this model on one. q4f16 needs shader-f16.
export function pickTaskBackend(
  adapter: {
    isFallbackAdapter: boolean;
    features: ReadonlySet<string>;
    vendor: string;
  } | null,
): TaskBackend {
  if (!adapter || adapter.isFallbackAdapter) return 'wasm';
  if (adapter.vendor.toLowerCase() === 'intel') return 'wasm';
  return adapter.features.has('shader-f16') ? 'webgpu' : 'wasm';
}
