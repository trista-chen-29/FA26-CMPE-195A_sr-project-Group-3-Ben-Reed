import {
  appendFile,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import inlineInitSqlJs, { type Database } from 'sql.js/dist/sql-wasm-inline.js';

import {
  defaultPreferences,
  type AppError,
  type AudioAppend,
  type AudioBegin,
  type AudioFinalize,
  type AudioRead,
  type Preferences,
  type PreferencesPatch,
  type Recording,
  type RecordingSummary,
  type RecordingUpdate,
  type StorageInfo,
} from '../../shared/contracts';
import { TranscriptionModelId } from '../../transcription/model-catalog';
import { ensureStoragePaths, storagePaths, type StoragePaths } from './paths';

type PartialAudio = {
  mimeType: string;
  nextSequence: number;
  path: string;
  startedAt: number;
  timeZone: string;
};

type RecordingRow = {
  id: string;
  title: string;
  started_at: number;
  time_zone: string;
  duration_ms: number;
  audio_mime_type: string;
  audio_byte_length: number;
  transcript: string;
  status: Recording['status'];
  error_code: AppError['code'] | null;
  error_message: string | null;
  revision: number;
};

type TaskRow = {
  id: string;
  title: string;
  deadline_date: string | null;
  deadline_time: string | null;
  completed: number;
  origin: 'manual' | 'extracted';
  position: number;
};

type SuggestionRow = {
  id: string;
  title: string;
  due: string | null;
  deadline_date: string | null;
  deadline_time: string | null;
};

// Version 2 added saved task suggestions (#8).
const SCHEMA_VERSION = 2;

type PersistDatabase = (data: Uint8Array, paths: StoragePaths) => Promise<void>;

type CatchStoreOptions = {
  persistDatabase?: PersistDatabase;
  /**
   * Called with true when a recording starts and with whether any is still
   * in progress whenever one ends, so main can keep the computer awake.
   */
  onRecordingChange?: (recording: boolean) => void;
};

/**
 * Saves the database safely. Catch writes a complete temporary copy first, then
 * replaces the old database only after that copy is ready.
 */
async function writeDatabaseFile(
  data: Uint8Array,
  paths: StoragePaths,
): Promise<void> {
  const temporary = `${paths.database}.tmp`;
  try {
    await writeFile(temporary, data);
    await rename(temporary, paths.database);
  } catch (error) {
    await rm(temporary, { force: true });
    throw new StorageError('STORAGE_FAILED', 'Changes could not be saved.', {
      cause: error,
    });
  }
}

/**
 * A storage error that is safe to show without exposing private information.
 * `cause` keeps the operating system's error for the diagnostic log, which
 * records only its code (#10).
 */
export class StorageError extends Error {
  constructor(
    readonly code: AppError['code'],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export class CatchStore {
  /**
   * Creates the store after its folders and database are ready. Other files
   * should call `CatchStore.open()` instead of using this directly.
   */
  private constructor(
    private database: Database,
    readonly paths: StoragePaths,
    private readonly partials = new Map<string, PartialAudio>(),
    private readonly persistDatabase: PersistDatabase = writeDatabaseFile,
    private readonly onRecordingChange?: (recording: boolean) => void,
  ) {}

  private writeTail: Promise<unknown> = Promise.resolve();

  /**
   * Opens the saved database, or creates it on the first run. Missing tables and
   * settings are added without deleting anything already saved.
   */
  static async open(
    root: string,
    options: CatchStoreOptions = {},
  ): Promise<CatchStore> {
    const paths = storagePaths(root);
    await ensureStoragePaths(paths);
    const SQL = await inlineInitSqlJs();
    let data: Uint8Array | undefined;
    try {
      data = new Uint8Array(await readFile(paths.database));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new StorageError(
          'STORAGE_FAILED',
          'Storage could not be opened.',
          { cause: error },
        );
      }
    }
    const store = new CatchStore(
      new SQL.Database(data),
      paths,
      new Map(),
      options.persistDatabase,
      options.onRecordingChange,
    );
    store.migrate();
    // Saving an unchanged database on every launch would let a read-only file
    // or a full disk stop Catch from opening. total_changes() counts every row
    // migrate() inserts; getRowsModified() counts only the last statement's.
    const migrated = store.one<{ changes: number }>(
      'SELECT total_changes() AS changes',
    );
    if (migrated?.changes) await store.persist();
    return store;
  }

  /** Lists saved recordings from newest to oldest without loading their tasks. */
  async listRecordings(): Promise<RecordingSummary[]> {
    return this.rows<RecordingRow>(
      `SELECT id, title, started_at, time_zone, duration_ms, audio_mime_type,
              audio_byte_length, transcript, status, error_code, error_message,
              revision
       FROM recordings ORDER BY started_at DESC`,
    ).map((row) => this.summary(row));
  }

  /** Loads one recording with its transcript and tasks, or returns `null`. */
  async getRecording(id: string): Promise<Recording | null> {
    return this.readRecording(id);
  }

  /** Combines one recording row and its task rows into a complete recording. */
  private readRecording(id: string): Recording | null {
    const row = this.one<RecordingRow>(
      `SELECT id, title, started_at, time_zone, duration_ms, audio_mime_type,
              audio_byte_length, transcript, status, error_code, error_message,
              revision
       FROM recordings WHERE id = ?`,
      [id],
    );
    if (!row) return null;
    return {
      ...this.summary(row),
      audio: {
        mimeType: row.audio_mime_type,
        byteLength: row.audio_byte_length,
      },
      transcript: row.transcript,
      tasks: this.rows<TaskRow>(
        `SELECT id, title, deadline_date, deadline_time, completed, origin, position
         FROM tasks WHERE recording_id = ? ORDER BY position ASC`,
        [id],
      ).map((task) => ({
        id: task.id,
        title: task.title,
        deadline:
          task.deadline_date === null
            ? null
            : { date: task.deadline_date, time: task.deadline_time },
        completed: task.completed === 1,
        origin: task.origin,
      })),
      suggestions: {
        pending: this.rows<SuggestionRow>(
          `SELECT id, title, due, deadline_date, deadline_time
           FROM task_suggestions WHERE recording_id = ? ORDER BY position ASC`,
          [id],
        ).map((suggestion) => ({
          id: suggestion.id,
          title: suggestion.title,
          due: suggestion.due,
          deadline:
            suggestion.deadline_date === null
              ? null
              : {
                  date: suggestion.deadline_date,
                  time: suggestion.deadline_time,
                },
        })),
        answered: this.rows<{ title: string }>(
          `SELECT title FROM answered_suggestions
           WHERE recording_id = ? ORDER BY position ASC`,
          [id],
        ).map(({ title }) => title),
      },
    };
  }

  /**
   * Saves changes to a recording and its tasks together. It rejects an edit
   * based on an older revision so newer work is not overwritten.
   */
  async updateRecording(input: RecordingUpdate): Promise<Recording> {
    await this.transaction(() => {
      const current = this.readRecording(input.id);
      if (!current) throw new StorageError('NOT_FOUND', 'Recording not found.');
      // The revision is like an edition number. An edit based on an older
      // edition must not overwrite a newer transcript.
      if (current.revision !== input.baseRevision) {
        throw new StorageError(
          'CONFLICT',
          'Recording changed since it was loaded.',
        );
      }
      this.database.run(
        `UPDATE recordings
         SET title = ?, transcript = ?, status = ?, error_code = ?,
             error_message = ?, revision = ?
         WHERE id = ?`,
        [
          input.title ?? current.title,
          input.transcript ?? current.transcript,
          input.status ?? current.status,
          input.error === undefined
            ? (current.error?.code ?? null)
            : (input.error?.code ?? null),
          input.error === undefined
            ? (current.error?.message ?? null)
            : (input.error?.message ?? null),
          current.revision + 1,
          input.id,
        ],
      );
      if (input.tasks) {
        this.database.run('DELETE FROM tasks WHERE recording_id = ?', [
          input.id,
        ]);
        input.tasks.forEach((task, position) => {
          this.database.run(
            `INSERT INTO tasks
             (id, recording_id, title, deadline_date, deadline_time, completed,
              origin, position)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              task.id,
              input.id,
              task.title,
              task.deadline?.date ?? null,
              task.deadline?.time ?? null,
              task.completed ? 1 : 0,
              task.origin,
              position,
            ],
          );
        });
      }
      if (input.suggestions) {
        this.database.run(
          'DELETE FROM task_suggestions WHERE recording_id = ?',
          [input.id],
        );
        this.database.run(
          'DELETE FROM answered_suggestions WHERE recording_id = ?',
          [input.id],
        );
        input.suggestions.pending.forEach((suggestion, position) => {
          this.database.run(
            `INSERT INTO task_suggestions
             (id, recording_id, title, due, deadline_date, deadline_time,
              position)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              suggestion.id,
              input.id,
              suggestion.title,
              suggestion.due,
              suggestion.deadline?.date ?? null,
              suggestion.deadline?.time ?? null,
              position,
            ],
          );
        });
        input.suggestions.answered.forEach((title, position) => {
          this.database.run(
            `INSERT INTO answered_suggestions (recording_id, title, position)
             VALUES (?, ?, ?)`,
            [input.id, title, position],
          );
        });
      }
    });
    const updated = await this.getRecording(input.id);
    if (!updated)
      throw new StorageError('STORAGE_FAILED', 'Recording could not be saved.');
    return updated;
  }

  /**
   * Deletes a recording's audio and database entry. Its tasks are deleted with
   * it, and asking to delete an already-missing recording is still successful.
   */
  async deleteRecording(id: string): Promise<void> {
    const recording = await this.getRecording(id);
    if (!recording) return;
    const audioPath = this.audioPath(id, recording.audio.mimeType);
    try {
      await rm(audioPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new StorageError(
          'STORAGE_FAILED',
          'Recording audio could not be removed.',
          { cause: error },
        );
      }
    }
    await this.transaction(() => {
      this.database.run('DELETE FROM recordings WHERE id = ?', [id]);
    });
  }

  /**
   * Starts a recording with a safe generated ID and an empty temporary audio
   * file. It is not added to the database until Stop finishes successfully.
   */
  async beginAudio(input: AudioBegin): Promise<{ recordingId: string }> {
    const recordingId = crypto.randomUUID();
    const partialPath = path.join(
      this.paths.recordings,
      `${recordingId}.partial`,
    );
    await writeFile(partialPath, new Uint8Array());
    this.partials.set(recordingId, {
      mimeType: input.mimeType,
      nextSequence: 0,
      path: partialPath,
      startedAt: input.startedAt,
      timeZone: input.timeZone,
    });
    this.onRecordingChange?.(true);
    return { recordingId };
  }

  /**
   * Adds the next piece of audio. Pieces must arrive in order, and each waits
   * its turn so two writes cannot become mixed together.
   */
  async appendAudio(input: AudioAppend): Promise<void> {
    await this.enqueueWrite(async () => {
      const partial = this.partials.get(input.recordingId);
      if (!partial)
        throw new StorageError('NOT_FOUND', 'Recording is not in progress.');
      if (input.seq !== partial.nextSequence) {
        throw new StorageError(
          'CONFLICT',
          'Audio chunks must be saved in order.',
        );
      }
      await appendFile(partial.path, input.bytes);
      partial.nextSequence += 1;
    });
  }

  /** Waits its turn, then turns the unfinished capture into a saved recording. */
  async finalizeAudio(input: AudioFinalize): Promise<Recording> {
    return this.enqueueWrite(() => this.finalizeQueuedAudio(input));
  }

  /**
   * Checks that every audio piece arrived, gives the file its final name, and
   * adds the recording to SQLite. It keeps the audio if saving SQLite fails.
   */
  private async finalizeQueuedAudio(input: AudioFinalize): Promise<Recording> {
    const partial = this.partials.get(input.recordingId);
    if (!partial)
      throw new StorageError('NOT_FOUND', 'Recording is not in progress.');
    if (input.chunkCount !== partial.nextSequence) {
      throw new StorageError('CONFLICT', 'Audio recording is incomplete.');
    }
    const audioPath = this.audioPath(input.recordingId, partial.mimeType);
    let movedToFinalPath = false;
    try {
      // Ask the operating system for the size instead of loading the lecture.
      const audio = await stat(partial.path);
      await rename(partial.path, audioPath);
      movedToFinalPath = true;
      await this.runTransaction(() => {
        this.database.run(
          `INSERT INTO recordings
           (id, title, started_at, time_zone, duration_ms, audio_mime_type,
            audio_byte_length, transcript, status, error_code, error_message,
            revision)
           VALUES (?, ?, ?, ?, ?, ?, ?, '', 'processing', NULL, NULL, 0)`,
          [
            input.recordingId,
            input.title,
            partial.startedAt,
            partial.timeZone,
            input.durationMs,
            partial.mimeType,
            audio.size,
          ],
        );
      });
    } catch (error) {
      if (movedToFinalPath) {
        try {
          // Move the audio back to its temporary name so saving can be retried.
          await rename(audioPath, partial.path);
        } catch {
          // Keep the completed audio at its final path for startup recovery.
          this.partials.delete(input.recordingId);
          this.onRecordingChange?.(this.partials.size > 0);
        }
      }
      if (error instanceof StorageError) throw error;
      throw new StorageError(
        'STORAGE_FAILED',
        'Recording could not be saved.',
        {
          cause: error,
        },
      );
    }
    this.partials.delete(input.recordingId);
    this.onRecordingChange?.(this.partials.size > 0);
    const recording = await this.getRecording(input.recordingId);
    if (!recording)
      throw new StorageError('STORAGE_FAILED', 'Recording could not be saved.');
    return recording;
  }

  /**
   * Deletes an unfinished recording without adding it to the database. Calling
   * Cancel again is safe even when the temporary file is already gone.
   */
  async cancelAudio(id: string): Promise<void> {
    await this.enqueueWrite(async () => {
      const partial = this.partials.get(id);
      this.partials.delete(id);
      this.onRecordingChange?.(this.partials.size > 0);
      if (partial) await rm(partial.path, { force: true });
    });
  }

  /**
   * Reads one small section of a saved audio file. An empty result means the
   * caller reached the end, so the whole lecture never needs to load at once.
   */
  async readAudio(input: AudioRead): Promise<Uint8Array> {
    const recording = await this.getRecording(input.recordingId);
    if (!recording) throw new StorageError('NOT_FOUND', 'Audio not found.');
    try {
      const audio = await open(
        this.audioPath(input.recordingId, recording.audio.mimeType),
        'r',
      );
      try {
        // Return only this requested section, not the entire lecture.
        const bytes = Buffer.alloc(input.length);
        const { bytesRead } = await audio.read(
          bytes,
          0,
          input.length,
          input.offset,
        );
        return Uint8Array.from(bytes.subarray(0, bytesRead));
      } finally {
        await audio.close();
      }
    } catch (error) {
      throw new StorageError('NOT_FOUND', 'Audio not found.', { cause: error });
    }
  }

  /** Loads saved preferences and fills in defaults for anything not saved yet. */
  async getPreferences(): Promise<Preferences> {
    const stored = this.rows<{ key: keyof Preferences; value: string }>(
      'SELECT key, value FROM settings',
    );
    return stored.reduce(
      (preferences, setting) => {
        // The model id is text. Every other saved preference is a boolean.
        if (setting.key === 'transcriptionModel') {
          const model = TranscriptionModelId.safeParse(setting.value);
          return model.success
            ? { ...preferences, transcriptionModel: model.data }
            : preferences;
        }
        if (
          setting.key === 'consentAccepted' ||
          setting.key === 'liveTranscript'
        ) {
          return { ...preferences, [setting.key]: setting.value === 'true' };
        }
        return preferences;
      },
      { ...defaultPreferences },
    );
  }

  /** Saves the provided preference changes and returns the complete settings. */
  async setPreferences(patch: PreferencesPatch): Promise<Preferences> {
    await this.transaction(() => {
      Object.entries(patch).forEach(([key, value]) => {
        this.database.run(
          `INSERT INTO settings (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          [key, String(value)],
        );
      });
    });
    return this.getPreferences();
  }

  /** Returns the approved Catch folders that the settings screen may reveal. */
  storageInfo(): StorageInfo {
    return {
      recordings: this.paths.recordings,
      database: this.paths.database,
      diagnostics: this.paths.diagnostics,
    };
  }

  /**
   * Makes sure the required tables, indexes, and default settings exist. It
   * refuses a database from a newer Catch version that this code cannot read.
   */
  private migrate(): void {
    // Every task belongs to a recording, like a bookmark belongs to a book.
    // Deleting the recording also removes those tasks.
    this.database.run('PRAGMA foreign_keys = ON');
    this.database.run(
      `CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);
       CREATE TABLE IF NOT EXISTS recordings (
         id TEXT PRIMARY KEY,
         title TEXT NOT NULL,
         started_at INTEGER NOT NULL,
         time_zone TEXT NOT NULL,
         duration_ms INTEGER NOT NULL,
         audio_mime_type TEXT NOT NULL,
         audio_byte_length INTEGER NOT NULL,
         transcript TEXT NOT NULL,
         status TEXT NOT NULL,
         error_code TEXT,
         error_message TEXT,
         revision INTEGER NOT NULL
       );
       CREATE TABLE IF NOT EXISTS tasks (
         id TEXT PRIMARY KEY,
         recording_id TEXT NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
         title TEXT NOT NULL,
         deadline_date TEXT,
         deadline_time TEXT,
         completed INTEGER NOT NULL,
         origin TEXT NOT NULL,
         position INTEGER NOT NULL
       );
       CREATE TABLE IF NOT EXISTS task_suggestions (
         id TEXT PRIMARY KEY,
         recording_id TEXT NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
         title TEXT NOT NULL,
         due TEXT,
         deadline_date TEXT,
         deadline_time TEXT,
         position INTEGER NOT NULL
       );
       CREATE TABLE IF NOT EXISTS answered_suggestions (
         recording_id TEXT NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
         title TEXT NOT NULL,
         position INTEGER NOT NULL,
         PRIMARY KEY (recording_id, position)
       );
       CREATE TABLE IF NOT EXISTS settings (
         key TEXT PRIMARY KEY,
         value TEXT NOT NULL
       );
       CREATE INDEX IF NOT EXISTS tasks_recording_idx ON tasks(recording_id, position);
       CREATE INDEX IF NOT EXISTS task_suggestions_recording_idx ON task_suggestions(recording_id, position);
       CREATE INDEX IF NOT EXISTS recordings_started_idx ON recordings(started_at DESC);`,
    );
    Object.entries(defaultPreferences).forEach(([key, value]) => {
      this.database.run(
        'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
        [key, String(value)],
      );
    });
    const version = this.one<{ version: number }>(
      'SELECT version FROM schema_version LIMIT 1',
    );
    if (version && version.version > SCHEMA_VERSION) {
      throw new StorageError(
        'STORAGE_FAILED',
        'Storage was created by a newer app version.',
      );
    }
    // Version 1 needs only the tables created above; nothing is rewritten.
    if (!version)
      this.database.run('INSERT INTO schema_version VALUES (?)', [
        SCHEMA_VERSION,
      ]);
    else if (version.version < SCHEMA_VERSION)
      this.database.run('UPDATE schema_version SET version = ?', [
        SCHEMA_VERSION,
      ]);
  }

  /** Sends one database change through the single-file write line. */
  private transaction(operation: () => void): Promise<void> {
    return this.enqueueWrite(() => this.runTransaction(operation));
  }

  /**
   * Places one change in line behind earlier changes. If it fails, its caller
   * sees the error, but later changes are still allowed to take their turn.
   */
  private enqueueWrite<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.writeTail.then(operation);
    this.writeTail = next.catch(() => undefined);
    return next;
  }

  /**
   * Saves a group of database changes as one unit. If any part fails, Catch
   * restores the copy it made before the changes started.
   */
  private async runTransaction(operation: () => void): Promise<void> {
    const before = this.database.export();
    try {
      // sql.js turns foreign keys off again on every export(), and with them
      // the cascades that delete a recording's tasks and suggestions.
      this.database.run('PRAGMA foreign_keys = ON');
      this.database.run('BEGIN IMMEDIATE');
      operation();
      this.database.run('COMMIT');
      await this.persist();
    } catch (error) {
      try {
        this.database.run('ROLLBACK');
      } catch {
        // The transaction may have committed before an atomic file write failed.
      }
      // Return memory to the same version that is still safely stored on disk.
      this.database.close();
      const SQL = await inlineInitSqlJs();
      this.database = new SQL.Database(before);
      if (error instanceof StorageError) throw error;
      throw new StorageError('STORAGE_FAILED', 'Changes could not be saved.', {
        cause: error,
      });
    }
  }

  /** Turns the in-memory database into bytes and saves them to disk. */
  private async persist(): Promise<void> {
    await this.persistDatabase(this.database.export(), this.paths);
  }

  /** Runs a safe SQL read and returns all matching rows. */
  private rows<T>(sql: string, parameters: Array<string | number> = []): T[] {
    const statement = this.database.prepare(sql, parameters);
    const rows: T[] = [];
    try {
      while (statement.step()) rows.push(statement.getAsObject() as T);
    } finally {
      statement.free();
    }
    return rows;
  }

  /** Runs a SQL read and returns the first match, or `null` if none exists. */
  private one<T>(
    sql: string,
    parameters: Array<string | number> = [],
  ): T | null {
    return this.rows<T>(sql, parameters)[0] ?? null;
  }

  /** Turns a database row into the smaller recording summary used by the UI. */
  private summary(row: RecordingRow): RecordingSummary {
    return {
      id: row.id,
      title: row.title,
      startedAt: row.started_at,
      timeZone: row.time_zone,
      durationMs: row.duration_ms,
      status: row.status,
      error:
        row.error_code === null || row.error_message === null
          ? null
          : { code: row.error_code, message: row.error_message },
      revision: row.revision,
    };
  }

  /** Chooses the correct filename ending for an approved audio format. */
  private audioPath(id: string, mimeType: string): string {
    const extension = mimeType.includes('ogg')
      ? 'ogg'
      : mimeType.includes('mp4')
        ? 'm4a'
        : 'webm';
    return path.join(this.paths.recordings, `${id}.${extension}`);
  }
}
