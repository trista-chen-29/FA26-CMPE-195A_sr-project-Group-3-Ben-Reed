import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { startMicrophone } from '../audio/microphone';
import { decodeForWhisper } from '../audio/decode';
import { transcribeSlices } from '../transcription/full-pass';
import { createMockApi } from '../shared/mock-api';
import {
  fail,
  type Recording,
  type TranscriptionResult,
} from '../shared/contracts';
import { RecordingWorkspace } from './recording-workspace';
import { unwrap } from './preview-api';

vi.mock('../audio/microphone', async (original) => ({
  ...(await original<typeof import('../audio/microphone')>()),
  startMicrophone: vi.fn(),
}));
vi.mock('../audio/decode', () => ({ decodeForWhisper: vi.fn() }));
vi.mock('../transcription/full-pass', () => ({ transcribeSlices: vi.fn() }));
vi.mock('../transcription/model-controller', () => ({
  activateWhisperModel: async () => ({ onProgress: () => () => {} }),
  releaseWhisperModel: async () => {},
}));
const taskModel = vi.hoisted(() => ({
  hold: () => () => {},
  load: vi.fn(),
  generate: vi.fn(),
  onProgress: () => () => {},
}));
vi.mock('../tasks/task-model-client', () => ({
  getTaskModelClient: () => taskModel,
}));

const transcript =
  'Good morning, class. Today we will discuss binary search and sorted arrays.';
const suggestion = 'Binary search and sorted arrays';
const result = (text = transcript): TranscriptionResult => ({
  segments: text ? [{ text, seq: 0, startMs: 0, endMs: 1000 }] : [],
  model: 'onnx-community/whisper-base.en',
  backend: 'wasm',
});
const input = (name = 'Lecture title') =>
  screen.getByRole('textbox', { name }) as HTMLInputElement;
const change = (name: string, value: string) =>
  fireEvent.change(input(name), { target: { value } });
let api: ReturnType<typeof createMockApi>;

beforeEach(async () => {
  vi.restoreAllMocks();
  api = createMockApi();
  await api.setPreferences({ consentAccepted: true, liveTranscript: false });
  vi.mocked(decodeForWhisper).mockResolvedValue(
    Float32Array.from({ length: 32000 }, (_, i) =>
      i % 4800 < 3840 ? 0.1 * Math.sin((2 * Math.PI * 220 * i) / 16000) : 0,
    ),
  );
  vi.mocked(transcribeSlices).mockReset().mockResolvedValue(result());
  taskModel.load.mockReset().mockResolvedValue('wasm');
  taskModel.generate.mockReset().mockResolvedValue('{"tasks":[]}');
  vi.mocked(startMicrophone).mockImplementation(async (options) => ({
    mimeType: 'audio/webm',
    cancel: vi.fn(),
    stop: async () => {
      options?.onChunk?.(new Blob(['audio'.repeat(200)]));
      return {
        durationMs: 1000,
        speechMs: 1000,
        mimeType: 'audio/webm',
        blob: new Blob(),
      };
    },
  }));
});

async function record(customTitle?: string) {
  const view = render(<RecordingWorkspace api={api} preview />);
  await screen.findByText('Recording consent accepted');
  if (customTitle) change('Lecture title', customTitle);
  fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
  const dialog = await screen.findByRole('dialog', {
    name: 'Permission to record',
  });
  fireEvent.click(within(dialog).getByRole('checkbox'));
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Record lecture' }),
  );
  fireEvent.click(
    await screen.findByRole('button', { name: 'Stop recording' }),
  );
  return view;
}
async function stored(): Promise<Recording> {
  const [row] = unwrap(await api.listRecordings());
  return unwrap(await api.getRecording(row.id));
}
async function rename(title: string) {
  change('Lecture title', title);
  fireEvent.click(screen.getByRole('button', { name: 'Save title' }));
  await waitFor(async () => expect((await stored()).title).toBe(title));
}

it('offers a title only after transcription, saves acceptance, and permits later edits after reopening', async () => {
  let finish!: (value: TranscriptionResult) => void;
  vi.mocked(transcribeSlices).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = await record();
  await screen.findByText('Transcribing on this device…');
  expect(screen.queryByLabelText('Suggested lecture title')).toBeNull();
  await act(async () => finish(result()));
  await screen.findByLabelText('Suggested lecture title');
  expect(input('Suggested lecture title').value).toBe(suggestion);
  expect((await stored()).title).toBe('Untitled lecture');
  fireEvent.click(screen.getByRole('button', { name: 'Use title' }));
  await waitFor(async () => expect((await stored()).title).toBe(suggestion));
  view.unmount();
  render(<RecordingWorkspace api={api} preview />);
  fireEvent.click(
    await screen.findByRole('button', { name: new RegExp(suggestion) }),
  );
  await waitFor(() => expect(input().value).toBe(suggestion));
  expect(screen.queryByLabelText('Suggested lecture title')).toBeNull();
  await rename('Search algorithms, week 3');
});

it('lets the student edit a suggestion before saving it', async () => {
  await record();
  await screen.findByLabelText('Suggested lecture title');
  change('Suggested lecture title', 'Algorithms: binary search');
  fireEvent.keyDown(input('Suggested lecture title'), { key: 'Enter' });
  fireEvent.submit(input('Suggested lecture title').closest('form')!);
  await waitFor(async () =>
    expect((await stored()).title).toBe('Algorithms: binary search'),
  );
});

it('dismisses without changing the saved title and keeps dismissal when navigating', async () => {
  await record();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Dismiss title suggestion' }),
  );
  expect((await stored()).title).toBe('Untitled lecture');
  fireEvent.click(screen.getByRole('button', { name: 'New lecture' }));
  fireEvent.click(
    screen.getByRole('button', { name: /Untitled lecture.*Ready/ }),
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'New lecture' })).toBeTruthy(),
  );
  expect(screen.queryByLabelText('Suggested lecture title')).toBeNull();
  await rename('My own title');
});

it('preserves a custom title set before recording', async () => {
  await record('My biology notes');
  await screen.findByText(transcript);
  expect((await stored()).title).toBe('My biology notes');
  expect(screen.queryByLabelText('Suggested lecture title')).toBeNull();
});

it.each(['empty', 'failed'] as const)(
  'retains the fallback and allows manual editing after %s transcription',
  async (kind) => {
    if (kind === 'empty')
      vi.mocked(transcribeSlices).mockResolvedValueOnce(result(''));
    else
      vi.mocked(transcribeSlices).mockRejectedValueOnce(
        new Error('Synthetic failure'),
      );
    await record();
    await screen.findByRole('button', {
      name: /Untitled lecture.*(?:Ready|Needs attention)/,
    });
    expect(screen.queryByLabelText('Suggested lecture title')).toBeNull();
    expect((await stored()).title).toBe('Untitled lecture');
    await rename('Manually named lecture');
  },
);

it('retains the suggestion and draft when saving fails, then allows retry', async () => {
  await record();
  await screen.findByLabelText('Suggested lecture title');
  vi.spyOn(api, 'updateRecording').mockResolvedValueOnce(
    fail('STORAGE_FAILED', 'Synthetic storage failure.'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Use title' }));
  await screen.findByText(/Your changes could not be saved/);
  expect(input().value).toBe('Untitled lecture');
  expect(input('Suggested lecture title').value).toBe(suggestion);
  expect((await stored()).title).toBe('Untitled lecture');
  fireEvent.click(screen.getByRole('button', { name: 'Use title' }));
  await waitFor(async () => expect((await stored()).title).toBe(suggestion));
});

it('does not overwrite a concurrent title change on conflict', async () => {
  await record();
  await screen.findByLabelText('Suggested lecture title');
  const base = await stored();
  unwrap(
    await api.updateRecording({
      id: base.id,
      baseRevision: base.revision,
      title: 'Already edited elsewhere',
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Use title' }));
  await screen.findByText(/The title changed since it was loaded/);
  expect((await stored()).title).toBe('Already edited elsewhere');
  expect(input().value).toBe('Already edited elsewhere');
});

it('keeps an edited title when a delayed task pass saves', async () => {
  let finish!: (value: string) => void;
  vi.mocked(transcribeSlices).mockResolvedValueOnce(
    result(transcript + ' Submit homework on Friday.'),
  );
  taskModel.generate.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await record();
  await screen.findByLabelText('Suggested lecture title');
  await waitFor(() => expect(taskModel.generate).toHaveBeenCalled());
  await rename('My chosen title');
  await act(async () => finish('{"tasks":["Submit homework"]}'));
  await screen.findByRole('button', { name: 'Add Submit homework' });
  expect(input().value).toBe('My chosen title');
  expect((await stored()).title).toBe('My chosen title');
});
