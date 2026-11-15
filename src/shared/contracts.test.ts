import { describe, expect, it } from 'vitest';
import {
  AudioBegin,
  AudioMimeType,
  Deadline,
  DiagnosticEvent,
  PreferencesPatch,
  RecordingUpdate,
  TimeZone,
  parse,
} from './contracts';

const valid =
  (schema: { safeParse(x: unknown): { success: boolean } }) => (x: unknown) =>
    schema.safeParse(x).success;

const task = (id: string) => ({
  id,
  title: 'Read chapter 10',
  deadline: { date: '2026-10-16', time: '23:59' },
  completed: false,
  origin: 'extracted',
});

describe('contracts', () => {
  it('uses wall-clock deadlines and real IANA zones', () => {
    expect(valid(Deadline)({ date: '2026-10-16', time: null })).toBe(true);
    expect(valid(Deadline)({ date: '2026-10-16', time: '09:30:00' })).toBe(
      false,
    );
    expect(valid(Deadline)({ date: '2026-10-16T09:30Z', time: null })).toBe(
      false,
    );
    expect(valid(TimeZone)('America/Los_Angeles')).toBe(true);
    expect(valid(TimeZone)('Mars/Olympus_Mons')).toBe(false);
  });

  it('accepts MediaRecorder audio types only', () => {
    for (const mime of [
      'audio/webm;codecs=opus',
      'audio/mp4; codecs="mp4a.40.2"',
    ])
      expect(valid(AudioMimeType)(mime), mime).toBe(true);
    for (const mime of ['video/webm', 'audio/wav', 'audio/webm/../../x'])
      expect(valid(AudioMimeType)(mime), mime).toBe(false);
  });

  it('rejects unknown keys, path-like ids and duplicate task ids', () => {
    expect(valid(PreferencesPatch)({ liveTranscript: true, admin: true })).toBe(
      false,
    );
    expect(
      valid(AudioBegin)({
        mimeType: 'audio/webm',
        startedAt: 0,
        timeZone: 'UTC',
        path: '/etc/passwd',
      }),
    ).toBe(false);
    const update = {
      id: 'rec-00001',
      baseRevision: 0,
      tasks: [task('task-0001')],
    };
    expect(valid(RecordingUpdate)(update)).toBe(true);
    expect(valid(RecordingUpdate)({ ...update, id: '../../etc/passwd' })).toBe(
      false,
    );
    expect(
      valid(RecordingUpdate)({
        ...update,
        tasks: [task('task-0001'), task('task-0001')],
      }),
    ).toBe(false);
  });

  it('validates saved task suggestions (#8)', () => {
    const suggestion = {
      id: 'suggestion-0001',
      title: 'Lab 3',
      due: 'Friday',
      deadline: { date: '2026-10-09', time: null },
    };
    const update = (suggestions: unknown) =>
      valid(RecordingUpdate)({ id: 'rec-00001', baseRevision: 0, suggestions });
    expect(update({ pending: [suggestion], answered: ['Quiz'] })).toBe(true);
    expect(update({ pending: [], answered: [] })).toBe(true);
    expect(
      update({ pending: [{ ...suggestion, id: '../x' }], answered: [] }),
    ).toBe(false);
    expect(
      update({ pending: [{ ...suggestion, due: ' ' }], answered: [] }),
    ).toBe(false);
    expect(update({ pending: [suggestion] })).toBe(false);
    expect(update({ pending: [], answered: [], extra: true })).toBe(false);
  });

  it('accepts only allowlisted transcription model preferences', () => {
    expect(
      valid(PreferencesPatch)({
        transcriptionModel: 'onnx-community/whisper-tiny.en',
      }),
    ).toBe(true);
    expect(
      valid(PreferencesPatch)({ transcriptionModel: 'someone/unknown-model' }),
    ).toBe(false);
  });

  it('keeps lecture content out of diagnostics and error messages', () => {
    const sentence = 'the midterm covers chapters one through four';
    expect(
      valid(DiagnosticEvent)({
        event: 'transcription.failed',
        details: { backend: 'wasm', ms: 1200 },
      }),
    ).toBe(true);
    for (const details of [{ title: sentence }, { [sentence]: 1 }]) {
      const result = parse(DiagnosticEvent, { event: 'task.saved', details });
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain('midterm');
    }
    expect(
      valid(DiagnosticEvent)({ event: 'C:\\Users\\me\\lecture.webm' }),
    ).toBe(false);
  });
});
