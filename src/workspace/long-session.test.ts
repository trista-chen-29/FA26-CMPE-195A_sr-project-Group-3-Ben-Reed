// Synthetic long-session harness (#3): 75 minutes of 64 kbps audio (8 KB a
// second) streamed through the real AudioUpload and CatchStore into a
// temporary folder, in seconds rather than 75 minutes. It checks chunk order
// and finalization and measures memory growth while recording.
//
// Opt-in, because memory numbers vary between runs and machines:
//   CATCH_LONG_SESSION=1 NODE_OPTIONS=--expose-gc npx vitest run long-session
// Not covered: Electron IPC, MediaRecorder, live captions and real time. Those
// need a real 75-minute recording (docs/workspace-consent.md).
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { CatchStore, StorageError } from '../main/storage/store';
import type { CatchApi } from '../shared/api';
import { fail, ok, type Result } from '../shared/contracts';
import { createMockApi } from '../shared/mock-api';
import { AudioUpload } from './audio-upload';

const minutes = 75;
const chunkBytes = 8_000;
const chunkCount = minutes * 60;
const megabyte = 1024 * 1024;

async function result<T>(run: () => Promise<T>): Promise<Result<T>> {
  try {
    return ok(await run());
  } catch (error) {
    if (error instanceof StorageError) return fail(error.code, error.message);
    throw error;
  }
}

// The audio methods as main's IPC handlers run them, minus Electron.
function storeApi(store: CatchStore, onAppended: () => void): CatchApi {
  return {
    ...createMockApi(),
    beginAudio: (input) => result(() => store.beginAudio(input)),
    appendAudio: (input) =>
      result(() => store.appendAudio(input).then(onAppended)),
    finalizeAudio: (input) => result(() => store.finalizeAudio(input)),
    cancelAudio: (input) => result(() => store.cancelAudio(input.recordingId)),
  };
}

const memory = () => {
  globalThis.gc?.();
  const { heapUsed, arrayBuffers } = process.memoryUsage();
  return heapUsed + arrayBuffers;
};

it.skipIf(!process.env.CATCH_LONG_SESSION)(
  'streams a 75-minute lecture to disk without keeping it in memory',
  async () => {
    expect(globalThis.gc, 'run with NODE_OPTIONS=--expose-gc').toBeTypeOf(
      'function',
    );
    const root = await mkdtemp(path.join(os.tmpdir(), 'catch-long-session-'));
    try {
      const store = await CatchStore.open(root);
      let appended = 0;
      const upload = new AudioUpload(
        storeApi(store, () => appended++),
        {
          mimeType: 'audio/webm;codecs=opus',
          startedAt: 1_760_000_000_000,
          timeZone: 'UTC',
        },
      );
      const started = performance.now();
      const baseline = memory();
      let peakGrowth = 0;
      for (let seq = 0; seq < chunkCount; seq++) {
        // Filled with its own sequence number, so readback can check order.
        upload.append(new Blob([new Uint8Array(chunkBytes).fill(seq % 256)]));
        // MediaRecorder sends one chunk a second, long after the last one
        // was written; feeding faster would measure a backlog instead.
        while (appended <= seq)
          await new Promise((resolve) => setImmediate(resolve));
        if (seq % 300 === 299)
          peakGrowth = Math.max(peakGrowth, memory() - baseline);
      }
      const recording = await upload.finish({
        durationMs: minutes * 60_000,
        speechMs: minutes * 60_000,
        title: 'Synthetic long lecture',
      });
      const seconds = (performance.now() - started) / 1000;

      expect(recording.audio.byteLength).toBe(chunkCount * chunkBytes);
      expect(await readdir(store.paths.recordings)).toEqual([
        `${recording.id}.webm`,
      ]);
      for (let offset = 0; offset < recording.audio.byteLength; ) {
        const bytes = await store.readAudio({
          recordingId: recording.id,
          offset,
          length: 4 * megabyte,
        });
        for (let i = 0; i < bytes.length; i++)
          if (bytes[i] !== Math.floor((offset + i) / chunkBytes) % 256)
            throw new Error(`Chunk out of order at byte ${offset + i}`);
        offset += bytes.length;
      }

      console.info('[long-session]', {
        minutes,
        audioMb: +((chunkCount * chunkBytes) / megabyte).toFixed(1),
        seconds: +seconds.toFixed(1),
        peakGrowthMb: +(peakGrowth / megabyte).toFixed(1),
      });
      // Holding the lecture would grow memory by its whole 34 MB.
      expect(peakGrowth).toBeLessThan(8 * megabyte);
    } finally {
      await rm(root, { recursive: true });
    }
  },
  120_000,
);
