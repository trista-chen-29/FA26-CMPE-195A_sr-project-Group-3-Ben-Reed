import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, ok } from '../shared/contracts';
import { defaultTranscriptionModelId } from '../transcription/model-catalog';
import { sampleLecture } from './fixtures';
import {
  consentStorageKey,
  createPreviewApi,
  liveTranscriptStorageKey,
  transcriptionModelStorageKey,
  unwrap,
} from './preview-api';

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('workspace preview API', () => {
  it('serves shared sample data without persisting lecture content', async () => {
    const api = createPreviewApi();
    expect(unwrap(await api.listRecordings())).toEqual([
      expect.objectContaining({ id: sampleLecture.id }),
    ]);
    expect(unwrap(await api.getRecording(sampleLecture.id))).toEqual(
      sampleLecture,
    );
    expect(localStorage.length).toBe(0);
  });

  it('persists consent across fresh preview APIs', async () => {
    const first = createPreviewApi();
    expect(unwrap(await first.getPreferences()).consentAccepted).toBe(false);
    unwrap(await first.setPreferences({ consentAccepted: true }));
    expect(localStorage.getItem(consentStorageKey)).toBe('accepted');

    const next = createPreviewApi();
    expect(unwrap(await next.getPreferences()).consentAccepted).toBe(true);
    expect(localStorage.length).toBe(1);
  });

  it('persists an allowlisted transcription model across preview APIs', async () => {
    const first = createPreviewApi();
    expect(unwrap(await first.getPreferences()).transcriptionModel).toBe(
      defaultTranscriptionModelId,
    );

    unwrap(
      await first.setPreferences({
        transcriptionModel: 'onnx-community/whisper-tiny.en',
      }),
    );
    expect(localStorage.getItem(transcriptionModelStorageKey)).toBe(
      'onnx-community/whisper-tiny.en',
    );

    const next = createPreviewApi();
    expect(unwrap(await next.getPreferences()).transcriptionModel).toBe(
      'onnx-community/whisper-tiny.en',
    );
  });

  it('falls back to the default when preview storage has an unknown model', async () => {
    localStorage.setItem(transcriptionModelStorageKey, 'someone/unknown-model');
    expect(
      unwrap(await createPreviewApi().getPreferences()).transcriptionModel,
    ).toBe(defaultTranscriptionModelId);
  });

  it('defaults live captions on and remembers turning them off', async () => {
    const first = createPreviewApi();
    expect(unwrap(await first.getPreferences()).liveTranscript).toBe(true);
    unwrap(await first.setPreferences({ liveTranscript: false }));
    expect(localStorage.getItem(liveTranscriptStorageKey)).toBe('off');

    const next = createPreviewApi();
    expect(unwrap(await next.getPreferences()).liveTranscript).toBe(false);
    unwrap(await next.setPreferences({ liveTranscript: true }));
    expect(
      unwrap(await createPreviewApi().getPreferences()).liveTranscript,
    ).toBe(true);
  });

  it('does not treat malformed storage or failed writes as consent', async () => {
    localStorage.setItem(consentStorageKey, 'true');
    const api = createPreviewApi();
    expect(unwrap(await api.getPreferences()).consentAccepted).toBe(false);
    vi.stubGlobal('localStorage', {
      getItem: localStorage.getItem.bind(localStorage),
      setItem: () => {
        throw new Error('Unavailable');
      },
    });

    expect(await api.setPreferences({ consentAccepted: true })).toEqual(
      fail(
        'STORAGE_FAILED',
        'Consent could not be saved. Please retry before recording.',
      ),
    );
    expect(await api.getPreferences()).toEqual(
      ok({
        consentAccepted: false,
        liveTranscript: true,
        transcriptionModel: defaultTranscriptionModelId,
      }),
    );
  });

  it('reports model preference write failures without changing selection', async () => {
    const api = createPreviewApi();
    vi.stubGlobal('localStorage', {
      getItem: localStorage.getItem.bind(localStorage),
      setItem: () => {
        throw new Error('Unavailable');
      },
    });

    expect(
      await api.setPreferences({
        transcriptionModel: 'onnx-community/whisper-tiny.en',
      }),
    ).toEqual(
      fail(
        'STORAGE_FAILED',
        'Transcription model could not be saved. Please retry.',
      ),
    );
    expect(unwrap(await api.getPreferences()).transcriptionModel).toBe(
      defaultTranscriptionModelId,
    );
  });

  it('fails closed when browser storage cannot be read', async () => {
    const api = createPreviewApi();
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('Unavailable');
      },
    });
    expect(await api.getPreferences()).toEqual(
      fail('STORAGE_FAILED', 'Recording consent could not be loaded.'),
    );
  });

  it('rechecks consent after storage changes', async () => {
    const api = createPreviewApi();
    unwrap(await api.setPreferences({ consentAccepted: true }));
    localStorage.setItem(consentStorageKey, 'declined');
    expect(unwrap(await api.getPreferences()).consentAccepted).toBe(false);
  });
});

describe('workspace preview recordings', () => {
  it('lists recordings made through the audio API beside the sample', async () => {
    const api = createPreviewApi();
    const { recordingId } = unwrap(
      await api.beginAudio({
        mimeType: 'audio/webm;codecs=opus',
        startedAt: sampleLecture.startedAt + 1000,
        timeZone: 'UTC',
      }),
    );
    unwrap(
      await api.appendAudio({
        recordingId,
        seq: 0,
        bytes: new Uint8Array([1]),
      }),
    );
    unwrap(
      await api.finalizeAudio({
        recordingId,
        chunkCount: 1,
        durationMs: 1000,
        title: 'Session recording',
      }),
    );
    expect(unwrap(await api.listRecordings()).map(({ id }) => id)).toEqual([
      recordingId,
      sampleLecture.id,
    ]);
    expect(unwrap(await api.getRecording(recordingId)).title).toBe(
      'Session recording',
    );
    // Session recordings live in memory only.
    expect(localStorage.length).toBe(0);
  });
});
