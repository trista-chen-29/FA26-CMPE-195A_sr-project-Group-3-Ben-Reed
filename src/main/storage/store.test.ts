import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import inlineInitSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import { afterEach, describe, expect, it } from 'vitest';

import { defaultPreferences } from '../../shared/contracts';
import type { StoragePaths } from './paths';
import { CatchStore, StorageError } from './store';

const directories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'catch-store-'));
  directories.push(directory);
  return directory;
}

async function storeInTemporaryDirectory(): Promise<CatchStore> {
  return CatchStore.open(await temporaryDirectory());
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

    expect(await store.getPreferences()).toEqual(defaultPreferences);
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
    await store.setPreferences({
      consentAccepted: true,
      transcriptionModel: 'onnx-community/whisper-tiny.en',
    });

    const reopened = await CatchStore.open(store.paths.root);
    expect(await reopened.getPreferences()).toEqual({
      ...defaultPreferences,
      consentAccepted: true,
      transcriptionModel: 'onnx-community/whisper-tiny.en',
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

  it('persists suggestions across a reopen and deletes them with the recording (#8)', async () => {
    const store = await storeInTemporaryDirectory();
    const created = await recording(store);
    const suggestions = {
      pending: [
        {
          id: 'suggestion-0001',
          title: 'Lab 3',
          due: 'Friday',
          deadline: { date: '2025-10-10', time: null },
        },
        {
          id: 'suggestion-0002',
          title: 'Bring a calculator',
          due: 'next class',
          deadline: null,
        },
      ],
      answered: ['Quiz on recursion'],
    };
    const saved = await store.updateRecording({
      id: created.id,
      baseRevision: created.revision,
      suggestions,
      tasks: [
        {
          id: 'task-0001',
          title: 'Read chapter 4',
          deadline: null,
          completed: false,
          origin: 'extracted',
        },
      ],
    });
    // A save that leaves suggestions out keeps them.
    await store.updateRecording({
      id: created.id,
      baseRevision: saved.revision,
      transcript: 'Synthetic fixture transcript.',
    });

    const reopened = await CatchStore.open(store.paths.root);
    expect((await reopened.getRecording(created.id))?.suggestions).toEqual(
      suggestions,
    );
    await reopened.deleteRecording(created.id);
    const SQL = await inlineInitSqlJs();
    const database = new SQL.Database(
      new Uint8Array(await readFile(store.paths.database)),
    );
    expect(
      database.exec(
        `SELECT (SELECT count(*) FROM task_suggestions)
              + (SELECT count(*) FROM answered_suggestions)
              + (SELECT count(*) FROM tasks)`,
      )[0].values[0][0],
    ).toBe(0);
  });

  it('upgrades a version 1 database without losing recordings', async () => {
    const root = await temporaryDirectory();
    const SQL = await inlineInitSqlJs();
    const v1 = new SQL.Database();
    v1.run(
      `CREATE TABLE schema_version (version INTEGER NOT NULL);
       INSERT INTO schema_version VALUES (1);
       CREATE TABLE recordings (
         id TEXT PRIMARY KEY, title TEXT NOT NULL, started_at INTEGER NOT NULL,
         time_zone TEXT NOT NULL, duration_ms INTEGER NOT NULL,
         audio_mime_type TEXT NOT NULL, audio_byte_length INTEGER NOT NULL,
         transcript TEXT NOT NULL, status TEXT NOT NULL, error_code TEXT,
         error_message TEXT, revision INTEGER NOT NULL);
       CREATE TABLE tasks (
         id TEXT PRIMARY KEY,
         recording_id TEXT NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
         title TEXT NOT NULL, deadline_date TEXT, deadline_time TEXT,
         completed INTEGER NOT NULL, origin TEXT NOT NULL,
         position INTEGER NOT NULL);
       CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
       INSERT INTO settings VALUES ('consentAccepted', 'true');
       INSERT INTO recordings VALUES ('recording-v1-0001', 'Old lecture',
         1760000000000, 'UTC', 1000, 'audio/webm', 3, 'Old transcript.',
         'ready', NULL, NULL, 4);
       INSERT INTO tasks VALUES ('task-v1-0001', 'recording-v1-0001',
         'Read chapter 1', NULL, NULL, 0, 'manual', 0);`,
    );
    await writeFile(path.join(root, 'catch.sqlite'), v1.export());

    const store = await CatchStore.open(root);
    expect(await store.getPreferences()).toMatchObject({
      consentAccepted: true,
    });
    expect(await store.getRecording('recording-v1-0001')).toMatchObject({
      transcript: 'Old transcript.',
      revision: 4,
      tasks: [{ id: 'task-v1-0001', title: 'Read chapter 1' }],
      suggestions: { pending: [], answered: [] },
    });
    const upgraded = new SQL.Database(
      new Uint8Array(await readFile(store.paths.database)),
    );
    expect(
      upgraded.exec('SELECT version FROM schema_version')[0].values,
    ).toEqual([[2]]);
  });

  it('refuses a database from a newer app version', async () => {
    const root = await temporaryDirectory();
    const SQL = await inlineInitSqlJs();
    const newer = new SQL.Database();
    newer.run(
      'CREATE TABLE schema_version (version INTEGER NOT NULL); INSERT INTO schema_version VALUES (3);',
    );
    await writeFile(path.join(root, 'catch.sqlite'), newer.export());
    await expect(CatchStore.open(root)).rejects.toThrow(
      'Storage was created by a newer app version.',
    );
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
    // Opening an unchanged database never writes, so only the edit fails.
    const failingStore = await CatchStore.open(root, {
      persistDatabase: async () => {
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

  it('restores completed audio for retry when final database persistence fails', async () => {
    const root = await temporaryDirectory();
    let writes = 0;
    const store = await CatchStore.open(root, {
      persistDatabase: async (data, paths) => {
        if (writes++ === 1) throw new Error('Synthetic disk failure');
        await writeFile(paths.database, data);
      },
    });
    const { recordingId } = await store.beginAudio({
      mimeType: 'audio/webm',
      startedAt: 1_760_000_000_000,
      timeZone: 'UTC',
    });
    await store.appendAudio({
      recordingId,
      seq: 0,
      bytes: new Uint8Array([1, 2, 3]),
    });
    const finalize = {
      recordingId,
      chunkCount: 1,
      durationMs: 3_000,
      title: 'Synthetic lecture',
    };

    await expect(store.finalizeAudio(finalize)).rejects.toMatchObject<
      Partial<StorageError>
    >({ code: 'STORAGE_FAILED' });
    expect(await store.getRecording(recordingId)).toBeNull();
    expect(
      new Uint8Array(
        await readFile(
          path.join(store.paths.recordings, `${recordingId}.partial`),
        ),
      ),
    ).toEqual(new Uint8Array([1, 2, 3]));

    const retried = await store.finalizeAudio(finalize);
    expect(retried.audio.byteLength).toBe(3);
    expect(
      await store.readAudio({ recordingId, offset: 1, length: 8 }),
    ).toEqual(new Uint8Array([2, 3]));
    expect(
      await store.readAudio({ recordingId, offset: 3, length: 8 }),
    ).toEqual(new Uint8Array());
  });

  it('serializes overlapping audio chunks with the same sequence', async () => {
    const store = await storeInTemporaryDirectory();
    const { recordingId } = await store.beginAudio({
      mimeType: 'audio/webm',
      startedAt: 1_760_000_000_000,
      timeZone: 'UTC',
    });

    const results = await Promise.allSettled([
      store.appendAudio({
        recordingId,
        seq: 0,
        bytes: new Uint8Array([1]),
      }),
      store.appendAudio({
        recordingId,
        seq: 0,
        bytes: new Uint8Array([2]),
      }),
    ]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(
      1,
    );

    const saved = await store.finalizeAudio({
      recordingId,
      chunkCount: 1,
      durationMs: 1_000,
      title: 'Concurrent synthetic lecture',
    });
    expect(saved.audio.byteLength).toBe(1);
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

  it('reports when a recording starts and when the last one ends', async () => {
    const changes: boolean[] = [];
    const store = await CatchStore.open(await temporaryDirectory(), {
      onRecordingChange: (recording) => changes.push(recording),
    });
    await recording(store);
    const begin = {
      mimeType: 'audio/webm',
      startedAt: 1_760_000_000_000,
      timeZone: 'UTC',
    };
    const first = await store.beginAudio(begin);
    const second = await store.beginAudio(begin);
    await store.cancelAudio(first.recordingId);
    await store.cancelAudio(second.recordingId);
    expect(changes).toEqual([true, false, true, true, true, false]);
  });

  it('opens an unchanged database without saving it again', async () => {
    const store = await storeInTemporaryDirectory();
    const created = await recording(store);
    let writes = 0;

    const reopened = await CatchStore.open(store.paths.root, {
      persistDatabase: async () => {
        writes += 1;
      },
    });

    expect(writes).toBe(0);
    expect(await reopened.listRecordings()).toEqual([
      expect.objectContaining({ id: created.id }),
    ]);
  });

  it('saves a new database and one missing a default preference', async () => {
    const root = await temporaryDirectory();
    let writes = 0;
    const persistDatabase = async (data: Uint8Array, paths: StoragePaths) => {
      writes += 1;
      await writeFile(paths.database, data);
    };
    const store = await CatchStore.open(root, { persistDatabase });
    expect(writes).toBe(1);

    // Not the last default inserted, which getRowsModified() would miss.
    const [missing] = Object.keys(defaultPreferences);
    const SQL = await inlineInitSqlJs();
    const saved = new SQL.Database(await readFile(store.paths.database));
    saved.run('DELETE FROM settings WHERE key = ?', [missing]);
    await writeFile(store.paths.database, saved.export());

    await CatchStore.open(root, { persistDatabase });
    expect(writes).toBe(2);
    const restored = new SQL.Database(await readFile(store.paths.database));
    expect(
      restored.exec('SELECT key FROM settings WHERE key = ?', [missing]),
    ).toHaveLength(1);
  });
});
