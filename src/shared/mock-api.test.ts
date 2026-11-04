import { describe, expect, it } from 'vitest';
import type { Result } from './contracts';
import { createMockApi } from './mock-api';

function value<T>(result: Result<T>): T {
  if (!result.ok)
    throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

async function begin(api = createMockApi()) {
  const { recordingId } = value(
    await api.beginAudio({
      mimeType: 'audio/webm;codecs=opus',
      startedAt: 1_760_000_000_000,
      timeZone: 'America/Los_Angeles',
    }),
  );
  return { api, recordingId };
}

describe('mock api: streaming audio', () => {
  it('appends chunks in order and reads them back in ranges', async () => {
    const { api, recordingId } = await begin();
    for (const [seq, bytes] of [[1, 2], [3], [4, 5, 6]].entries())
      value(
        await api.appendAudio({
          recordingId,
          seq,
          bytes: new Uint8Array(bytes),
        }),
      );
    const recording = value(
      await api.finalizeAudio({
        recordingId,
        chunkCount: 3,
        durationMs: 4_500_000,
        title: 'CMPE 195A',
      }),
    );
    expect(recording).toMatchObject({
      status: 'processing',
      revision: 0,
      audio: { byteLength: 6 },
    });
    expect([
      ...value(await api.readAudio({ recordingId, offset: 1, length: 3 })),
    ]).toEqual([2, 3, 4]);
    expect(
      value(await api.readAudio({ recordingId, offset: 6, length: 3 }))
        .byteLength,
    ).toBe(0);
  });

  it('rejects out-of-order chunks and a finalize that missed one', async () => {
    const { api, recordingId } = await begin();
    value(
      await api.appendAudio({
        recordingId,
        seq: 0,
        bytes: new Uint8Array([1]),
      }),
    );
    const skipped = await api.appendAudio({
      recordingId,
      seq: 2,
      bytes: new Uint8Array([3]),
    });
    expect(skipped.ok || skipped.error.code).toBe('CONFLICT');
    const short = await api.finalizeAudio({
      recordingId,
      chunkCount: 2,
      durationMs: 1000,
      title: 'x',
    });
    expect(short.ok || short.error.code).toBe('CONFLICT');
    expect(value(await api.listRecordings())).toEqual([]);
  });

  it('cancel discards the capture and is safe to repeat', async () => {
    const { api, recordingId } = await begin();
    value(
      await api.appendAudio({
        recordingId,
        seq: 0,
        bytes: new Uint8Array([1]),
      }),
    );
    value(await api.cancelAudio({ recordingId }));
    value(await api.cancelAudio({ recordingId }));
    const late = await api.finalizeAudio({
      recordingId,
      chunkCount: 1,
      durationMs: 1000,
      title: 'x',
    });
    expect(late.ok || late.error.code).toBe('NOT_FOUND');
    expect(value(await api.listRecordings())).toEqual([]);
  });
});

describe('mock api: recordings', () => {
  it('rejects stale writes so late results cannot overwrite edits', async () => {
    const { api, recordingId } = await begin();
    value(
      await api.appendAudio({
        recordingId,
        seq: 0,
        bytes: new Uint8Array([1]),
      }),
    );
    value(
      await api.finalizeAudio({
        recordingId,
        chunkCount: 1,
        durationMs: 1000,
        title: 'Lecture',
      }),
    );

    const edited = value(
      await api.updateRecording({
        id: recordingId,
        baseRevision: 0,
        transcript: 'edited by hand',
      }),
    );
    expect(edited.revision).toBe(1);
    const stale = await api.updateRecording({
      id: recordingId,
      baseRevision: 0,
      transcript: 'late worker result',
    });
    expect(stale.ok || stale.error.code).toBe('CONFLICT');
    expect(value(await api.getRecording(recordingId)).transcript).toBe(
      'edited by hand',
    );
  });

  it('replaces tasks atomically and deletes everything', async () => {
    const { api, recordingId } = await begin();
    value(
      await api.appendAudio({
        recordingId,
        seq: 0,
        bytes: new Uint8Array([1]),
      }),
    );
    value(
      await api.finalizeAudio({
        recordingId,
        chunkCount: 1,
        durationMs: 1000,
        title: 'Lecture',
      }),
    );
    const updated = value(
      await api.updateRecording({
        id: recordingId,
        baseRevision: 0,
        status: 'ready',
        tasks: [
          {
            id: 'task-0001',
            title: 'Quiz 2',
            deadline: { date: '2026-10-16', time: null },
            completed: false,
            origin: 'extracted',
          },
          {
            id: 'task-0002',
            title: 'Email TA',
            deadline: null,
            completed: true,
            origin: 'manual',
          },
        ],
      }),
    );
    expect(updated).toMatchObject({ status: 'ready', revision: 1 });
    expect(updated.tasks.map((t) => t.id)).toEqual(['task-0001', 'task-0002']);

    value(await api.deleteRecording(recordingId));
    value(await api.deleteRecording(recordingId));
    expect((await api.getRecording(recordingId)).ok).toBe(false);
    expect(
      (await api.readAudio({ recordingId, offset: 0, length: 1 })).ok,
    ).toBe(false);
  });

  it('validates preferences and ids like main must', async () => {
    const api = createMockApi();
    expect(value(await api.getPreferences())).toEqual({
      consentAccepted: false,
      liveTranscript: true,
      transcriptionModel: 'onnx-community/whisper-base.en',
    });
    expect(
      value(await api.setPreferences({ consentAccepted: true }))
        .consentAccepted,
    ).toBe(true);
    expect(
      value(
        await api.setPreferences({
          transcriptionModel: 'onnx-community/whisper-tiny.en',
        }),
      ).transcriptionModel,
    ).toBe('onnx-community/whisper-tiny.en');
    const unsupportedModel = await api.setPreferences({
      transcriptionModel: 'someone/unknown-model',
    } as never);
    expect(unsupportedModel.ok || unsupportedModel.error.code).toBe(
      'INVALID_INPUT',
    );
    const unknown = await api.setPreferences({ theme: 'dark' } as never);
    expect(unknown.ok || unknown.error.code).toBe('INVALID_INPUT');
    const badId = await api.getRecording('../catch.db');
    expect(badId.ok || badId.error.code).toBe('INVALID_INPUT');
  });
});
