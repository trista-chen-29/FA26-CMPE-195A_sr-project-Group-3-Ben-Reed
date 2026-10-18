import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, ok } from '../shared/contracts';
import { createMockApi } from '../shared/mock-api';
import { sampleLecture } from './fixtures';
import { createPreviewApi, unwrap } from './preview-api';
import { RecordingWorkspace } from './recording-workspace';

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const confirmation =
  'I understand how Catch uses and stores recordings on this device.';

async function acceptConsent() {
  await screen.findByRole('dialog', { name: 'Before you record' });
  fireEvent.click(screen.getByRole('checkbox', { name: confirmation }));
  fireEvent.click(screen.getByRole('button', { name: 'Accept and continue' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

describe('first-run recording consent', () => {
  it('explains storage, planned deletion and downloads without requesting a microphone or starting capture', async () => {
    const api = createMockApi();
    const microphone = vi.spyOn(api, 'requestMicrophoneAccess');
    const begin = vi.spyOn(api, 'beginAudio');
    const preferences = vi.spyOn(api, 'getPreferences');
    const save = vi.spyOn(api, 'setPreferences');
    render(<RecordingWorkspace api={api} preview />);
    const dialog = await screen.findByRole('dialog', {
      name: 'Before you record',
    });
    expect(dialog.hasAttribute('data-open')).toBe(true);
    for (const text of [
      'Microphone access',
      'Stored on this device',
      'Planned deletion control',
      'One initial model download',
    ])
      expect(within(dialog).getByText(text)).toBeTruthy();
    expect(
      within(dialog).getByText(/not available in this workspace yet/),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(/it does not upload your audio/),
    ).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Before you record' }),
    );
    expect(
      (
        screen.getByRole('button', {
          name: 'Accept and continue',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // Even a synthetic click that bypasses modal inertness cannot begin.
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Start preview recording',
        hidden: true,
      }),
    );
    await waitFor(() => expect(preferences).toHaveBeenCalledTimes(2));
    expect(begin).not.toHaveBeenCalled();
    expect(microphone).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('dismisses without consent, restores focus, and reopens when recording is attempted', async () => {
    const api = createMockApi();
    const begin = vi.spyOn(api, 'beginAudio');
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    const record = screen.getByRole('button', {
      name: 'Start preview recording',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(record);
    expect(unwrap(await api.getPreferences()).consentAccepted).toBe(false);
    fireEvent.click(record);
    const dialog = await screen.findByRole('dialog');
    expect(begin).not.toHaveBeenCalled();
    fireEvent.keyDown(within(dialog).getByRole('heading'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(record);
    expect(unwrap(await api.getPreferences()).consentAccepted).toBe(false);
  });

  it('saves explicit acceptance, returns focus, and requires a separate start action', async () => {
    const api = createMockApi();
    const begin = vi.spyOn(api, 'beginAudio');
    const microphone = vi.spyOn(api, 'requestMicrophoneAccess');
    const save = vi.spyOn(api, 'setPreferences');
    render(<RecordingWorkspace api={api} preview />);
    await acceptConsent();
    const record = screen.getByRole('button', {
      name: 'Start preview recording',
    });
    expect(document.activeElement).toBe(record);
    expect(save).toHaveBeenCalledWith({ consentAccepted: true });
    expect(begin).not.toHaveBeenCalled();
    expect(microphone).not.toHaveBeenCalled();
    fireEvent.click(record);
    await screen.findByText('Recording preview — no microphone in use');
    expect(begin).not.toHaveBeenCalled();
    expect(microphone).not.toHaveBeenCalled();
  });

  it('keeps consent closed after a restart when the preference is accepted', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    const { unmount } = render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not grant consent when saving fails, and permits a retry', async () => {
    const api = createMockApi();
    const save = vi
      .spyOn(api, 'setPreferences')
      .mockResolvedValueOnce(fail('STORAGE_FAILED', 'Disk unavailable'));
    const begin = vi.spyOn(api, 'beginAudio');
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('checkbox', { name: confirmation }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Accept and continue' }),
    );
    await screen.findByRole('alert');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(unwrap(await api.getPreferences()).consentAccepted).toBe(false);
    expect(begin).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole('button', { name: 'Accept and continue' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('blocks start until preference loading completes', () => {
    const api = createMockApi();
    vi.spyOn(api, 'getPreferences').mockReturnValue(new Promise(() => {}));
    const begin = vi.spyOn(api, 'beginAudio');
    render(<RecordingWorkspace api={api} preview />);
    const record = screen.getByRole('button', {
      name: 'Start preview recording',
    }) as HTMLButtonElement;
    expect(record.disabled).toBe(true);
    fireEvent.click(record);
    expect(begin).not.toHaveBeenCalled();
  });

  it('fails closed when reading preferences fails', async () => {
    const api = createMockApi();
    vi.spyOn(api, 'getPreferences').mockResolvedValue(
      fail('STORAGE_FAILED', 'Unavailable'),
    );
    const begin = vi.spyOn(api, 'beginAudio');
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Start preview recording' }),
    );
    await screen.findByText(/The action could not be completed/);
    expect(begin).not.toHaveBeenCalled();
  });

  it('rechecks persisted consent at the recording boundary', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    const begin = vi.spyOn(api, 'beginAudio');
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    await api.setPreferences({ consentAccepted: false });
    fireEvent.click(
      screen.getByRole('button', { name: 'Start preview recording' }),
    );
    await screen.findByRole('dialog');
    expect(begin).not.toHaveBeenCalled();
  });

  it('synchronizes consent when it was accepted outside the workspace', async () => {
    const api = createMockApi();
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await api.setPreferences({ consentAccepted: true });
    fireEvent.click(
      screen.getByRole('button', { name: 'Start preview recording' }),
    );
    await screen.findByText('Recording preview — no microphone in use');
    expect(screen.getByText('Recording consent accepted')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not close the dialog when the API fails to confirm acceptance', async () => {
    const api = createMockApi();
    vi.spyOn(api, 'setPreferences').mockResolvedValue(
      ok({ consentAccepted: false, liveTranscript: false }),
    );
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('checkbox', { name: confirmation }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Accept and continue' }),
    );
    await screen.findByRole('alert');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stop preview' })).toBeNull();
  });
});

describe('recording workspace with shared mocks', () => {
  it('supports idle, recording, processing, results and selecting history', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    const microphone = vi.spyOn(api, 'requestMicrophoneAccess');
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Idle — ready for a new lecture');
    expect(screen.getByText(/No lectures yet/)).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Lecture title' }), {
      target: { value: 'Practice lecture' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Start preview recording' }),
    );
    await screen.findByText('Recording preview — no microphone in use');
    expect(screen.getByText('0 tasks')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Stop preview' }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stop preview' }));
    await screen.findByText('Processing sample lecture…');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Finish sample processing' }),
      ),
    );
    expect(
      screen
        .getByRole('button', { name: /Practice lecture/ })
        .getAttribute('disabled'),
    ).not.toBeNull();
    expect(screen.getByText('Preparing your transcript')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Finish sample processing' }),
    );
    await screen.findByText('2 tasks');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'New lecture' }),
      ),
    );
    expect(screen.getByText(/An algorithm is a sequence/)).toBeTruthy();
    expect(
      screen.getByRole('checkbox', { name: 'Read chapter 3' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Practice lecture.*Ready/ }),
    ).toBeTruthy();
    expect(unwrap(await api.listRecordings())).toEqual([]);
    expect(microphone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'New lecture' }));
    expect(screen.getByText('A fresh page for your lecture')).toBeTruthy();
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Lecture title',
        }) as HTMLInputElement
      ).value,
    ).toBe('Untitled lecture');
    fireEvent.click(screen.getByRole('button', { name: /Practice lecture/ }));
    await screen.findByText('2 tasks');
  });

  it('displays shared sample transcript and read-only tasks without writing recordings', async () => {
    const api = await createPreviewApi();
    await api.setPreferences({ consentAccepted: true });
    render(<RecordingWorkspace api={api} preview />);
    fireEvent.click(
      await screen.findByRole('button', { name: /Introduction to algorithms/ }),
    );
    await screen.findByText('2 tasks');
    const task = screen.getByRole('checkbox', { name: 'Read chapter 3' });
    const update = vi.spyOn(api, 'updateRecording');
    expect(task.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(task);
    expect(screen.getByText('0 of 2 complete')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New lecture' }));
    fireEvent.click(
      screen.getByRole('button', { name: /Introduction to algorithms/ }),
    );
    await screen.findByText('0 of 2 complete');
    expect(
      screen
        .getByRole('checkbox', { name: 'Read chapter 3' })
        .getAttribute('aria-checked'),
    ).toBe('false');
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByText(/Due Oct 16/)).toBeTruthy();
    expect(sampleLecture.tasks[0].completed).toBe(false);
  });

  it('cancels preview capture without adding a history row', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    const cancel = vi.spyOn(api, 'cancelAudio');
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    fireEvent.click(
      screen.getByRole('button', { name: 'Start preview recording' }),
    );
    await screen.findByRole('button', { name: 'Cancel preview' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel preview' }));
    await screen.findByText('Idle — ready for a new lecture');
    expect(cancel).not.toHaveBeenCalled();
    expect(unwrap(await api.listRecordings())).toEqual([]);
  });

  it('cleans up the preview timer when the workspace unmounts', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    const clear = vi.spyOn(window, 'clearInterval');
    const { unmount } = render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    fireEvent.click(
      screen.getByRole('button', { name: 'Start preview recording' }),
    );
    await screen.findByRole('button', { name: 'Cancel preview' });
    clear.mockClear();
    unmount();
    expect(clear).toHaveBeenCalledOnce();
  });

  it('does not call audio capture, recording updates, or deletion during the preview workflow', async () => {
    const api = createPreviewApi();
    await api.setPreferences({ consentAccepted: true });
    const calls = [
      vi.spyOn(api, 'beginAudio'),
      vi.spyOn(api, 'appendAudio'),
      vi.spyOn(api, 'finalizeAudio'),
      vi.spyOn(api, 'cancelAudio'),
      vi.spyOn(api, 'updateRecording'),
      vi.spyOn(api, 'deleteRecording'),
      vi.spyOn(api, 'requestMicrophoneAccess'),
    ];
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    fireEvent.click(
      screen.getByRole('button', { name: 'Start preview recording' }),
    );
    await screen.findByRole('button', { name: 'Stop preview' });
    fireEvent.click(screen.getByRole('button', { name: 'Stop preview' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Finish sample processing' }),
    );
    await screen.findByText('2 tasks');
    expect(screen.queryByRole('button', { name: /Delete lecture/ })).toBeNull();
    for (const call of calls) expect(call).not.toHaveBeenCalled();
    expect(unwrap(await api.listRecordings())).toHaveLength(1);
  });

  it('does not create synthetic recordings in the real storage integration', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    const begin = vi.spyOn(api, 'beginAudio');
    render(<RecordingWorkspace api={api} preview={false} />);
    await screen.findByText('Recording consent accepted');
    expect(
      (
        screen.getByRole('button', {
          name: 'Recording coming in #3',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      screen.queryByRole('button', { name: 'Finish sample processing' }),
    ).toBeNull();
    expect(begin).not.toHaveBeenCalled();
  });

  it('lets users leave a real processing recording without mutating it', async () => {
    const api = createMockApi();
    const processing: typeof sampleLecture = {
      ...sampleLecture,
      id: 'processing-recording-0001',
      title: 'Processing lecture',
      status: 'processing',
      transcript: '',
      tasks: [],
    };
    await api.setPreferences({ consentAccepted: true });
    vi.spyOn(api, 'listRecordings').mockResolvedValue(ok([processing]));
    vi.spyOn(api, 'getRecording').mockResolvedValue(ok(processing));
    const update = vi.spyOn(api, 'updateRecording');
    render(<RecordingWorkspace api={api} preview={false} />);
    const historyItem = await screen.findByRole('button', {
      name: /Processing lecture/,
    });
    fireEvent.click(historyItem);
    await screen.findByText('Processing lecture…');
    const newLecture = screen.getByRole('button', { name: 'New lecture' });
    await waitFor(() => expect(document.activeElement).toBe(newLecture));
    fireEvent.click(newLecture);
    await screen.findByText('Idle — ready for a new lecture');
    expect((historyItem as HTMLButtonElement).disabled).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it('shows elapsed time beyond the 75-minute pilot length', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    await act(async () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Start preview recording' }),
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(75 * 60 * 1000));
    expect(screen.getByLabelText('Lecture duration 75:00')).toBeTruthy();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(screen.getByLabelText('Lecture duration 75:05')).toBeTruthy();
  });

  it('blocks an empty lecture title without leaving idle', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    fireEvent.change(screen.getByRole('textbox', { name: 'Lecture title' }), {
      target: { value: '   ' },
    });
    expect(
      (
        screen.getByRole('button', {
          name: 'Start preview recording',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(screen.getByText('Idle — ready for a new lecture')).toBeTruthy();
  });

  it('shows a load error and blocks recording when history cannot be loaded', async () => {
    const api = createMockApi();
    vi.spyOn(api, 'listRecordings').mockResolvedValue(
      fail('STORAGE_FAILED', 'Unavailable'),
    );
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByRole('alert');
    expect(
      (
        screen.getByRole('button', {
          name: 'Start preview recording',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('keeps the workspace usable after a failed history selection', async () => {
    const api = createMockApi();
    const recording = { ...sampleLecture, id: 'other-recording-0001' };
    await api.setPreferences({ consentAccepted: true });
    vi.spyOn(api, 'listRecordings').mockResolvedValue(ok([recording]));
    vi.spyOn(api, 'getRecording')
      .mockResolvedValueOnce(fail('NOT_FOUND', 'Unavailable'))
      .mockResolvedValue(ok(recording));
    render(<RecordingWorkspace api={api} preview />);
    const historyItem = await screen.findByRole('button', {
      name: /Introduction to algorithms/,
    });
    fireEvent.click(historyItem);
    await screen.findByRole('alert');
    expect(screen.getByText('A fresh page for your lecture')).toBeTruthy();
    fireEvent.click(historyItem);
    await screen.findByText('2 tasks');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
