// Messages between the renderer and the task model worker. Transcript text and
// model output cross this boundary; error messages never carry either.
import { isNetworkError } from '../transcription/whisper-engine';
import type { ChatMessage } from './extract';

export const TASK_MODEL = 'onnx-community/Qwen3-0.6B-ONNX';
export type TaskBackend = 'webgpu' | 'wasm';
export type TaskModelProgress = { loaded: number; total: number };

export type ToTaskWorker =
  | { type: 'prepare' }
  | { type: 'load' }
  | { type: 'generate'; id: number; messages: ChatMessage[] };

export type FromTaskWorker =
  | ({ type: 'progress' } & TaskModelProgress)
  | { type: 'prepared'; live: boolean }
  | { type: 'prepare-failed' }
  | { type: 'loaded'; backend: TaskBackend }
  | { type: 'load-failed' }
  | { type: 'generated'; id: number; text: string }
  | { type: 'generate-failed'; id: number };

export type TaskDevice = {
  backend: TaskBackend;
  // Whether the model may run during a recording.
  live: boolean;
  // Intel GPUs garble this model's output, as they do Whisper's decoder. Moving
  // the Sigmoid nodes to the CPU gave correct replies on an Iris Xe, at a small
  // cost in speed. It looks like a GPU race, so this is a workaround, not a fix.
  cpuSigmoid: boolean;
};

// q4f16 needs shader-f16. On the CPU the model would slow captions, so it waits
// for the pass after Stop. Intel GPUs share memory with the rest of the laptop,
// but with the leaner output layer an Iris Xe kept 700-980 MB free while
// recording with both models loaded.
export function pickTaskDevice(
  adapter: {
    isFallbackAdapter: boolean;
    features: ReadonlySet<string>;
    vendor: string;
  } | null,
): TaskDevice {
  if (
    !adapter ||
    adapter.isFallbackAdapter ||
    !adapter.features.has('shader-f16')
  )
    return { backend: 'wasm', live: false, cpuSigmoid: false };
  const intel = adapter.vendor.toLowerCase() === 'intel';
  return { backend: 'webgpu', live: true, cpuSigmoid: intel };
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

// A GPU that started the session can still fail during a run (device lost,
// out of memory beside Whisper). Move this worker to WASM for good and retry
// the request once there. An error that isn't the GPU's fails on WASM too, and
// later runs stay on the slower backend; that beats losing every task.
export async function runWithFallback<Model, Output>(
  current: { model: Model; backend: TaskBackend },
  run: (model: Model) => Promise<Output>,
  toWasm: () => Promise<{ model: Model }>,
): Promise<Output> {
  try {
    return await run(current.model);
  } catch (error) {
    if (current.backend !== 'webgpu') throw error;
    return run((await toWasm()).model);
  }
}
