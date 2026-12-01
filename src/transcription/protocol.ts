// Messages between the renderer and the Whisper worker. Audio and transcript
// text cross this boundary; error messages never carry either.
import type { TranscriptionResult } from '../shared/contracts';
import type { TranscriptionModelId } from './model-catalog';

export type Backend = TranscriptionResult['backend'];

export type LoadInfo = {
  // Where the encoder runs.
  backend: Backend;
  // Encoder precision; the decoder is q4 on WebGPU and q8 on WASM.
  encoder: 'fp32' | 'fp16' | 'q8';
  // Where the decoder runs: WASM on GPUs whose WebGPU decoder output is
  // wrong, even when the encoder uses the GPU.
  decoder: Backend;
};

export type LoadProgress = { loaded: number; total: number };

export type ModelInspection = {
  cached: boolean;
  // Bytes still needed for this device's selected backend and precision.
  downloadBytes: number;
};

export type ToWorker =
  | { type: 'inspect'; id: number; model: TranscriptionModelId }
  | { type: 'load'; model: TranscriptionModelId }
  | {
      type: 'transcribe';
      id: number;
      model: TranscriptionModelId;
      samples: Float32Array;
      timestamps: boolean;
    }
  | { type: 'dispose' };

export type FromWorker =
  | ({ type: 'progress' } & LoadProgress)
  | ({ type: 'inspected'; id: number } & ModelInspection)
  | { type: 'inspect-failed'; id: number; code: TranscriptionErrorCode }
  | ({ type: 'loaded' } & LoadInfo)
  | { type: 'load-failed'; code: TranscriptionErrorCode }
  | { type: 'result'; id: number; result: TranscriptionResult }
  | { type: 'failed'; id: number; code: TranscriptionErrorCode }
  | { type: 'disposed' };

export type TranscriptionErrorCode =
  | 'download-failed'
  | 'cache-check-failed'
  | 'model-busy'
  | 'init-failed'
  | 'invalid-audio'
  | 'inference-failed'
  | 'superseded';

const messages: Record<TranscriptionErrorCode, string> = {
  'download-failed':
    'The speech model could not be downloaded. Check your internet connection and retry. Only model files are downloaded; your audio stays on this device.',
  'cache-check-failed':
    'Catch could not check the speech model files. Connect to the internet and retry. Your audio stays on this device.',
  'model-busy':
    'Wait for recording or transcription to finish before switching speech models.',
  'init-failed': 'The speech model could not be started. Please retry.',
  'invalid-audio': 'This recording could not be read as audio.',
  'inference-failed': 'Transcription failed. Please retry.',
  superseded: 'A newer transcription request replaced this one.',
};

export class TranscriptionError extends Error {
  constructor(readonly code: TranscriptionErrorCode) {
    super(messages[code]);
    this.name = 'TranscriptionError';
  }
}
