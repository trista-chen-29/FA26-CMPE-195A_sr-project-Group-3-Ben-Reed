import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import {
  MicrophoneError,
  startMicrophone,
  type MicrophoneCapture,
  type StartMicrophoneOptions,
} from '../audio/microphone';
import { decodeForWhisper } from '../audio/decode';
import type { CatchApi } from '../shared/api';
import { fail, ok, type TranscriptionResult } from '../shared/contracts';
import type { PowerState } from '../shared/api';
import { TranscriptionError } from '../transcription/protocol';
import { createMockApi } from '../shared/mock-api';
import { sampleLecture } from './fixtures';
import { createPreviewApi, unwrap } from './preview-api';
import { RecordingWorkspace } from './recording-workspace';

// No real media devices in tests: each start hands back a fake capture whose
// options let a test drive the input level and device loss.
vi.mock('../audio/microphone', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../audio/microphone')>()),
  startMicrophone: vi.fn(),
}));
const microphoneStart = vi.mocked(startMicrophone);

// No model download or worker in tests either.
// Word-like tone bursts (240 ms on, 60 ms off): the speech gate needs the
// gaps real speech has to tell it from steady noise.
const wordAt = (sample: number) =>
  sample % 4800 < 3840
    ? 0.1 * Math.sin((2 * Math.PI * 220 * sample) / 16_000)
    : 0;
const decodedSamples = Float32Array.from({ length: 32_000 }, (_, i) =>
  wordAt(i),
);
// The full pass sends a copy of each speech slice; this clip is one slice.
const isFullPass = (samples: Float32Array) =>
  samples.length === decodedSamples.length &&
  samples.every((value, i) => value === decodedSamples[i]);
vi.mock('../audio/decode', () => ({
  decodeForWhisper: vi.fn(),
}));
const whisper = vi.hoisted(() => ({
  transcribe: vi.fn(),
  load: vi.fn(),
  dispose: vi.fn(),
  onProgress: vi.fn(),
  listeners: new Set<(progress: { loaded: number; total: number }) => void>(),
}));
const modelController = vi.hoisted(() => ({
  activate: vi.fn(),
  // The real controller frees only an idle model; these tests release when idle.
  release: vi.fn(() => whisper.dispose()),
}));
vi.mock('../transcription/model-controller', () => ({
  activateWhisperModel: modelController.activate,
  releaseWhisperModel: modelController.release,
}));
const taskModel = vi.hoisted(() => {
  // Like the real client: shared, and released when the last hold lets go.
  const model = {
    holds: 0,
    prepare: vi.fn(),
    load: vi.fn(),
    release: vi.fn(),
    hold: () => {
      model.holds++;
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        if (--model.holds === 0) model.release();
      };
    },
    generate: vi.fn(),
    onProgress: vi.fn(),
  };
  return model;
});
vi.mock('../tasks/task-model-client', () => ({
  getTaskModelClient: () => taskModel,
}));
const taskReply = (...tasks: { title: string; due?: string | null }[]) =>
  JSON.stringify({ tasks });
const whisperResult = (
  text: string,
  backend: 'webgpu' | 'wasm' = 'webgpu',
): TranscriptionResult => ({
  model: 'onnx-community/whisper-base.en',
  backend,
  segments: text ? [{ seq: 0, startMs: 0, endMs: 1000, text }] : [],
});
function deferTranscription() {
  let resolve!: (result: TranscriptionResult) => void;
  let reject!: (error: unknown) => void;
  whisper.transcribe.mockImplementationOnce(
    () =>
      new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      }),
  );
  return {
    resolve: (result: TranscriptionResult) => resolve(result),
    reject: (error: unknown) => reject(error),
  };
}
let lastCapture: MicrophoneCapture & {
  options: StartMicrophoneOptions;
  stop: Mock<MicrophoneCapture['stop']>;
  cancel: Mock<MicrophoneCapture['cancel']>;
};

beforeEach(() => {
  localStorage.clear();
  vi.mocked(decodeForWhisper).mockReset().mockResolvedValue(decodedSamples);
  whisper.transcribe
    .mockReset()
    .mockResolvedValue(whisperResult('Hello class.'));
  whisper.dispose.mockReset();
  whisper.load.mockReset().mockResolvedValue({
    backend: 'webgpu',
    encoder: 'fp16',
    decoder: 'webgpu',
  });
  taskModel.prepare.mockReset().mockResolvedValue(true);
  taskModel.load.mockReset().mockResolvedValue('webgpu');
  taskModel.release.mockReset();
  taskModel.holds = 0;
  taskModel.generate.mockReset().mockResolvedValue(taskReply());
  taskModel.onProgress.mockReset().mockReturnValue(() => {});
  whisper.listeners.clear();
  whisper.onProgress.mockReset().mockImplementation((listener) => {
    whisper.listeners.add(listener);
    return () => whisper.listeners.delete(listener);
  });
  modelController.activate.mockReset().mockResolvedValue(whisper);
  microphoneStart.mockReset();
  microphoneStart.mockImplementation(async (options = {}) => {
    lastCapture = {
      options,
      mimeType: 'audio/webm;codecs=opus',
      // Like MediaRecorder, the last chunk is delivered as recording stops;
      // the workspace streams it to storage rather than keeping a clip. A
      // second of speech in 1000 bytes is just enough to be kept.
      stop: vi.fn(async () => {
        options.onChunk?.(
          new Blob(['audio'.repeat(200)], { type: 'audio/webm;codecs=opus' }),
        );
        return {
          blob: new Blob([], { type: 'audio/webm;codecs=opus' }),
          mimeType: 'audio/webm;codecs=opus',
          durationMs: 1000,
          speechMs: 1000,
        };
      }),
      cancel: vi.fn<MicrophoneCapture['cancel']>(),
    };
    return lastCapture;
  });
});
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

const permission =
  'I confirm that the professor has given permission for this lecture to be recorded.';

// Every recording starts with the professor-permission confirmation (#86).
async function startRecording() {
  fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
  const dialog = await screen.findByRole('dialog', {
    name: 'Permission to record',
  });
  fireEvent.click(within(dialog).getByRole('checkbox', { name: permission }));
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Record lecture' }),
  );
}

describe('professor permission', () => {
  async function renderConsented() {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    return api;
  }

  it('blocks the microphone until the professor’s permission is confirmed', async () => {
    const api = await renderConsented();
    const microphone = vi.spyOn(api, 'requestMicrophoneAccess');
    const begin = vi.spyOn(api, 'beginAudio');
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Permission to record',
    });
    const record = within(dialog).getByRole('button', {
      name: 'Record lecture',
    }) as HTMLButtonElement;
    expect(record.disabled).toBe(true);
    fireEvent.click(record);
    expect(microphone).not.toHaveBeenCalled();
    expect(begin).not.toHaveBeenCalled();
    expect(microphoneStart).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('checkbox', { name: permission }));
    expect(record.disabled).toBe(false);
    fireEvent.click(record);
    await screen.findByText('Recording — microphone in use');
    expect(microphone).toHaveBeenCalledOnce();
    expect(begin).toHaveBeenCalledOnce();
  });

  it('cancels without recording and returns focus to Start', async () => {
    const api = await renderConsented();
    const microphone = vi.spyOn(api, 'requestMicrophoneAccess');
    const record = screen.getByRole('button', { name: 'Start recording' });
    for (const dismiss of ['button', 'escape'] as const) {
      fireEvent.click(record);
      const dialog = await screen.findByRole('dialog', {
        name: 'Permission to record',
      });
      fireEvent.click(
        within(dialog).getByRole('checkbox', { name: permission }),
      );
      if (dismiss === 'button')
        fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      else
        fireEvent.keyDown(within(dialog).getByRole('checkbox'), {
          key: 'Escape',
        });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(document.activeElement).toBe(record);
    }
    expect(microphone).not.toHaveBeenCalled();
    expect(microphoneStart).not.toHaveBeenCalled();
    expect(screen.getByText('Idle — ready for a new lecture')).toBeTruthy();
  });

  it('asks again for the next recording', async () => {
    await renderConsented();
    await startRecording();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Cancel recording' }),
    );
    await screen.findByText('Idle — ready for a new lecture');
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Permission to record',
    });
    expect(
      (
        within(dialog).getByRole('button', {
          name: 'Record lecture',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(microphoneStart).toHaveBeenCalledOnce();
  });
});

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
      'Kept until you delete it',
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
    // Base UI moves focus into the popup a frame after it opens.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Before you record' }),
      ),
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
        name: 'Start recording',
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
      name: 'Start recording',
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
      name: 'Start recording',
    });
    expect(document.activeElement).toBe(record);
    expect(save).toHaveBeenCalledWith({ consentAccepted: true });
    expect(begin).not.toHaveBeenCalled();
    expect(microphone).not.toHaveBeenCalled();
    expect(microphoneStart).not.toHaveBeenCalled();
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    // Storage opens only once the student has started recording.
    expect(begin).toHaveBeenCalledOnce();
    expect(microphone).toHaveBeenCalledOnce();
    expect(microphoneStart).toHaveBeenCalledOnce();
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
      name: 'Start recording',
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
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    await screen.findByRole('dialog');
    expect(begin).not.toHaveBeenCalled();
  });

  it('synchronizes consent when it was accepted outside the workspace', async () => {
    const api = createMockApi();
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await api.setPreferences({ consentAccepted: true });
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    expect(screen.getByText('Recording consent accepted')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not close the dialog when the API fails to confirm acceptance', async () => {
    const api = createMockApi();
    vi.spyOn(api, 'setPreferences').mockResolvedValue(
      ok({
        consentAccepted: false,
        liveTranscript: false,
        transcriptionModel: 'onnx-community/whisper-base.en',
      }),
    );
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('checkbox', { name: confirmation }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Accept and continue' }),
    );
    await screen.findByRole('alert');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stop recording' })).toBeNull();
  });
});

describe('recording workspace with shared mocks', () => {
  it('activates the persisted model for live and final transcription', async () => {
    const api = createMockApi();
    await api.setPreferences({
      consentAccepted: true,
      transcriptionModel: 'onnx-community/whisper-tiny.en',
    });
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    expect(modelController.activate).toHaveBeenCalledWith(
      'onnx-community/whisper-tiny.en',
    );
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    expect(modelController.activate).toHaveBeenLastCalledWith(
      'onnx-community/whisper-tiny.en',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    await screen.findByText('Hello class.');
    expect(whisper.load).toHaveBeenCalledOnce();
    expect(whisper.transcribe).toHaveBeenCalledWith(decodedSamples, {
      timestamps: false,
    });
  });

  it('reports model switching as available only while transcription is idle', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    const availability = vi.fn();
    render(
      <RecordingWorkspace
        api={api}
        preview
        onModelSwitchAvailabilityChange={availability}
      />,
    );
    await waitFor(() => expect(availability).toHaveBeenLastCalledWith(true));
    await startRecording();
    await waitFor(() => expect(availability).toHaveBeenLastCalledWith(false));
    const transcription = deferTranscription();
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    await screen.findByText('Transcribing on this device…');
    expect(availability).toHaveBeenLastCalledWith(false);
    await act(async () => transcription.resolve(whisperResult('Finished.')));
    await screen.findByText('Finished.');
    await waitFor(() => expect(availability).toHaveBeenLastCalledWith(true));
  });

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
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    expect(screen.getByText('0 tasks')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Stop recording' }),
      ),
    );
    const transcription = deferTranscription();
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    await screen.findByText('Transcribing on this device…');
    expect(
      screen
        .getByRole('button', { name: /Practice lecture/ })
        .getAttribute('disabled'),
    ).not.toBeNull();
    expect(screen.getByText('Preparing your transcript')).toBeTruthy();
    expect(decodeForWhisper).toHaveBeenCalledWith(expect.any(Blob));
    expect(whisper.transcribe).toHaveBeenCalledWith(decodedSamples, {
      timestamps: false,
    });
    await act(async () => transcription.resolve(whisperResult('Hello class.')));
    await screen.findByText('Hello class.');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'New lecture' }),
      ),
    );
    expect(screen.getByText('Transcribed on this device · GPU')).toBeTruthy();
    expect(screen.getByText('0 tasks')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Practice lecture.*Ready/ }),
    ).toBeTruthy();
    // The recording is stored and its transcript saved through the API.
    const stored = unwrap(await api.listRecordings());
    expect(stored).toHaveLength(1);
    expect(unwrap(await api.getRecording(stored[0].id))).toMatchObject({
      title: 'Practice lecture',
      status: 'ready',
      transcript: 'Hello class.',
    });
    expect(microphone).toHaveBeenCalledOnce();
    expect(lastCapture.stop).toHaveBeenCalledOnce();
    expect(
      screen.getByLabelText('Play recording of Practice lecture'),
    ).toBeTruthy();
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
    await screen.findByText('Hello class.');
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

  it('cancels capture without adding a history row', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    const cancel = vi.spyOn(api, 'cancelAudio');
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    await startRecording();
    await screen.findByRole('button', { name: 'Cancel recording' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel recording' }));
    await screen.findByText('Idle — ready for a new lecture');
    expect(lastCapture.cancel).toHaveBeenCalledOnce();
    expect(lastCapture.stop).not.toHaveBeenCalled();
    // The partial file is discarded and never becomes a recording.
    await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(unwrap(await api.listRecordings())).toEqual([]);
  });

  it('cleans up power listeners and capture when the workspace unmounts', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    const dispose = vi.fn();
    vi.spyOn(api, 'onPowerStateChange').mockReturnValue(dispose);
    const { unmount } = render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    await startRecording();
    await screen.findByRole('button', { name: 'Cancel recording' });
    unmount();
    expect(dispose).toHaveBeenCalledOnce();
    expect(lastCapture.cancel).toHaveBeenCalledOnce();
  });

  it('stores preview recordings through the audio API, beside the sample', async () => {
    const api = createPreviewApi();
    await api.setPreferences({ consentAccepted: true });
    const begin = vi.spyOn(api, 'beginAudio');
    const append = vi.spyOn(api, 'appendAudio');
    const finalize = vi.spyOn(api, 'finalizeAudio');
    const update = vi.spyOn(api, 'updateRecording');
    const remove = vi.spyOn(api, 'deleteRecording');
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    await startRecording();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Stop recording' }),
    );
    await screen.findByText('Hello class.');
    expect(begin).toHaveBeenCalledOnce();
    expect(append).toHaveBeenCalledWith(expect.objectContaining({ seq: 0 }));
    expect(finalize).toHaveBeenCalledWith(
      expect.objectContaining({ chunkCount: 1, title: 'Untitled lecture' }),
    );
    // Only the transcript is written back; nothing is deleted.
    expect(update).toHaveBeenCalledOnce();
    expect(remove).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Delete lecture/ })).toBeNull();
    expect(unwrap(await api.listRecordings())).toHaveLength(2);
  });

  it('records through the real API once #4 provides it', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    render(<RecordingWorkspace api={api} preview={false} />);
    await screen.findByText('Recording consent accepted');
    expect(screen.queryByText(/sample data/)).toBeNull();
    await startRecording();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Stop recording' }),
    );
    await screen.findByText('Hello class.');
    const [stored] = unwrap(await api.listRecordings());
    expect(unwrap(await api.getRecording(stored.id))).toMatchObject({
      status: 'ready',
      transcript: 'Hello class.',
      revision: 1,
      audio: { mimeType: 'audio/webm;codecs=opus', byteLength: 1000 },
    });
    expect(
      screen.getByLabelText('Play recording of Untitled lecture'),
    ).toBeTruthy();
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

  it('shows captured duration beyond 75 minutes without counting clock jumps', async () => {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Permission to record',
    });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: permission }));
    // Fake the clock only now: findByRole cannot settle inside act().
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    await act(async () =>
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Record lecture' }),
      ),
    );
    act(() => lastCapture.options.onDuration?.(75 * 60 * 1000));
    expect(screen.getByLabelText('Lecture duration 75:00')).toBeTruthy();
    await act(async () => vi.advanceTimersByTimeAsync(3 * 60 * 60 * 1000));
    expect(screen.getByLabelText('Lecture duration 75:00')).toBeTruthy();
    act(() => lastCapture.options.onDuration?.(75 * 60 * 1000 + 5000));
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
          name: 'Start recording',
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
          name: 'Start recording',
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

describe('microphone capture', () => {
  async function renderReady() {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    const result = render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    return { api, ...result };
  }

  it('stays idle when the OS denies microphone access', async () => {
    const { api } = await renderReady();
    vi.spyOn(api, 'requestMicrophoneAccess').mockResolvedValue(ok(false));
    await startRecording();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'does not have permission to use the microphone',
    );
    expect(microphoneStart).not.toHaveBeenCalled();
    expect(screen.getByText('Idle — ready for a new lecture')).toBeTruthy();
  });

  it('shows device errors and allows another attempt', async () => {
    await renderReady();
    microphoneStart.mockRejectedValueOnce(new MicrophoneError('no-device'));
    await startRecording();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'No microphone was found',
    );
    const record = screen.getByRole('button', { name: 'Start recording' });
    await waitFor(() => expect(record.hasAttribute('disabled')).toBe(false));
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the live input level while recording', async () => {
    await renderReady();
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    const meter = screen.getByRole('meter', { name: 'Microphone level' });
    expect(meter.getAttribute('aria-valuenow')).toBe('0');
    act(() => lastCapture.options.onLevel?.(0.42));
    expect(meter.getAttribute('aria-valuenow')).toBe('42');
  });

  it('asks before the window closes mid-recording', async () => {
    await renderReady();
    const close = vi.spyOn(window, 'close').mockImplementation(() => {});
    const blocked = () => {
      const unload = new Event('beforeunload', { cancelable: true });
      act(() => void window.dispatchEvent(unload));
      return unload.defaultPrevented;
    };
    const ask = () =>
      screen.findByRole('dialog', { name: 'A lecture is still recording' });
    expect(blocked()).toBe(false);
    await startRecording();
    await screen.findByText('Recording — microphone in use');

    expect(blocked()).toBe(true);
    fireEvent.click(
      within(await ask()).getByRole('button', { name: 'Keep recording' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('Recording — microphone in use')).toBeTruthy();

    expect(blocked()).toBe(true);
    fireEvent.click(
      within(await ask()).getByRole('button', { name: 'Close anyway' }),
    );
    expect(close).toHaveBeenCalledOnce();
    expect(blocked()).toBe(false);
  });

  it('keeps the captured clip and explains when the device is lost', async () => {
    await renderReady();
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    deferTranscription();
    act(() => lastCapture.options.onDeviceLost?.());
    expect((await screen.findByRole('alert')).textContent).toContain(
      'microphone was disconnected',
    );
    expect(lastCapture.stop).toHaveBeenCalledOnce();
    expect(screen.getByText('Transcribing on this device…')).toBeTruthy();
    expect(
      screen.getByLabelText('Play recording of Untitled lecture'),
    ).toBeTruthy();
  });

  it('releases a microphone that finishes starting after unmount', async () => {
    let finish!: () => void;
    microphoneStart.mockImplementationOnce(
      (options = {}) =>
        new Promise((resolve) => {
          finish = () => {
            lastCapture = {
              options,
              mimeType: 'audio/webm',
              stop: vi.fn<MicrophoneCapture['stop']>(),
              cancel: vi.fn<MicrophoneCapture['cancel']>(),
            };
            resolve(lastCapture);
          };
        }),
    );
    const { unmount } = await renderReady();
    await startRecording();
    await waitFor(() => expect(microphoneStart).toHaveBeenCalledOnce());
    unmount();
    await act(async () => finish());
    expect(lastCapture.cancel).toHaveBeenCalledOnce();
  });

  it('revokes in-memory clips on unmount', async () => {
    const create = vi.spyOn(URL, 'createObjectURL');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const { unmount } = await renderReady();
    await startRecording();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Stop recording' }),
    );
    await screen.findByText('Hello class.');
    const url = create.mock.results[0]?.value;
    expect(url).toBeTruthy();
    unmount();
    expect(revoke).toHaveBeenCalledWith(url);
  });
});

describe('local transcription', () => {
  async function recordAndStop(
    onModelSwitchAvailabilityChange?: (available: boolean) => void,
  ) {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    const result = render(
      <RecordingWorkspace
        api={api}
        preview
        onModelSwitchAvailabilityChange={onModelSwitchAvailabilityChange}
      />,
    );
    await screen.findByText('Recording consent accepted');
    await startRecording();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Stop recording' }),
    );
    return result;
  }

  it('shows model download progress without announcing every update', async () => {
    const transcription = deferTranscription();
    await recordAndStop();
    await screen.findByText('Transcribing on this device…');
    act(() => {
      for (const listener of whisper.listeners)
        listener({ loaded: 42, total: 100 });
    });
    expect(
      screen.getByText('Loading speech model (model files download once)…'),
    ).toBeTruthy();
    const bar = screen.getByRole('progressbar', {
      name: 'Speech model loading',
    });
    expect(bar.getAttribute('aria-valuenow')).toBe('42');
    expect(bar.closest('[aria-live]')).toBeNull();
    act(() => {
      for (const listener of whisper.listeners)
        listener({ loaded: 100, total: 100 });
    });
    expect(screen.getByText('Transcribing on this device…')).toBeTruthy();
    await act(async () =>
      transcription.resolve(whisperResult('Done.', 'wasm')),
    );
    await screen.findByText('Done.');
    expect(screen.getByText('Transcribed on this device · CPU')).toBeTruthy();
    expect(whisper.listeners.size).toBe(0);
  });

  it('keeps the clip after a failure and retries from it', async () => {
    whisper.transcribe.mockRejectedValueOnce(
      new TranscriptionError('download-failed'),
    );
    await recordAndStop();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'speech model could not be downloaded',
    );
    expect(
      screen.getByRole('button', { name: /Untitled lecture.*Needs attention/ }),
    ).toBeTruthy();
    expect(
      screen.getByLabelText('Play recording of Untitled lecture'),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Retry transcription' }),
    );
    await screen.findByText('Hello class.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(whisper.transcribe).toHaveBeenCalledTimes(2);
    expect(decodeForWhisper).toHaveBeenCalledTimes(2);
  });

  it('reports unreadable audio as a failed transcription', async () => {
    vi.mocked(decodeForWhisper).mockRejectedValueOnce(
      new TranscriptionError('invalid-audio'),
    );
    await recordAndStop();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'could not be read as audio',
    );
    expect(whisper.transcribe).not.toHaveBeenCalled();
  });

  it('says when no speech was recognized', async () => {
    whisper.transcribe.mockResolvedValueOnce(whisperResult(''));
    await recordAndStop();
    await screen.findByText('No speech detected');
    expect(
      screen.getByRole('button', { name: /Untitled lecture.*Ready/ }),
    ).toBeTruthy();
  });

  it('ignores a transcription that finishes after unmount', async () => {
    const transcription = deferTranscription();
    const availability = vi.fn();
    const { unmount } = await recordAndStop(availability);
    await screen.findByText('Transcribing on this device…');
    const error = vi.spyOn(console, 'error');
    unmount();
    await act(async () => transcription.resolve(whisperResult('Late.')));
    expect(error).not.toHaveBeenCalled();
    expect(whisper.listeners.size).toBe(0);
    expect(availability).toHaveBeenLastCalledWith(true);
  });

  it('skips the model for a recording with no speech', async () => {
    vi.mocked(decodeForWhisper).mockResolvedValueOnce(
      Float32Array.from({ length: 32_000 }, (_, i) => 0.02 * Math.sin(i * 1.7)),
    );
    await recordAndStop();
    await screen.findByText('No speech detected');
    expect(whisper.transcribe).not.toHaveBeenCalledWith(decodedSamples);
    expect(
      whisper.transcribe.mock.calls.some(
        ([, options]) => !options?.replaceable,
      ),
    ).toBe(false);
  });

  it('drops full-pass text invented over the quiet parts', async () => {
    // Speech for the first 2 s, then 3 s of near-silence.
    vi.mocked(decodeForWhisper).mockResolvedValueOnce(
      Float32Array.from({ length: 80_000 }, (_, i) =>
        i < 32_000 ? wordAt(i) : 0,
      ),
    );
    whisper.transcribe.mockResolvedValueOnce({
      ...whisperResult(''),
      segments: [
        { seq: 0, startMs: 0, endMs: 2000, text: ' Hello class.' },
        { seq: 1, startMs: 2500, endMs: 5000, text: ' Thank you.' },
      ],
    });
    await recordAndStop();
    await screen.findByText('Hello class.');
    expect(screen.queryByText(/Thank you/)).toBeNull();
  });
});

describe('live captions', () => {
  let clock = 0;
  beforeEach(() => {
    clock = 0;
  });
  const speech = () =>
    Float32Array.from({ length: 1600 }, () => wordAt(clock++));
  const speak = (ms: number) =>
    act(() => {
      for (let t = 0; t < ms; t += 100) {
        const startMs = clock / 16;
        lastCapture.options.onPcm?.(speech(), {
          seq: startMs / 100,
          startMs,
          endMs: clock / 16,
        });
      }
    });

  async function renderReady() {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    render(<RecordingWorkspace api={api} preview />);
    await screen.findByText('Recording consent accepted');
    return api;
  }
  const start = async () => {
    await startRecording();
    await screen.findByText('Recording — microphone in use');
  };

  it('is on by default, warms the model and taps PCM', async () => {
    await renderReady();
    const toggle = screen.getByRole('switch', { name: 'Live captions' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await start();
    expect(whisper.load).toHaveBeenCalledOnce();
    expect(lastCapture.options.onPcm).toBeTypeOf('function');
    expect(toggle.hasAttribute('data-disabled')).toBe(true);
    await screen.findByText('Live · listening');
  });

  it('can be turned off, which skips the tap and the warm-up', async () => {
    const api = await renderReady();
    const save = vi.spyOn(api, 'setPreferences');
    fireEvent.click(screen.getByRole('switch', { name: 'Live captions' }));
    expect(save).toHaveBeenCalledWith({ liveTranscript: false });
    await start();
    expect(lastCapture.options.onPcm).toBeUndefined();
    expect(whisper.load).not.toHaveBeenCalled();
    expect(
      screen.getByText('Your transcript will appear after you stop.'),
    ).toBeTruthy();
  });

  it('shows captions while recording, then replaces them with the full pass', async () => {
    await renderReady();
    await start();
    whisper.transcribe.mockResolvedValueOnce(whisperResult('Good morning'));
    await speak(400);
    await screen.findByText('Good morning');
    expect(whisper.transcribe).toHaveBeenCalledWith(expect.any(Float32Array), {
      replaceable: true,
      signal: expect.any(AbortSignal),
    });
    expect(screen.getByText(/^Live · ~\d+\.\d s behind$/)).toBeTruthy();

    whisper.transcribe.mockResolvedValue(whisperResult('Good morning, class.'));
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    await screen.findByText('Good morning, class.');
    expect(screen.getByText('Transcribed on this device · GPU')).toBeTruthy();
    expect(screen.queryByText(/^Live ·/)).toBeNull();
  });

  it('keeps the live captions when the full pass fails', async () => {
    await renderReady();
    await start();
    // Live passes and the commit at Stop succeed; the full pass fails.
    whisper.transcribe.mockImplementation(async (_samples, options) => {
      if (options?.replaceable) return whisperResult('Live words');
      return whisperResult('Live words.');
    });
    await speak(400);
    await screen.findByText('Live words');
    whisper.transcribe.mockImplementation(async (samples: Float32Array) =>
      isFullPass(samples)
        ? Promise.reject(new TranscriptionError('inference-failed'))
        : whisperResult('Live words.'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Showing the live captions instead',
    );
    expect(await screen.findByText('Live words.')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Untitled lecture.*Ready/ }),
    ).toBeTruthy();
  });

  it('clears captions on cancel', async () => {
    await renderReady();
    await start();
    await speak(400);
    await screen.findByText('Hello class.');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel recording' }));
    await screen.findByText('Idle — ready for a new lecture');
    expect(screen.queryByText('Hello class.')).toBeNull();
    expect(screen.queryByText(/^Live ·/)).toBeNull();
  });

  it('keeps recording when the model cannot load', async () => {
    whisper.load.mockRejectedValueOnce(
      new TranscriptionError('download-failed'),
    );
    await renderReady();
    await start();
    await screen.findByText('Live captions unavailable');
    expect(screen.getByRole('button', { name: 'Stop recording' })).toBeTruthy();
  });

  it('shows first-run download progress in the caption label', async () => {
    whisper.load.mockReturnValueOnce(new Promise(() => {}));
    await renderReady();
    await start();
    await screen.findByText('Live · loading speech model');
    act(() => {
      for (const listener of whisper.listeners)
        listener({ loaded: 30, total: 100 });
    });
    expect(screen.getByText('Live · loading speech model 30%')).toBeTruthy();
  });
});

describe('system sleep interruption', () => {
  async function ready() {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true, liveTranscript: false });
    let power!: (state: PowerState) => void;
    vi.spyOn(api, 'onPowerStateChange').mockImplementation((listener) => {
      power = listener;
      return () => {};
    });
    const view = render(<RecordingWorkspace api={api} preview={false} />);
    await screen.findByText('Recording consent accepted');
    await waitFor(() => expect(power).toBeTypeOf('function'));
    return { api, view, power: (state: PowerState) => act(() => power(state)) };
  }

  it.each(['suspend', 'resume'] as const)(
    'saves once after %s and never restarts capture on wake',
    async (event) => {
      const { api, power } = await ready();
      const finalize = vi.spyOn(api, 'finalizeAudio');
      await startRecording();
      await screen.findByText('Recording — microphone in use');
      act(() => lastCapture.options.onDuration?.(1000));
      power(event);
      power('resume');
      power('suspend');
      await screen.findByText('Hello class.');
      expect(lastCapture.stop).toHaveBeenCalledOnce();
      expect(finalize).toHaveBeenCalledOnce();
      expect(unwrap(await api.listRecordings())[0].durationMs).toBe(1000);
      expect(
        screen.getByText(/Capture will not restart automatically/),
      ).toBeTruthy();
      expect(
        screen.getByLabelText('Play recording of Untitled lecture'),
      ).toBeTruthy();
      expect(screen.getByLabelText('Lecture duration 00:01')).toBeTruthy();
      expect(microphoneStart).toHaveBeenCalledOnce();
      const newLecture = screen.getByRole('button', { name: 'New lecture' });
      await waitFor(() => expect(document.activeElement).toBe(newLecture));
      fireEvent.click(newLecture);
      await startRecording();
      await waitFor(() => expect(microphoneStart).toHaveBeenCalledTimes(2));
    },
  );

  it('does not react to screen locking or visibility changes while audio continues', async () => {
    await ready();
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    act(() => {
      window.dispatchEvent(new Event('blur'));
      document.dispatchEvent(new Event('visibilitychange'));
      lastCapture.options.onDuration?.(2000);
    });
    expect(lastCapture.stop).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Lecture duration 00:02')).toBeTruthy();
  });

  it('invalidates a pending OS permission request and requires a fresh Start', async () => {
    const { api, power } = await ready();
    let grant!: () => void;
    vi.spyOn(api, 'requestMicrophoneAccess').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          grant = () => resolve(ok(true));
        }),
    );
    await startRecording();
    await waitFor(() => expect(grant).toBeTypeOf('function'));
    power('suspend');
    power('resume');
    await act(async () => grant());
    expect(microphoneStart).not.toHaveBeenCalled();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Sleep interrupted',
    );
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    expect(microphoneStart).toHaveBeenCalledOnce();
  });

  it('aborts pending microphone setup and discards a late capture', async () => {
    const { api, power } = await ready();
    const normalStart = microphoneStart.getMockImplementation()!;
    let finish!: () => Promise<void>;
    microphoneStart.mockImplementationOnce(
      (options) =>
        new Promise((resolve) => {
          finish = async () => resolve(await normalStart(options));
        }),
    );
    await startRecording();
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    const signal = microphoneStart.mock.calls[0][0]!.signal!;
    power('suspend');
    expect(signal.aborted).toBe(true);
    await act(async () => finish());
    expect(lastCapture.cancel).toHaveBeenCalledOnce();
    expect(unwrap(await api.listRecordings())).toEqual([]);
    expect(microphoneStart).toHaveBeenCalledOnce();
    expect(screen.getByText('Idle — ready for a new lecture')).toBeTruthy();
  });

  it('does not duplicate Stop or save when sleep arrives during encoder finalization', async () => {
    const { api, power } = await ready();
    const finalize = vi.spyOn(api, 'finalizeAudio');
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    const stop = lastCapture.stop.getMockImplementation()!;
    let finish!: () => Promise<void>;
    lastCapture.stop.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = async () => resolve(await stop());
        }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    power('suspend');
    power('resume');
    expect(lastCapture.stop).toHaveBeenCalledOnce();
    await act(async () => finish());
    await screen.findByText('Hello class.');
    expect(finalize).toHaveBeenCalledOnce();
  });

  it('keeps the microphone stopped and reports failure if saving fails', async () => {
    const { api, power } = await ready();
    vi.spyOn(api, 'finalizeAudio').mockResolvedValue(
      fail('STORAGE_FAILED', 'Synthetic disk failure'),
    );
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    power('suspend');
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Synthetic disk failure',
    );
    power('resume');
    expect(lastCapture.stop).toHaveBeenCalledOnce();
    expect(microphoneStart).toHaveBeenCalledOnce();
    expect(unwrap(await api.listRecordings())).toEqual([]);
  });
});

describe('saving recordings', () => {
  async function renderReady() {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true });
    render(<RecordingWorkspace api={api} preview={false} />);
    await screen.findByText('Recording consent accepted');
    return api;
  }
  const record = async () => {
    await startRecording();
    await screen.findByText('Recording — microphone in use');
  };

  it.each(['unmount', 'storage failure'] as const)(
    'does not finalize when %s cancels a pending Stop',
    async (reason) => {
      const api = await renderReady();
      const finalize = vi.spyOn(api, 'finalizeAudio');
      const cancel = vi.spyOn(api, 'cancelAudio');
      await record();
      act(() => {
        for (let seq = 0; seq < 4; seq++)
          lastCapture.options.onPcm?.(
            decodedSamples.slice(seq * 1600, (seq + 1) * 1600),
            {
              seq,
              startMs: seq * 100,
              endMs: (seq + 1) * 100,
            },
          );
      });
      await waitFor(() => expect(whisper.transcribe).toHaveBeenCalled());
      const liveSignals = whisper.transcribe.mock.calls.map(
        ([, options]) => options?.signal as AbortSignal,
      );
      const originalStop = lastCapture.stop.getMockImplementation()!;
      let resume!: () => void;
      lastCapture.stop.mockImplementation(
        () =>
          new Promise((resolve) => {
            resume = () => {
              void originalStop().then(resolve);
            };
          }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
      if (reason === 'unmount') cleanup();
      else {
        vi.spyOn(api, 'appendAudio').mockResolvedValue(
          fail('STORAGE_FAILED', 'Synthetic storage failure'),
        );
        act(() => lastCapture.options.onChunk?.(new Blob(['synthetic'])));
      }
      await waitFor(() => expect(lastCapture.cancel).toHaveBeenCalled());
      expect(liveSignals.every((signal) => signal?.aborted)).toBe(true);
      await act(async () => {
        resume();
      });
      await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
      expect(finalize).not.toHaveBeenCalled();
      expect(unwrap(await api.listRecordings())).toEqual([]);
    },
  );

  it('stops recording when storage rejects a chunk', async () => {
    const api = await renderReady();
    vi.spyOn(api, 'appendAudio').mockResolvedValue(
      fail('STORAGE_FAILED', 'Disk full'),
    );
    const cancel = vi.spyOn(api, 'cancelAudio');
    await record();
    act(() => lastCapture.options.onChunk?.(new Blob(['audio'])));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The recording could not be saved. Disk full',
    );
    await screen.findByText('Idle — ready for a new lecture');
    expect(lastCapture.cancel).toHaveBeenCalled();
    await waitFor(() => expect(cancel).toHaveBeenCalled());
    expect(unwrap(await api.listRecordings())).toEqual([]);
  });

  it.each([
    ['too short', { durationMs: 500 }, 'That recording was too short to keep'],
    ['silent', { speechMs: 0 }, 'No speech was heard'],
  ])('discards a %s recording and says why', async (_, clip, message) => {
    const api = await renderReady();
    const cancel = vi.spyOn(api, 'cancelAudio');
    const finalize = vi.spyOn(api, 'finalizeAudio');
    await record();
    const stop = lastCapture.stop.getMockImplementation()!;
    lastCapture.stop.mockImplementation(async () => ({
      ...(await stop()),
      ...clip,
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    expect((await screen.findByRole('alert')).textContent).toContain(message);
    await screen.findByText('Idle — ready for a new lecture');
    expect(lastCapture.stop).toHaveBeenCalledOnce();
    await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(finalize).not.toHaveBeenCalled();
    expect(whisper.transcribe).not.toHaveBeenCalled();
    expect(screen.getByText(/No lectures yet/)).toBeTruthy();
    expect(unwrap(await api.listRecordings())).toEqual([]);
  });

  it('saves once when Stop is pressed twice and the device is lost meanwhile', async () => {
    const api = await renderReady();
    const finalize = vi.spyOn(api, 'finalizeAudio');
    await record();
    const stopButton = screen.getByRole('button', { name: 'Stop recording' });
    fireEvent.click(stopButton);
    fireEvent.click(stopButton);
    act(() => lastCapture.options.onDeviceLost?.());
    await screen.findByText('Hello class.');
    expect(lastCapture.stop).toHaveBeenCalledOnce();
    expect(finalize).toHaveBeenCalledOnce();
    expect(unwrap(await api.listRecordings())).toHaveLength(1);
  });

  it('reports a failed finalize without adding a history row', async () => {
    const api = await renderReady();
    vi.spyOn(api, 'finalizeAudio').mockResolvedValue(
      fail('STORAGE_FAILED', 'Database locked'),
    );
    await record();
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Database locked',
    );
    await screen.findByText('Idle — ready for a new lecture');
    expect(screen.getByText(/No lectures yet/)).toBeTruthy();
    expect(whisper.transcribe).not.toHaveBeenCalled();
  });

  it('saves a failed transcription and retries it from storage', async () => {
    const api = await renderReady();
    const read = vi.spyOn(api, 'readAudio');
    whisper.transcribe.mockRejectedValueOnce(
      new TranscriptionError('inference-failed'),
    );
    await record();
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    await screen.findByRole('button', { name: 'Retry transcription' });
    const [stored] = unwrap(await api.listRecordings());
    expect(unwrap(await api.getRecording(stored.id))).toMatchObject({
      status: 'failed',
      error: {
        code: 'INTERNAL',
        message: 'Transcription failed. Please retry.',
      },
    });
    expect(read).toHaveBeenCalledOnce();

    fireEvent.click(
      screen.getByRole('button', { name: 'Retry transcription' }),
    );
    await screen.findByText('Hello class.');
    expect(unwrap(await api.getRecording(stored.id))).toMatchObject({
      status: 'ready',
      transcript: 'Hello class.',
      error: null,
    });
    // The clip read for the first attempt is reused.
    expect(read).toHaveBeenCalledOnce();
  });

  it('finalizes once when the device is lost as Stop is pressed', async () => {
    const api = await renderReady();
    await api.setPreferences({ liveTranscript: false });
    const finalize = vi.spyOn(api, 'finalizeAudio');
    await record();
    // Both completion paths fire in the same tick.
    act(() => {
      lastCapture.options.onDeviceLost?.();
      fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    });
    await screen.findByText('Hello class.');
    expect(finalize).toHaveBeenCalledOnce();
    expect(whisper.transcribe).toHaveBeenCalledOnce();
    expect(unwrap(await api.listRecordings())).toHaveLength(1);
  });

  it('keeps earlier text and tasks when a retry recognizes nothing', async () => {
    const api = await renderReady();
    whisper.transcribe.mockRejectedValueOnce(
      new TranscriptionError('inference-failed'),
    );
    await record();
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    await screen.findByRole('button', { name: 'Retry transcription' });
    // Text and a manual task saved earlier, e.g. by a previous pass or #12.
    const [stored] = unwrap(await api.listRecordings());
    unwrap(
      await api.updateRecording({
        id: stored.id,
        baseRevision: stored.revision,
        transcript: 'Earlier text.',
        tasks: [
          {
            id: 'task-manual-0001',
            title: 'Email the TA',
            deadline: null,
            completed: false,
            origin: 'manual',
          },
        ],
      }),
    );
    whisper.transcribe.mockResolvedValueOnce(whisperResult(''));
    fireEvent.click(
      screen.getByRole('button', { name: 'Retry transcription' }),
    );
    await screen.findByText('Earlier text.');
    expect(screen.getByRole('alert').textContent).toContain(
      'The earlier transcript was kept.',
    );
    expect(unwrap(await api.getRecording(stored.id))).toMatchObject({
      status: 'ready',
      transcript: 'Earlier text.',
      tasks: [{ id: 'task-manual-0001', origin: 'manual' }],
    });
  });

  it('reloads and saves again after a revision conflict', async () => {
    const api = await renderReady();
    const realUpdate = api.updateRecording.bind(api);
    const update = vi
      .spyOn(api, 'updateRecording')
      .mockResolvedValueOnce(fail('CONFLICT', 'Recording changed'))
      .mockImplementation(realUpdate);
    await record();
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    await screen.findByText('Hello class.');
    expect(update).toHaveBeenCalledTimes(2);
    const [stored] = unwrap(await api.listRecordings());
    expect(unwrap(await api.getRecording(stored.id)).transcript).toBe(
      'Hello class.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('task suggestions', () => {
  const speechClocks = new WeakMap<MicrophoneCapture, number>();
  // Word-like audio followed by a pause, so the captioner commits a segment.
  const speakAndPause = () =>
    act(() => {
      let clock = speechClocks.get(lastCapture) ?? 0;
      const block = (speech: boolean) =>
        Float32Array.from({ length: 1600 }, () => {
          const sample = speech ? wordAt(clock) : 0;
          clock++;
          return sample;
        });
      const emit = (speech: boolean) => {
        const startMs = clock / 16;
        const samples = block(speech);
        lastCapture.options.onPcm?.(samples, {
          seq: startMs / 100,
          startMs,
          endMs: clock / 16,
        });
      };
      // Long enough for live captions to commit at the pause (8 s).
      for (let t = 0; t < 8200; t += 100) emit(true);
      for (let t = 0; t < 800; t += 100) emit(false);
      speechClocks.set(lastCapture, clock);
    });

  async function recording(preferences = { liveTranscript: true }) {
    const api = createMockApi();
    await api.setPreferences({ consentAccepted: true, ...preferences });
    render(<RecordingWorkspace api={api} preview={false} />);
    await screen.findByText('Recording consent accepted');
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    return api;
  }
  const stopRecording = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));

  it('suggests a task while recording and saves it only when added', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('Homework 4 is due Friday at noon.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Homework 4' }));
    const api = await recording();
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();

    await screen.findByText('Suggested from the lecture');
    const add = await screen.findByRole('button', { name: 'Add Homework 4' });
    expect(screen.getByText(/Due .* at 12:00/)).toBeTruthy();

    stopRecording();
    await screen.findByText('Homework 4 is due Friday at noon.');
    const [stored] = unwrap(await api.listRecordings());
    await waitFor(() => expect(screen.queryByText(/Finding tasks/)).toBeNull());
    expect(unwrap(await api.getRecording(stored.id)).tasks).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Add Homework 4' }));
    await waitFor(async () =>
      expect(unwrap(await api.getRecording(stored.id)).tasks[0]).toMatchObject({
        title: 'Homework 4',
        origin: 'extracted',
        completed: false,
        deadline: { time: '12:00' },
      }),
    );
    expect(add.isConnected).toBe(false);
  });

  it('saves a task added during recording with the transcript', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Quiz' }));
    const api = await recording();
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    fireEvent.click(await screen.findByRole('button', { name: 'Add Quiz' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Add Quiz' })).toBeNull(),
    );
    // It stays visible, marked as waiting, rather than seeming to vanish.
    expect(
      screen.getByText('Added, saved when the recording finishes'),
    ).toBeTruthy();
    expect(screen.getByText('Quiz')).toBeTruthy();
    stopRecording();
    await screen.findByText('The quiz is on Friday.');
    const [stored] = unwrap(await api.listRecordings());
    expect(
      unwrap(await api.getRecording(stored.id)).tasks.map((t) => t.title),
    ).toEqual(['Quiz']);
    expect(
      screen.queryByText('Added, saved when the recording finishes'),
    ).toBeNull();
    expect(screen.getByText('1 tasks')).toBeTruthy();
    // The pass after Stop doesn't suggest it again.
    await waitFor(() => expect(screen.queryByText(/Finding tasks/)).toBeNull());
    expect(screen.queryByRole('button', { name: 'Add Quiz' })).toBeNull();
  });

  it('does not bring back a dismissed suggestion after Stop', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Quiz' }));
    await recording();
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Dismiss Quiz' }),
    );
    stopRecording();
    await screen.findByText('The quiz is on Friday.');
    await waitFor(() => expect(screen.queryByText(/Finding tasks/)).toBeNull());
    expect(screen.queryByRole('button', { name: 'Add Quiz' })).toBeNull();
  });

  it('waits until after Stop on a device that cannot run the model live', async () => {
    taskModel.prepare.mockResolvedValue(false);
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Essay' }));
    await recording();
    await screen.findByText(/after you stop on this device/);
    await speakAndPause();
    expect(taskModel.generate).not.toHaveBeenCalled();
    expect(taskModel.load).not.toHaveBeenCalled();
    stopRecording();
    expect(
      await screen.findByRole('button', { name: 'Add Essay' }),
    ).toBeTruthy();
    expect(taskModel.load).toHaveBeenCalledOnce();
  });

  it('waits until after Stop when the GPU session falls back to WASM', async () => {
    taskModel.load.mockResolvedValue('wasm');
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Essay' }));
    await recording();
    await screen.findByText(/after you stop on this device/);
    // The WASM model isn't kept around doing nothing while recording.
    expect(taskModel.release).toHaveBeenCalledOnce();
    await speakAndPause();
    expect(taskModel.generate).not.toHaveBeenCalled();
    stopRecording();
    expect(
      await screen.findByRole('button', { name: 'Add Essay' }),
    ).toBeTruthy();
  });

  it('frees the task model once the pass after Stop finishes', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Essay' }));
    await recording();
    await screen.findByText(/Listening for assignments/);
    expect(taskModel.release).not.toHaveBeenCalled();
    stopRecording();
    await screen.findByRole('button', { name: 'Add Essay' });
    // Once at Stop, and again when the pass is done with it.
    await waitFor(() => expect(taskModel.release).toHaveBeenCalledTimes(2));
  });

  it('frees Whisper before the task model starts for the pass', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday.'),
    );
    taskModel.prepare.mockResolvedValue(false);
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Essay' }));
    await recording();
    await screen.findByText(/after you stop on this device/);
    expect(whisper.dispose).not.toHaveBeenCalled();
    stopRecording();
    await screen.findByRole('button', { name: 'Add Essay' });
    expect(whisper.dispose).toHaveBeenCalledOnce();
    expect(whisper.dispose.mock.invocationCallOrder[0]).toBeLessThan(
      taskModel.load.mock.invocationCallOrder[0],
    );
  });

  it('keeps the task model for a reopened workspace while the old one finishes its pass', async () => {
    let finishPass!: (reply: string) => void;
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday.'),
    );
    taskModel.generate.mockReturnValue(
      new Promise((resolve) => {
        finishPass = resolve;
      }),
    );
    const api = await recording();
    await screen.findByText(/Listening for assignments/);
    stopRecording();
    await screen.findByText(/Finding tasks/);
    cleanup();

    render(<RecordingWorkspace api={api} preview={false} />);
    await screen.findByText('Recording consent accepted');
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    await screen.findByText(/Listening for assignments/);
    const releasedBefore = taskModel.release.mock.calls.length;
    finishPass(taskReply({ title: 'Essay' }));
    await act(async () => {});
    expect(taskModel.release).toHaveBeenCalledTimes(releasedBefore);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel recording' }));
    await waitFor(() =>
      expect(taskModel.release).toHaveBeenCalledTimes(releasedBefore + 1),
    );
  });

  it('keeps the task model when a new recording starts during the pass', async () => {
    let finishPass!: (reply: string) => void;
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday.'),
    );
    taskModel.generate.mockReturnValue(
      new Promise((resolve) => {
        finishPass = resolve;
      }),
    );
    await recording();
    await screen.findByText(/Listening for assignments/);
    stopRecording();
    await screen.findByText(/Finding tasks/);
    expect(whisper.dispose).toHaveBeenCalledOnce();
    fireEvent.click(await screen.findByRole('button', { name: 'New lecture' }));
    await screen.findByRole('button', { name: 'Start recording' });
    await startRecording();
    await screen.findByText('Recording — microphone in use');
    await screen.findByText(/Listening for assignments/);
    finishPass(taskReply({ title: 'Essay' }));
    await waitFor(() => expect(whisper.load).toHaveBeenCalledTimes(2));
    // Only the release at the first Stop: the new recording still needs it.
    expect(taskModel.release).toHaveBeenCalledOnce();
    expect(whisper.dispose).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel recording' }));
    await waitFor(() => expect(taskModel.release).toHaveBeenCalledTimes(2));
  });

  it('frees the task model while Whisper makes the full transcript', async () => {
    let finishTranscribing!: (result: unknown) => void;
    whisper.transcribe.mockReturnValue(
      new Promise((resolve) => {
        finishTranscribing = resolve;
      }),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Essay' }));
    await recording();
    await screen.findByText(/Listening for assignments/);
    stopRecording();
    await waitFor(() => expect(whisper.transcribe).toHaveBeenCalled());
    expect(taskModel.release).toHaveBeenCalledOnce();
    finishTranscribing(whisperResult('The essay is due Monday.'));
    await screen.findByRole('button', { name: 'Add Essay' });
    await waitFor(() => expect(taskModel.release).toHaveBeenCalledTimes(2));
  });

  it('frees the task model when a recording is cancelled', async () => {
    await recording();
    await screen.findByText(/Listening for assignments/);
    fireEvent.click(screen.getByRole('button', { name: /Cancel recording/ }));
    await waitFor(() => expect(taskModel.release).toHaveBeenCalledOnce());
  });

  it('finds tasks after Stop with live captions off', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Essay' }));
    await recording({ liveTranscript: false });
    expect(taskModel.prepare).not.toHaveBeenCalled();
    expect(taskModel.load).not.toHaveBeenCalled();
    stopRecording();
    expect(
      await screen.findByRole('button', { name: 'Add Essay' }),
    ).toBeTruthy();
  });

  it('lists at most 25 suggestions and says how many it left out', async () => {
    const numbers = Array.from({ length: 30 }, (_, i) => i + 1);
    whisper.transcribe.mockResolvedValue(
      whisperResult(
        numbers.map((n) => `Homework ${n} is due Friday.`).join(' '),
      ),
    );
    taskModel.generate.mockResolvedValue(
      taskReply(...numbers.map((n) => ({ title: `Homework ${n}` }))),
    );
    await recording({ liveTranscript: false });
    stopRecording();
    await screen.findByText(/5 more were found but not listed/);
    expect(
      screen.getAllByRole('button', { name: /^Add Homework/ }),
    ).toHaveLength(25);
  });

  it('fills a dismissed suggestion slot from those left out', async () => {
    const numbers = Array.from({ length: 26 }, (_, i) => i + 1);
    whisper.transcribe.mockResolvedValue(
      whisperResult(numbers.map((n) => `Homework ${n}.`).join(' ')),
    );
    taskModel.generate.mockResolvedValue(
      taskReply(...numbers.map((n) => ({ title: `Homework ${n}` }))),
    );
    await recording({ liveTranscript: false });
    stopRecording();
    await screen.findByText(/1 more was found but not listed/);
    expect(
      screen.queryByRole('button', { name: 'Add Homework 26' }),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Homework 1' }));
    await screen.findByRole('button', { name: 'Add Homework 26' });
    expect(screen.queryByText(/not listed/)).toBeNull();
  });

  it('keeps suggestions and dismissals after a restart (#8)', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday. Read chapter 2.'),
    );
    taskModel.generate.mockResolvedValue(
      taskReply({ title: 'Essay' }, { title: 'Read chapter 2' }),
    );
    const api = await recording({ liveTranscript: false });
    stopRecording();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Dismiss Essay' }),
    );
    await waitFor(async () => {
      const [stored] = unwrap(await api.listRecordings());
      expect(
        unwrap(await api.getRecording(stored.id)).suggestions.answered,
      ).toEqual(['Essay']);
    });

    // A new window on the same storage, as after quitting and reopening.
    cleanup();
    render(<RecordingWorkspace api={api} preview={false} />);
    fireEvent.click(
      await screen.findByRole('button', { name: /Untitled lecture/ }),
    );
    expect(
      await screen.findByRole('button', { name: 'Add Read chapter 2' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add Essay' })).toBeNull();
  });

  it('keeps recording and transcribing when the task model cannot load', async () => {
    taskModel.prepare.mockRejectedValue(new Error('offline'));
    taskModel.load.mockRejectedValue(new Error('offline'));
    whisper.transcribe.mockResolvedValue(whisperResult('Hello class.'));
    await recording();
    await screen.findByText(/Task suggestions are unavailable/);
    stopRecording();
    await screen.findByText('Hello class.');
    await screen.findByText(/Task suggestions are unavailable/);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps live suggestions when the pass after Stop fails', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday.'),
    );
    taskModel.generate.mockResolvedValueOnce(taskReply({ title: 'Quiz' }));
    await recording();
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    await screen.findByRole('button', { name: 'Add Quiz' });
    taskModel.generate.mockRejectedValue(new Error('GPU lost'));
    stopRecording();
    await screen.findByText('The quiz is on Friday.');
    await waitFor(() => expect(screen.queryByText(/Finding tasks/)).toBeNull());
    expect(screen.getByRole('button', { name: 'Add Quiz' })).toBeTruthy();
  });

  it('discards suggestions on cancel', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Quiz' }));
    await recording();
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    await screen.findByRole('button', { name: 'Add Quiz' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel recording' }));
    await screen.findByText('Idle — ready for a new lecture');
    expect(screen.queryByText('Suggested from the lecture')).toBeNull();
  });

  it('saves a task added while the transcript is being processed', async () => {
    let finishFullPass!: (result: TranscriptionResult) => void;
    whisper.transcribe.mockImplementation((samples) =>
      isFullPass(samples)
        ? new Promise((resolve) => (finishFullPass = resolve))
        : Promise.resolve(whisperResult('The quiz is on Friday.')),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Quiz' }));
    const api = await recording();
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    await screen.findByRole('button', { name: 'Add Quiz' });
    stopRecording();
    await screen.findByText('Transcribing on this device…');
    fireEvent.click(screen.getByRole('button', { name: 'Add Quiz' }));
    await screen.findByText('Added, saved when the recording finishes');
    const [stored] = unwrap(await api.listRecordings());
    expect(unwrap(await api.getRecording(stored.id)).tasks).toEqual([]);

    await act(async () =>
      finishFullPass(whisperResult('The quiz is on Friday.')),
    );
    await waitFor(async () =>
      expect(
        unwrap(await api.getRecording(stored.id)).tasks.map((t) => t.title),
      ).toEqual(['Quiz']),
    );
    await waitFor(() =>
      expect(
        screen.queryByText('Added, saved when the recording finishes'),
      ).toBeNull(),
    );
  });

  it('also saves a task added while the transcript save is running', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Quiz' }));
    const api = await recording();
    const realUpdate = api.updateRecording.bind(api);
    let releaseSave = () => {};
    const held = new Promise<void>((resolve) => (releaseSave = resolve));
    vi.spyOn(api, 'updateRecording').mockImplementationOnce(async (input) => {
      await held;
      return realUpdate(input);
    });
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    await screen.findByRole('button', { name: 'Add Quiz' });
    stopRecording();
    await waitFor(() => expect(api.updateRecording).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Add Quiz' }));
    await screen.findByText('Added, saved when the recording finishes');

    await act(async () => releaseSave());
    const [stored] = unwrap(await api.listRecordings());
    await waitFor(async () =>
      expect(
        unwrap(await api.getRecording(stored.id)).tasks.map((t) => t.title),
      ).toEqual(['Quiz']),
    );
    await waitFor(() =>
      expect(
        screen.queryByText('Added, saved when the recording finishes'),
      ).toBeNull(),
    );
  });

  it('saves a task added during the follow-up save too', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday and the essay is due Monday.'),
    );
    taskModel.generate.mockResolvedValue(
      taskReply({ title: 'Quiz' }, { title: 'Essay' }),
    );
    const api = await recording();
    const realUpdate = api.updateRecording.bind(api);
    const releases: (() => void)[] = [];
    // Hold the transcript save and the first follow-up save.
    const holdOnce = () =>
      vi.spyOn(api, 'updateRecording').mockImplementationOnce(async (input) => {
        await new Promise<void>((resolve) => releases.push(resolve));
        return realUpdate(input);
      });
    holdOnce();
    holdOnce();
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    await screen.findByRole('button', { name: 'Add Essay' });
    stopRecording();
    await waitFor(() => expect(releases).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Add Quiz' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Add Quiz' })).toBeNull(),
    );
    await act(async () => releases[0]());
    await waitFor(() => expect(releases).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Add Essay' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Add Essay' })).toBeNull(),
    );
    await act(async () => releases[1]());

    const [stored] = unwrap(await api.listRecordings());
    await waitFor(async () =>
      expect(
        unwrap(await api.getRecording(stored.id))
          .tasks.map((t) => t.title)
          .sort(),
      ).toEqual(['Essay', 'Quiz']),
    );
  });

  // Reopens the recording in a new window on the same storage, as after
  // quitting, and returns how many tasks it shows.
  async function reopenedTasks(api: CatchApi) {
    cleanup();
    render(<RecordingWorkspace api={api} preview={false} />);
    fireEvent.click(
      await screen.findByRole('button', { name: /Untitled lecture/ }),
    );
    await screen.findByText('The quiz is on Friday. The essay is due Monday.');
    return screen.queryAllByRole('checkbox').length;
  }
  const storedRecording = async (api: CatchApi) => {
    const [stored] = unwrap(await api.listRecordings());
    return unwrap(await api.getRecording(stored.id));
  };

  it('saves a task added while recording when a failed finish is recovered', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday. The essay is due Monday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Quiz' }));
    const api = await recording();
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    fireEvent.click(await screen.findByRole('button', { name: 'Add Quiz' }));
    await screen.findByText('Added, saved when the recording finishes');
    vi.spyOn(api, 'updateRecording').mockResolvedValueOnce(
      fail('STORAGE_FAILED', 'Disk full'),
    );
    stopRecording();
    // The pass after Stop recovers the transcript, and the task with it.
    await waitFor(async () =>
      expect(await storedRecording(api)).toMatchObject({
        status: 'ready',
        tasks: [{ title: 'Quiz', origin: 'extracted' }],
        suggestions: { answered: ['Quiz'] },
      }),
    );
    expect(
      screen.queryByText('Added, saved when the recording finishes'),
    ).toBeNull();
    expect(await reopenedTasks(api)).toBe(1);
    expect(screen.getByRole('checkbox', { name: 'Quiz' })).toBeTruthy();
  });

  it('saves a task added while recording with a later dismissal', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday. The essay is due Monday.'),
    );
    taskModel.generate.mockResolvedValue(
      taskReply({ title: 'Quiz' }, { title: 'Essay' }),
    );
    const api = await recording();
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    fireEvent.click(await screen.findByRole('button', { name: 'Add Quiz' }));
    await screen.findByText('Added, saved when the recording finishes');
    // The finish, then the save of what the pass after Stop found.
    const update = vi.spyOn(api, 'updateRecording');
    update
      .mockResolvedValueOnce(fail('STORAGE_FAILED', 'Disk full'))
      .mockResolvedValueOnce(fail('STORAGE_FAILED', 'Disk full'));
    stopRecording();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(/Finding tasks/)).toBeNull());
    expect((await storedRecording(api)).tasks).toEqual([]);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Dismiss Essay' }),
    );
    await waitFor(async () =>
      expect(await storedRecording(api)).toMatchObject({
        status: 'ready',
        tasks: [{ title: 'Quiz' }],
        suggestions: { answered: ['Quiz', 'Essay'] },
      }),
    );
    expect(await reopenedTasks(api)).toBe(1);
    expect(screen.getByRole('checkbox', { name: 'Quiz' })).toBeTruthy();
  });

  it('keeps an added task pending when its save fails', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Quiz' }));
    const api = await recording();
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    fireEvent.click(await screen.findByRole('button', { name: 'Add Quiz' }));
    await screen.findByText('Added, saved when the recording finishes');
    vi.spyOn(api, 'updateRecording').mockResolvedValue(
      fail('STORAGE_FAILED', 'Disk full'),
    );
    stopRecording();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Disk full',
    );
    const [stored] = unwrap(await api.listRecordings());
    expect(unwrap(await api.getRecording(stored.id)).tasks).toEqual([]);
    // Not shown as a saved task, since it isn't one.
    expect(
      screen.getByText('Added, saved when the recording finishes'),
    ).toBeTruthy();
    expect(screen.getByText('0 tasks')).toBeTruthy();
  });

  it('saves an unsaved transcript with the suggestions found after it', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Essay' }));
    const api = await recording({ liveTranscript: false });
    vi.spyOn(api, 'updateRecording').mockResolvedValueOnce(
      fail('STORAGE_FAILED', 'Disk full'),
    );
    stopRecording();
    await screen.findByRole('button', { name: 'Add Essay' });
    const [stored] = unwrap(await api.listRecordings());
    // Saving only the suggestions would bring back the stored copy, which
    // is still processing with no transcript.
    await waitFor(async () =>
      expect(unwrap(await api.getRecording(stored.id))).toMatchObject({
        status: 'ready',
        transcript: 'The essay is due Monday.',
        suggestions: { pending: [{ title: 'Essay' }] },
      }),
    );
    expect(screen.getByText('The essay is due Monday.')).toBeTruthy();
    expect(screen.queryByText('Processing lecture…')).toBeNull();
  });

  it('saves an unsaved transcript with a task added after it', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Essay' }));
    const api = await recording({ liveTranscript: false });
    const update = vi.spyOn(api, 'updateRecording');
    // The transcript save, then the save of what the pass after it found.
    update
      .mockResolvedValueOnce(fail('STORAGE_FAILED', 'Disk full'))
      .mockResolvedValueOnce(fail('STORAGE_FAILED', 'Disk full'));
    stopRecording();
    fireEvent.click(await screen.findByRole('button', { name: 'Add Essay' }));
    const [stored] = unwrap(await api.listRecordings());
    await waitFor(async () =>
      expect(unwrap(await api.getRecording(stored.id))).toMatchObject({
        status: 'ready',
        transcript: 'The essay is due Monday.',
        tasks: [{ title: 'Essay' }],
      }),
    );
    expect(screen.getByText('The essay is due Monday.')).toBeTruthy();
    expect(screen.queryByText('Processing lecture…')).toBeNull();
  });

  it('waits until after Stop once the model has fallen back to WASM', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Quiz' }));
    await recording();
    await screen.findByText(/Listening for assignments/);
    stopRecording();
    await screen.findByRole('button', { name: 'Add Quiz' });
    // The GPU failed during that pass; the client now reports WASM.
    taskModel.load.mockResolvedValue('wasm');
    taskModel.generate.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'New lecture' }));
    await startRecording();
    await screen.findByText(/after you stop on this device/);
    await speakAndPause();
    expect(taskModel.generate).not.toHaveBeenCalled();
  });

  it('keeps tasks saved meanwhile when adding after a conflict', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday.'),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Essay' }));
    const api = await recording({ liveTranscript: false });
    stopRecording();
    await screen.findByRole('button', { name: 'Add Essay' });
    // Saved elsewhere after the workspace loaded this recording (e.g. #12).
    const [stored] = unwrap(await api.listRecordings());
    unwrap(
      await api.updateRecording({
        id: stored.id,
        baseRevision: stored.revision,
        tasks: [
          {
            id: 'task-manual-0001',
            title: 'Email the TA',
            deadline: null,
            completed: false,
            origin: 'manual',
          },
        ],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add Essay' }));
    await waitFor(async () =>
      expect(
        unwrap(await api.getRecording(stored.id)).tasks.map((t) => t.title),
      ).toEqual(['Email the TA', 'Essay']),
    );
  });

  it('keeps a suggestion found while Stop is saving the audio', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday.'),
    );
    let answer!: (reply: string) => void;
    taskModel.generate.mockImplementationOnce(
      () => new Promise<string>((resolve) => (answer = resolve)),
    );
    // The pass after Stop fails, which keeps the live suggestions as they are.
    taskModel.generate.mockRejectedValue(new Error('GPU lost'));
    const api = await recording();
    let finishFinalize = () => {};
    const realFinalize = api.finalizeAudio.bind(api);
    vi.spyOn(api, 'finalizeAudio').mockImplementationOnce(async (input) => {
      await new Promise<void>((resolve) => (finishFinalize = resolve));
      return realFinalize(input);
    });
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    await waitFor(() => expect(taskModel.generate).toHaveBeenCalled());
    stopRecording();
    await waitFor(() => expect(api.finalizeAudio).toHaveBeenCalled());
    await act(async () => answer(taskReply({ title: 'Quiz' })));
    await act(async () => finishFinalize());
    await screen.findByText('The quiz is on Friday.');
    await waitFor(() => expect(screen.queryByText(/Finding tasks/)).toBeNull());
    expect(screen.getByRole('button', { name: 'Add Quiz' })).toBeTruthy();
  });

  it('stops finding tasks when the audio cannot be saved', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The quiz is on Friday.'),
    );
    let answer!: (reply: string) => void;
    taskModel.generate.mockImplementationOnce(
      () => new Promise<string>((resolve) => (answer = resolve)),
    );
    taskModel.generate.mockResolvedValue(taskReply());
    const api = await recording();
    vi.spyOn(api, 'finalizeAudio').mockResolvedValue(
      fail('STORAGE_FAILED', 'Database locked'),
    );
    await screen.findByText(/Listening for assignments/);
    // Two windows: the first is held in the model, the second queued.
    await speakAndPause();
    await speakAndPause();
    await waitFor(() => expect(taskModel.generate).toHaveBeenCalledOnce());
    stopRecording();
    await screen.findByText(/Database locked/);
    await act(async () => answer(taskReply()));
    expect(taskModel.generate).toHaveBeenCalledOnce();
  });

  it('scans a live-caption fallback a few sentences at a time', async () => {
    const live =
      'Homework 1 is due Friday. Recursion splits a problem. ' +
      'Each call gets smaller. The essay is due Monday.';
    whisper.transcribe.mockImplementation(async (samples: Float32Array) =>
      isFullPass(samples)
        ? Promise.reject(new TranscriptionError('inference-failed'))
        : whisperResult(live),
    );
    taskModel.generate.mockResolvedValue(taskReply());
    await recording();
    await screen.findByText(/Listening for assignments/);
    await speakAndPause();
    await waitFor(() => expect(taskModel.generate).toHaveBeenCalled());
    const liveCalls = taskModel.generate.mock.calls.length;
    stopRecording();
    await screen.findByText(/Showing the live captions instead/);
    await waitFor(() =>
      expect(taskModel.generate.mock.calls.length).toBeGreaterThan(liveCalls),
    );
    await waitFor(() => expect(screen.queryByText(/Finding tasks/)).toBeNull());
    const prompts = taskModel.generate.mock.calls
      .slice(liveCalls)
      .map(([messages]) => messages.at(-1).content as string);
    // A whole lecture in one prompt would overflow the model's output.
    expect(
      prompts.some((p) => p.includes('Homework 1') && p.includes('essay')),
    ).toBe(false);
  });

  it('shows the first task model download after Stop with captions off', async () => {
    whisper.transcribe.mockResolvedValue(
      whisperResult('The essay is due Monday.'),
    );
    let progress: (value: { loaded: number; total: number }) => void = () => {};
    taskModel.onProgress.mockImplementation((listener) => {
      progress = listener;
      return () => {};
    });
    let loaded!: (backend: 'wasm') => void;
    taskModel.load.mockReturnValue(
      new Promise((resolve) => (loaded = resolve)),
    );
    taskModel.generate.mockResolvedValue(taskReply({ title: 'Essay' }));
    await recording({ liveTranscript: false });
    stopRecording();
    await screen.findByText('The essay is due Monday.');
    act(() => progress({ loaded: 40, total: 100 }));
    expect(
      await screen.findByText(/Loading the task model \(files download once\)/),
    ).toBeTruthy();
    expect(screen.getByText('40%')).toBeTruthy();
    await act(async () => loaded('wasm'));
    expect(
      await screen.findByRole('button', { name: 'Add Essay' }),
    ).toBeTruthy();
  });
});
