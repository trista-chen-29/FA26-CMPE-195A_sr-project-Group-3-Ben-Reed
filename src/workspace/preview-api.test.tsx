import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, ok } from '../shared/contracts';
import { sampleLecture } from './fixtures';
import {
  consentStorageKey,
  createPreviewApi,
  liveTranscriptStorageKey,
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
      ok({ consentAccepted: false, liveTranscript: true }),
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
