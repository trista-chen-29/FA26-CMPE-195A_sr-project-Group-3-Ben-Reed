// Messages between the renderer and the task model worker. Transcript text and
// model output cross this boundary; error messages never carry either.
import { isNetworkError } from '../transcription/whisper-engine';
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

// Like Whisper's loader: a GPU that reports shader-f16 can still fail to start
// the session (driver bug, out of memory beside Whisper, device lost). WASM is
// slower but works, so try it before giving up for good on this machine. A
// failed download would fail on WASM too, so it isn't retried there.
export async function loadWithFallback<Model>(
  backend: TaskBackend,
  create: (backend: TaskBackend) => Promise<Model>,
): Promise<{ model: Model; backend: TaskBackend }> {
  if (backend === 'webgpu') {
    try {
      return { model: await create('webgpu'), backend: 'webgpu' };
    } catch (error) {
      if (isNetworkError(error)) throw error;
    }
  }
  return { model: await create('wasm'), backend: 'wasm' };
}
