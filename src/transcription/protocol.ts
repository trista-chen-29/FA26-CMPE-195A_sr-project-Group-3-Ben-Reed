// Messages between the renderer and the Whisper worker. Audio and transcript
// text cross this boundary; error messages never carry either.
import type { TranscriptionResult } from '../shared/contracts';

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

export type ToWorker =
  | { type: 'load' }
  | { type: 'transcribe'; id: number; samples: Float32Array };

export type FromWorker =
  | ({ type: 'progress' } & LoadProgress)
  | ({ type: 'loaded' } & LoadInfo)
  | { type: 'load-failed'; code: TranscriptionErrorCode }
  | { type: 'result'; id: number; result: TranscriptionResult }
  | { type: 'failed'; id: number; code: TranscriptionErrorCode };

export type TranscriptionErrorCode =
  | 'download-failed'
  | 'init-failed'
  | 'invalid-audio'
  | 'inference-failed'
  | 'superseded';

const messages: Record<TranscriptionErrorCode, string> = {
  'download-failed':
    'The speech model could not be downloaded. Check your internet connection and retry. Only model files are downloaded; your audio stays on this device.',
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
