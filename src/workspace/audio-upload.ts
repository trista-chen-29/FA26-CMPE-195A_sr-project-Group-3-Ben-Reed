// Streams one recording into storage through the shared API (#3, #4):
// beginAudio -> appendAudio* -> finalizeAudio | cancelAudio. Main rejects a
// chunk that is not exactly the next sequence number, so appends run one at
// a time, in order, behind the begin call.
import type { CatchApi } from '../shared/api';
import {
  MAX_AUDIO_CHUNK_BYTES,
  type AppError,
  type AudioBegin,
  type Recording,
  type Result,
} from '../shared/contracts';

export class AudioUploadError extends Error {
  // `retryable`: only the final save failed and every chunk is still on disk,
  // so finish() can be called again.
  constructor(
    readonly error: AppError,
    readonly retryable = false,
  ) {
    super(error.message);
    this.name = 'AudioUploadError';
  }
}

// Below any of these, Stop discards the capture instead of saving it (#3).
// The previous implementation started from 800 ms and 1000 bytes. Speech is
// measured while recording; see speechOptions in ../audio/microphone.ts.
export const minimumRecording = {
  durationMs: 800,
  bytes: 1_000,
  speechMs: 300,
};

// Stop found nothing worth keeping, so the capture was discarded. The message
// is for the user as is.
export class RecordingRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecordingRejectedError';
  }
}

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new AudioUploadError(result.error);
  return result.value;
}

export class AudioUpload {
  private readonly begun: Promise<string>;
  private queue: Promise<unknown>;
  private sent = 0;
  private bytes = 0;
  private failure: AudioUploadError | undefined;
  private settled = false;

  // `onError` fires once if storage rejects a chunk, so the caller can stop
  // recording instead of capturing audio that will never be saved.
  constructor(
    private readonly api: CatchApi,
    begin: AudioBegin,
    private readonly onError: (error: AudioUploadError) => void = () => {},
  ) {
    this.begun = api
      .beginAudio(begin)
      .then((result) => value(result).recordingId);
    this.queue = this.begun.catch((error: unknown) => this.fail(error));
  }

  append(chunk: Blob) {
    if (this.settled || this.failure) return;
    this.bytes += chunk.size;
    this.queue = this.queue
      .then(async () => {
        if (this.failure) return;
        const recordingId = await this.begun;
        const bytes = new Uint8Array(await chunk.arrayBuffer());
        // MediaRecorder chunks are ~8 KB at 64 kbps; split defensively anyway.
        for (
          let offset = 0;
          offset < bytes.byteLength;
          offset += MAX_AUDIO_CHUNK_BYTES
        ) {
          value(
            await this.api.appendAudio({
              recordingId,
              seq: this.sent,
              bytes: bytes.subarray(offset, offset + MAX_AUDIO_CHUNK_BYTES),
            }),
          );
          this.sent++;
        }
      })
      .catch((error: unknown) => this.fail(error));
  }

  // Waits for every append, then creates the stored recording, or discards
  // it when it is below minimumRecording. After a retryable failure it can be
  // called again.
  async finish(details: {
    durationMs: number;
    speechMs: number;
    title: string;
  }): Promise<Recording> {
    this.settled = true;
    await this.queue;
    if (this.failure) throw this.failure;
    const rejection =
      details.durationMs < minimumRecording.durationMs ||
      this.bytes < minimumRecording.bytes
        ? 'That recording was too short to keep, so nothing was saved.'
        : details.speechMs < minimumRecording.speechMs
          ? 'No speech was heard, so nothing was saved. Check that the right microphone is connected and not muted, then try again.'
          : null;
    if (rejection) {
      await this.cancel();
      throw new RecordingRejectedError(rejection);
    }
    const recordingId = await this.begun;
    const result = await this.api.finalizeAudio({
      recordingId,
      chunkCount: this.sent,
      durationMs: Math.round(details.durationMs),
      title: details.title,
    });
    if (!result.ok) throw new AudioUploadError(result.error, true);
    return result.value;
  }

  // Discards the partial file. Safe to call at any time and more than once.
  async cancel() {
    this.settled = true;
    await this.queue;
    const recordingId = await this.begun.catch(() => undefined);
    if (recordingId) await this.api.cancelAudio({ recordingId });
  }

  private fail(error: unknown) {
    if (this.failure) return;
    this.failure =
      error instanceof AudioUploadError
        ? error
        : new AudioUploadError({
            code: 'STORAGE_FAILED',
            message: 'The recording could not be saved.',
          });
    if (!this.settled) this.onError(this.failure);
  }
}

// Reads a stored recording back in ranges main accepts.
export async function readRecordingAudio(
  api: CatchApi,
  recording: Pick<Recording, 'id' | 'audio'>,
): Promise<Blob> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let offset = 0; offset < recording.audio.byteLength; ) {
    const bytes = value(
      await api.readAudio({
        recordingId: recording.id,
        offset,
        length: Math.min(
          MAX_AUDIO_CHUNK_BYTES,
          recording.audio.byteLength - offset,
        ),
      }),
    );
    if (!bytes.byteLength) break;
    parts.push(new Uint8Array(bytes));
    offset += bytes.byteLength;
  }
  return new Blob(parts, { type: recording.audio.mimeType });
}
