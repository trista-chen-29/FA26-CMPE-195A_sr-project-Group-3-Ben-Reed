import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { CatchStore, StorageError } from './store';

const directories: string[] = [];

async function storeInTemporaryDirectory(): Promise<CatchStore> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'catch-store-'));
  directories.push(directory);
  return CatchStore.open(directory);
}

async function recording(store: CatchStore) {
  const { recordingId } = await store.beginAudio({
    mimeType: 'audio/webm;codecs=opus',
    startedAt: 1_760_000_000_000,
    timeZone: 'America/Los_Angeles',
  });
  await store.appendAudio({
    recordingId,
    seq: 0,
    bytes: new Uint8Array([1, 2, 3]),
  });
  return store.finalizeAudio({
    recordingId,
    chunkCount: 1,
    durationMs: 3_000,
    title: 'Synthetic lecture',
  });
}

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true })),
  );
});

describe('CatchStore', () => {
  it('creates first-run preferences with safe defaults', async () => {
    const store = await storeInTemporaryDirectory();

    expect(await store.getPreferences()).toEqual({
      consentAccepted: false,
      liveTranscript: false,
    });
  });

  it('persists recordings, tasks, and preferences across a reopen', async () => {
    const store = await storeInTemporaryDirectory();
    const created = await recording(store);
    const updated = await store.updateRecording({
      id: created.id,
      baseRevision: created.revision,
      transcript: 'Synthetic fixture transcript.',
      status: 'ready',
      tasks: [
        {
          id: 'task-0001',
          title: 'Read chapter 4',
          deadline: { date: '2026-10-20', time: null },
          completed: false,
          origin: 'extracted',
        },
        {
          id: 'task-0002',
          title: 'Email the teaching assistant',
          deadline: null,
          completed: true,
          origin: 'manual',
        },
      ],
    });
    await store.setPreferences({ consentAccepted: true });

    const reopened = await CatchStore.open(store.paths.root);
    expect(await reopened.getPreferences()).toEqual({
      consentAccepted: true,
      liveTranscript: false,
    });
    expect(await reopened.listRecordings()).toEqual([
      expect.objectContaining({ id: created.id, revision: updated.revision }),
    ]);
    expect(await reopened.getRecording(created.id)).toMatchObject({
      transcript: 'Synthetic fixture transcript.',
      status: 'ready',
      tasks: [
        { id: 'task-0001', completed: false, origin: 'extracted' },
        { id: 'task-0002', completed: true, origin: 'manual' },
      ],
    });
  });

  it('rejects stale saves without replacing the newer transcript', async () => {
    const store = await storeInTemporaryDirectory();
    const created = await recording(store);
    const saved = await store.updateRecording({
      id: created.id,
      baseRevision: created.revision,
      transcript: 'Student correction',
    });

    await expect(
      store.updateRecording({
        id: created.id,
        baseRevision: created.revision,
        transcript: 'Late processing result',
      }),
    ).rejects.toMatchObject<Partial<StorageError>>({ code: 'CONFLICT' });
    expect((await store.getRecording(created.id))?.transcript).toBe(
      saved.transcript,
    );
  });

  it('serializes concurrent edits and rejects a foreign recording reference', async () => {
    const store = await storeInTemporaryDirectory();
    const created = await recording(store);

    const [first, second] = await Promise.allSettled([
      store.updateRecording({
        id: created.id,
        baseRevision: created.revision,
        transcript: 'First editor',
      }),
      store.updateRecording({
        id: created.id,
        baseRevision: created.revision,
        transcript: 'Second editor',
      }),
    ]);
    expect(
      [first, second].filter(({ status }) => status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      [first, second].filter(({ status }) => status === 'rejected'),
    ).toHaveLength(1);

    await expect(
      store.updateRecording({
        id: 'recording-does-not-exist',
        baseRevision: 0,
        tasks: [
          {
            id: 'task-0003',
            title: 'Synthetic task',
            deadline: null,
            completed: false,
            origin: 'manual',
          },
        ],
      }),
    ).rejects.toMatchObject<Partial<StorageError>>({ code: 'NOT_FOUND' });
  });

  it('restores the prior database state when an atomic write fails', async () => {
    const store = await storeInTemporaryDirectory();
    const created = await recording(store);
    const root = store.paths.root;
    let writes = 0;
    const failingStore = await CatchStore.open(root, {
      persistDatabase: async (data, paths) => {
        if (writes++ === 0) {
          await writeFile(paths.database, data);
          return;
        }
        throw new Error('Synthetic disk failure');
      },
    });

    await expect(
      failingStore.updateRecording({
        id: created.id,
        baseRevision: created.revision,
        transcript: 'This must not persist',
      }),
    ).rejects.toMatchObject<Partial<StorageError>>({ code: 'STORAGE_FAILED' });

    expect((await failingStore.getRecording(created.id))?.transcript).toBe('');
    const reopened = await CatchStore.open(root);
    expect((await reopened.getRecording(created.id))?.transcript).toBe('');
  });

  it('requires ordered chunks and never creates a session after cancellation', async () => {
    const store = await storeInTemporaryDirectory();
    const { recordingId } = await store.beginAudio({
      mimeType: 'audio/webm',
      startedAt: 1_760_000_000_000,
      timeZone: 'UTC',
    });

    await expect(
      store.appendAudio({
        recordingId,
        seq: 1,
        bytes: new Uint8Array([1]),
      }),
    ).rejects.toMatchObject<Partial<StorageError>>({ code: 'CONFLICT' });
    await store.cancelAudio(recordingId);
    await store.cancelAudio(recordingId);
    expect(await store.listRecordings()).toEqual([]);
  });
});
