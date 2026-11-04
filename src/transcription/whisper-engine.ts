// Model selection, loading and inference for the Whisper worker. Runtime
// dependencies are injected so the policy can be tested without a GPU or a
// model download.
import {
  WHISPER_SAMPLE_RATE,
  type TranscriptSegment,
  type TranscriptionResult,
} from '../shared/contracts';
import {
  TranscriptionError,
  type Backend,
  type LoadInfo,
  type LoadProgress,
} from './protocol';

export const WHISPER_MODEL = 'onnx-community/whisper-base.en';

// Half the logical CPUs, up to 4. Limited to 4 cores of a desktop CPU, 4 threads
// were 2.6x faster than one and 8 were no faster. WASM threads need
// SharedArrayBuffer, so without cross-origin isolation there is only one.
export function wasmThreads(
  logicalCpus: number,
  crossOriginIsolated: boolean,
): number {
  if (!crossOriginIsolated) return 1;
  return Math.min(4, Math.max(1, Math.floor(logicalCpus / 2)));
}

type AsrChunk = { timestamp: [number, number | null]; text: string };
export type AsrOutput = { text: string; chunks?: AsrChunk[] };
export type Asr = {
  (
    audio: Float32Array,
    options: {
      return_timestamps: boolean;
      chunk_length_s: number;
      stride_length_s: number;
    },
  ): Promise<AsrOutput>;
  dispose(): Promise<void>;
};

export type DType = string | Record<string, string>;

// One backend for the whole model, or one per model file.
export type Device = Backend | Record<string, Backend>;

export type EngineDeps = {
  createPipeline(
    device: Device,
    dtype: DType,
    onProgress: (progress: LoadProgress) => void,
  ): Promise<Asr>;
  requestAdapter(): Promise<{
    isFallbackAdapter: boolean;
    features: ReadonlySet<string>;
    // GPUAdapterInfo.vendor, e.g. 'intel', 'amd', 'nvidia'; may be empty.
    vendor: string;
  } | null>;
};

// On Intel GPUs in Electron, ONNX Runtime's WebGPU decoder returns
// near-empty or garbled text (Iris Xe, ORT 1.30 and 1.31; see
// microsoft/onnxruntime#24442). The encoder is correct there, so only the
// decoder moves to WASM: about twice as fast as running everything on WASM.
const wasmDecoderVendors = new Set(['intel']);

type GpuPlan = {
  encoder: 'fp16' | 'fp32';
  decoder: Backend;
};

// Whisper's encoder is very sensitive to quantization; q8 on WebGPU can return
// plausible garbage. fp16 needs shader-f16 and matched fp32 output on our
// speech fixture while downloading half as much.
async function webGpuPlan(deps: EngineDeps): Promise<GpuPlan | undefined> {
  const adapter = await deps.requestAdapter().catch(() => null);
  // A fallback adapter (SwiftShader) runs on the CPU and is slower than WASM.
  if (!adapter || adapter.isFallbackAdapter) return undefined;
  return {
    encoder: adapter.features.has('shader-f16') ? 'fp16' : 'fp32',
    decoder: wasmDecoderVendors.has(adapter.vendor.toLowerCase())
      ? 'wasm'
      : 'webgpu',
  };
}

export function isNetworkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  // fetch() rejects with "Failed to fetch"; Transformers.js reports HTTP
  // failures with the status or "Could not locate file".
  return /fetch|network|offline|status|could not locate/i.test(message);
}

function toSegments(
  output: AsrOutput,
  durationMs: number,
): TranscriptSegment[] {
  const chunks = output.chunks?.length
    ? output.chunks
    : [{ timestamp: [0, null] as [number, null], text: output.text }];
  return chunks
    .map((chunk, seq) => ({
      seq,
      startMs: Math.round(chunk.timestamp[0] * 1000),
      endMs:
        chunk.timestamp[1] === null
          ? durationMs
          : Math.round(chunk.timestamp[1] * 1000),
      text: chunk.text.trim(),
    }))
    .filter((segment) => segment.text);
}

export function createWhisperEngine(deps: EngineDeps) {
  let asr: Asr | undefined;
  let info: LoadInfo | undefined;
  let loading: Promise<LoadInfo> | undefined;

  const load = (onProgress: (progress: LoadProgress) => void) => {
    loading ??= (async () => {
      const plan = await webGpuPlan(deps);
      if (plan) {
        const { encoder, decoder } = plan;
        try {
          asr = await deps.createPipeline(
            decoder === 'webgpu'
              ? 'webgpu'
              : { encoder_model: 'webgpu', decoder_model_merged: 'wasm' },
            {
              encoder_model: encoder,
              decoder_model_merged: decoder === 'webgpu' ? 'q4' : 'q8',
            },
            onProgress,
          );
          return (info = { backend: 'webgpu', encoder, decoder });
        } catch (error) {
          if (isNetworkError(error))
            throw new TranscriptionError('download-failed');
          // Otherwise the GPU path is unusable here; WASM still works.
        }
      }
      try {
        asr = await deps.createPipeline('wasm', 'q8', onProgress);
        return (info = { backend: 'wasm', encoder: 'q8', decoder: 'wasm' });
      } catch (error) {
        throw new TranscriptionError(
          isNetworkError(error) ? 'download-failed' : 'init-failed',
        );
      }
    })().catch((error: unknown) => {
      // A failed download or init must not poison later retries.
      loading = undefined;
      throw error;
    });
    return loading;
  };

  const transcribe = async (
    samples: Float32Array,
    onProgress: (progress: LoadProgress) => void,
  ): Promise<TranscriptionResult> => {
    if (!samples.length || !samples.every(Number.isFinite))
      throw new TranscriptionError('invalid-audio');
    await load(onProgress);
    if (!asr || !info) throw new TranscriptionError('init-failed');
    let output: AsrOutput;
    try {
      output = await asr(samples, {
        return_timestamps: true,
        chunk_length_s: 30,
        stride_length_s: 5,
      });
    } catch {
      throw new TranscriptionError('inference-failed');
    }
    const durationMs = Math.round(
      (samples.length / WHISPER_SAMPLE_RATE) * 1000,
    );
    return {
      segments: toSegments(output, durationMs),
      model: WHISPER_MODEL,
      backend: info.backend,
    };
  };

  return { load, transcribe };
}
