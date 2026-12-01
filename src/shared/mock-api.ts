// In-memory CatchApi for component tests and for UI work before the real
// preload/main (#4) lands. It validates input and enforces the same rules main
// must, so it doubles as the reference behaviour for #4's integration tests.
import type { CatchApi } from './api';
import {
  AudioAppend,
  AudioBegin,
  AudioCancel,
  AudioFinalize,
  AudioRead,
  DiagnosticEvent,
  Id,
  PreferencesPatch,
  RecordingUpdate,
  StorageTarget,
  defaultPreferences,
  fail,
  ok,
  parse,
  type Recording,
} from './contracts';

export function createMockApi(): CatchApi {
  const recordings = new Map<string, Recording>();
  const audio = new Map<string, Uint8Array>();
  const partials = new Map<
    string,
    { begin: AudioBegin; chunks: Uint8Array<ArrayBuffer>[] }
  >();
  let preferences = { ...defaultPreferences };

  return {
    async listRecordings() {
      return ok(
        [...recordings.values()]
          .map(
            ({
              audio: _a,
              transcript: _t,
              tasks: _k,
              suggestions: _s,
              ...summary
            }) => summary,
          )
          .sort((a, b) => b.startedAt - a.startedAt),
      );
    },

    async getRecording(id) {
      const valid = parse(Id, id);
      if (!valid.ok) return valid;
      const recording = recordings.get(valid.value);
      return recording
        ? ok(recording)
        : fail('NOT_FOUND', 'Recording not found');
    },

    async updateRecording(input) {
      const valid = parse(RecordingUpdate, input);
      if (!valid.ok) return valid;
      const { id, baseRevision, ...patch } = valid.value;
      const current = recordings.get(id);
      if (!current) return fail('NOT_FOUND', 'Recording not found');
      if (current.revision !== baseRevision)
        return fail('CONFLICT', 'Recording changed since it was loaded');
      const next = { ...current, ...patch, revision: current.revision + 1 };
      recordings.set(id, next);
      return ok(next);
    },

    async deleteRecording(id) {
      const valid = parse(Id, id);
      if (!valid.ok) return valid;
      recordings.delete(valid.value);
      audio.delete(valid.value);
      return ok(undefined);
    },

    async beginAudio(input) {
      const valid = parse(AudioBegin, input);
      if (!valid.ok) return valid;
      const recordingId = crypto.randomUUID();
      partials.set(recordingId, { begin: valid.value, chunks: [] });
      return ok({ recordingId });
    },

    async appendAudio(input) {
      const valid = parse(AudioAppend, input);
      if (!valid.ok) return valid;
      const partial = partials.get(valid.value.recordingId);
      if (!partial) return fail('NOT_FOUND', 'Recording is not in progress');
      if (valid.value.seq !== partial.chunks.length)
        return fail(
          'CONFLICT',
          `Expected audio chunk ${partial.chunks.length}`,
        );
      partial.chunks.push(valid.value.bytes.slice());
      return ok(undefined);
    },

    async finalizeAudio(input) {
      const valid = parse(AudioFinalize, input);
      if (!valid.ok) return valid;
      const { recordingId, chunkCount, durationMs, title } = valid.value;
      const partial = partials.get(recordingId);
      if (!partial) return fail('NOT_FOUND', 'Recording is not in progress');
      if (chunkCount !== partial.chunks.length)
        return fail(
          'CONFLICT',
          `Received ${partial.chunks.length} audio chunks`,
        );
      const bytes = new Uint8Array(
        await new Blob(partial.chunks).arrayBuffer(),
      );
      const recording: Recording = {
        id: recordingId,
        title,
        startedAt: partial.begin.startedAt,
        timeZone: partial.begin.timeZone,
        durationMs,
        status: 'processing',
        error: null,
        revision: 0,
        audio: {
          mimeType: partial.begin.mimeType,
          byteLength: bytes.byteLength,
        },
        transcript: '',
        tasks: [],
        suggestions: { pending: [], answered: [] },
      };
      partials.delete(recordingId);
      audio.set(recordingId, bytes);
      recordings.set(recordingId, recording);
      return ok(recording);
    },

    async cancelAudio(input) {
      const valid = parse(AudioCancel, input);
      if (!valid.ok) return valid;
      partials.delete(valid.value.recordingId);
      return ok(undefined);
    },

    async readAudio(input) {
      const valid = parse(AudioRead, input);
      if (!valid.ok) return valid;
      const { recordingId, offset, length } = valid.value;
      const bytes = audio.get(recordingId);
      if (!bytes) return fail('NOT_FOUND', 'Audio not found');
      return ok(bytes.slice(offset, offset + length));
    },

    async getPreferences() {
      return ok({ ...preferences });
    },

    async setPreferences(patch) {
      const valid = parse(PreferencesPatch, patch);
      if (!valid.ok) return valid;
      preferences = { ...preferences, ...valid.value };
      return ok({ ...preferences });
    },

    async getStorageInfo() {
      return ok({
        recordings: '/mock/catch/recordings',
        database: '/mock/catch/catch.db',
        diagnostics: '/mock/catch/diagnostics.log',
      });
    },

    async revealStorage(target) {
      const valid = parse(StorageTarget, target);
      return valid.ok ? ok(undefined) : valid;
    },

    async requestMicrophoneAccess() {
      return ok(true);
    },

    logDiagnostic(event) {
      parse(DiagnosticEvent, event);
    },
    onPowerStateChange() {
      return () => {};
    },
  };
}
