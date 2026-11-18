import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './app';
import { TranscriptionError } from './transcription/protocol';
import { transcriptionModelStorageKey } from './workspace/preview-api';

const modelController = vi.hoisted(() => ({
  activate: vi.fn(),
  inspect: vi.fn(),
}));
vi.mock('./transcription/model-controller', () => ({
  activateWhisperModel: modelController.activate,
  inspectWhisperModel: modelController.inspect,
}));

beforeEach(() => {
  localStorage.clear();
  modelController.activate.mockReset().mockImplementation(async (model) => ({
    model,
    isIdle: true,
    dispose: vi.fn(),
    inspect: vi.fn(),
    load: vi.fn(),
    onProgress: vi.fn(() => () => {}),
    transcribe: vi.fn(),
  }));
  modelController.inspect.mockReset().mockResolvedValue({
    cached: true,
    downloadBytes: 0,
  });
});
afterEach(() => vi.restoreAllMocks());

async function openNotebook() {
  const view = render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
  fireEvent.click(screen.getByRole('button', { name: 'My notebook' }));
  return view;
}

it('completes a notebook to-do and keeps it after a reload', async () => {
  const { unmount } = render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
  fireEvent.click(screen.getByRole('button', { name: 'My notebook' }));
  fireEvent.click(
    screen.getAllByRole('button', { name: 'Complete Read chapter 3' })[0],
  );
  expect(
    screen.getAllByRole('button', { name: 'Uncomplete Read chapter 3' }),
  ).not.toHaveLength(0);

  unmount();
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
  fireEvent.click(screen.getByRole('button', { name: 'My notebook' }));
  expect(
    screen.getAllByRole('button', { name: 'Uncomplete Read chapter 3' }),
  ).not.toHaveLength(0);
});

it('preserves creating and editing a notebook session across a reload', async () => {
  const { unmount } = await openNotebook();
  fireEvent.click(screen.getByRole('button', { name: 'New session' }));
  await screen.findByRole('dialog', { name: 'New session' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Session title' }), {
    target: { value: 'Synthetic regression session' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create session' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Session notes' }), {
    target: { value: 'Synthetic notes that should survive navigation.' },
  });
  unmount();
  await openNotebook();
  fireEvent.click(
    screen.getByRole('button', { name: /Synthetic regression session/ }),
  );
  expect(
    (
      screen.getByRole('textbox', {
        name: 'Session notes',
      }) as HTMLTextAreaElement
    ).value,
  ).toBe('Synthetic notes that should survive navigation.');
});

it('preserves notebook search and course filters after leaving the workspace', async () => {
  await openNotebook();
  fireEvent.change(screen.getByRole('textbox', { name: 'Search sessions' }), {
    target: { value: 'algorithms' },
  });
  expect(
    screen.getByRole('button', { name: /A little introduction to algorithms/ }),
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: /Designing with a human in mind/ }),
  ).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'Search sessions' }), {
    target: { value: '' },
  });
  fireEvent.click(
    within(screen.getByRole('group', { name: 'Filter by course' })).getByRole(
      'button',
      { name: 'Design studies' },
    ),
  );
  expect(
    screen.getByRole('button', { name: /Designing with a human in mind/ }),
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', {
      name: /A little introduction to algorithms/,
    }),
  ).toBeNull();
});

it('preserves adding and completing notebook tasks', async () => {
  await openNotebook();
  fireEvent.click(screen.getByRole('button', { name: /^To-dos/ }));
  fireEvent.click(screen.getByRole('button', { name: 'New to-do' }));
  const dialog = await screen.findByRole('dialog', { name: 'New to-do' });
  fireEvent.change(
    screen.getByRole('textbox', { name: 'What would you like to do?' }),
    { target: { value: 'Synthetic regression task' } },
  );
  fireEvent.click(within(dialog).getByRole('button', { name: 'Add to-do' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Complete Synthetic regression task' }),
  );
  expect(
    screen
      .getByRole('button', { name: 'Uncomplete Synthetic regression task' })
      .getAttribute('aria-pressed'),
  ).toBe('true');
});

async function addCourse(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Add course' }));
  const dialog = await screen.findByRole('dialog', { name: 'New course' });
  fireEvent.change(
    within(dialog).getByRole('textbox', { name: 'Course name' }),
    {
      target: { value: name },
    },
  );
  return dialog;
}
const courseFilter = () =>
  within(screen.getByRole('group', { name: 'Filter by course' }));

it('adds a course that keeps across a reload and can hold sessions', async () => {
  const { unmount } = await openNotebook();
  const dialog = await addCourse('  Synthetic linear algebra  ');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Add course' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(
    courseFilter().getByRole('button', { name: 'Synthetic linear algebra' }),
  ).toBeTruthy();

  unmount();
  await openNotebook();
  fireEvent.click(
    courseFilter().getByRole('button', { name: 'Synthetic linear algebra' }),
  );
  expect(
    screen.queryByRole('button', {
      name: /A little introduction to algorithms/,
    }),
  ).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Delete Synthetic linear algebra' }),
  ).toBeTruthy();
});

it('keeps course management available in the narrow layout', async () => {
  await openNotebook();
  // jsdom applies no breakpoints, so check for classes that hide at any width.
  const list = screen.getByRole('list', { name: 'My courses' });
  const controls = [
    screen.getByRole('button', { name: 'Add course' }),
    ...within(list).getAllByRole('button', { name: /^Change color for / }),
    ...within(list).getAllByRole('button', { name: /^Delete / }),
  ];
  expect(controls.length).toBeGreaterThan(2);
  for (const control of controls) expect(control.closest('.hidden')).toBeNull();
});

async function openColorPicker(course: string) {
  fireEvent.click(
    screen.getByRole('button', { name: `Change color for ${course}` }),
  );
  return within(
    await screen.findByRole('radiogroup', { name: `Color for ${course}` }),
  );
}
const checkedColor = (group: ReturnType<typeof within>) =>
  group
    .getAllByRole('radio')
    .find((radio: HTMLElement) => radio.getAttribute('aria-checked') === 'true')
    ?.getAttribute('aria-label');
const algorithmsBadge = () =>
  within(
    screen.getByRole('button', { name: /A little introduction to algorithms/ }),
  ).getByText('Computer science');

it('changes a course color, recolors its sessions and keeps it after a reload', async () => {
  const { unmount } = await openNotebook();
  expect(algorithmsBadge().className).toContain('text-sage');
  const colors = await openColorPicker('Computer science');
  expect(checkedColor(colors)).toBe('Sage');
  fireEvent.click(colors.getByRole('radio', { name: 'Teal' }));
  await waitFor(() => expect(checkedColor(colors)).toBe('Teal'));
  expect(algorithmsBadge().className).toContain('text-teal');

  unmount();
  await openNotebook();
  expect(algorithmsBadge().className).toContain('text-teal');
  expect(checkedColor(await openColorPicker('Computer science'))).toBe('Teal');
});

it('picks a color when adding a course, defaulting to an unused one', async () => {
  await openNotebook();
  const dialog = await addCourse('Synthetic statistics');
  const colors = within(
    within(dialog).getByRole('radiogroup', { name: 'Color' }),
  );
  expect(checkedColor(colors)).toBe('Blue');
  fireEvent.click(colors.getByRole('radio', { name: 'Amber' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Add course' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(checkedColor(await openColorPicker('Synthetic statistics'))).toBe(
    'Amber',
  );
});

it('rejects duplicate and reserved course names', async () => {
  await openNotebook();
  const dialog = await addCourse('computer SCIENCE');
  const submit = within(dialog).getByRole('button', { name: 'Add course' });
  expect(within(dialog).getByText(/already have a course/)).toBeTruthy();
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(
    within(dialog).getByRole('textbox', { name: 'Course name' }),
    {
      target: { value: 'All courses' },
    },
  );
  expect(within(dialog).getByText(/is reserved/)).toBeTruthy();
  expect((submit as HTMLButtonElement).disabled).toBe(true);
});

it('deletes a course with its sessions and to-dos after confirming', async () => {
  const { unmount } = await openNotebook();
  fireEvent.click(
    screen.getByRole('button', { name: 'Delete Design studies' }),
  );
  const dialog = await screen.findByRole('dialog', {
    name: 'Delete Design studies?',
  });
  expect(dialog.textContent).toContain('1 session and 1 to-do.');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(
    screen.getByRole('button', { name: /Designing with a human in mind/ }),
  ).toBeTruthy();

  fireEvent.click(
    screen.getByRole('button', { name: 'Delete Design studies' }),
  );
  fireEvent.click(
    within(
      await screen.findByRole('dialog', { name: 'Delete Design studies?' }),
    ).getByRole('button', { name: 'Delete course' }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  unmount();

  await openNotebook();
  expect(
    courseFilter().queryByRole('button', { name: 'Design studies' }),
  ).toBeNull();
  expect(
    screen.queryByRole('button', { name: /Designing with a human in mind/ }),
  ).toBeNull();
  expect(
    screen.queryByRole('button', { name: /Sketch 3 everyday objects/ }),
  ).toBeNull();
  expect(
    screen.getByRole('button', { name: /A little introduction to algorithms/ }),
  ).toBeTruthy();
});

it('keeps at least one course', async () => {
  await openNotebook();
  for (const name of ['Computer science', 'Design studies']) {
    fireEvent.click(screen.getByRole('button', { name: `Delete ${name}` }));
    fireEvent.click(
      within(
        await screen.findByRole('dialog', { name: `Delete ${name}?` }),
      ).getByRole('button', { name: 'Delete course' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
  expect(screen.queryByRole('button', { name: /^Delete General/ })).toBeNull();
});

it('rebuilds the course list for a notebook saved before courses were editable', async () => {
  localStorage.setItem(
    'catch-notebook-v1',
    JSON.stringify({
      name: 'Synthetic',
      sessions: [],
      tasks: [
        {
          id: 'synthetic-task',
          title: 'Synthetic task',
          course: 'Synthetic history',
          done: false,
        },
      ],
    }),
  );
  await openNotebook();
  for (const name of [
    'Computer science',
    'Design studies',
    'General',
    'Synthetic history',
  ])
    expect(courseFilter().getByRole('button', { name })).toBeTruthy();
});

it('preserves notebook settings across a reload', async () => {
  const { unmount } = await openNotebook();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  await screen.findByRole('dialog', { name: 'Settings' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Your name' }), {
    target: { value: 'Test workspace' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  unmount();
  await openNotebook();
  expect(screen.getByText("Test workspace's workspace")).toBeTruthy();
});

it('offers only allowlisted models and persists the selection', async () => {
  const { unmount } = await openNotebook();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  const dialog = await screen.findByRole('dialog', { name: 'Settings' });
  const modelSelect = within(dialog).getByRole('combobox', {
    name: 'Transcription model',
  });
  await waitFor(() =>
    expect(modelSelect.textContent).toContain('Whisper Base English'),
  );

  fireEvent.click(modelSelect);
  const options = await screen.findAllByRole('option');
  expect(options.map((option) => option.textContent)).toEqual([
    'Whisper Base English',
    'Whisper Tiny English',
  ]);
  const tinyOption = screen.getByRole('option', {
    name: 'Whisper Tiny English',
  });
  fireEvent.pointerDown(tinyOption, { pointerType: 'mouse' });
  fireEvent.click(tinyOption);
  expect(
    within(dialog).getByText('onnx-community/whisper-tiny.en'),
  ).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(localStorage.getItem(transcriptionModelStorageKey)).toBe(
    'onnx-community/whisper-tiny.en',
  );

  unmount();
  await openNotebook();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  const reopened = await screen.findByRole('dialog', { name: 'Settings' });
  await waitFor(() =>
    expect(
      within(reopened).getByRole('combobox', {
        name: 'Transcription model',
      }).textContent,
    ).toContain('Whisper Tiny English'),
  );
});

it('confirms an uncached model download before switching', async () => {
  modelController.inspect.mockResolvedValueOnce({
    cached: false,
    downloadBytes: 41_000_000,
  });
  modelController.activate.mockImplementation(async (model, options) => {
    options?.onProgress?.({ loaded: 41_000_000, total: 41_000_000 });
    return {
      model,
      isIdle: true,
      dispose: vi.fn(),
      inspect: vi.fn(),
      load: vi.fn(),
      onProgress: vi.fn(() => () => {}),
      transcribe: vi.fn(),
    };
  });
  await openNotebook();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  const dialog = await screen.findByRole('dialog', { name: 'Settings' });
  const select = within(dialog).getByRole('combobox', {
    name: 'Transcription model',
  });
  await waitFor(() => expect(select.textContent).toContain('Whisper Base'));
  fireEvent.click(select);
  const option = screen.getByRole('option', {
    name: 'Whisper Tiny English',
  });
  fireEvent.pointerDown(option, { pointerType: 'mouse' });
  fireEvent.click(option);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

  expect(
    await within(dialog).findByText('One-time model download'),
  ).toBeTruthy();
  expect(within(dialog).getByText(/about 41 MB/)).toBeTruthy();
  expect(localStorage.getItem(transcriptionModelStorageKey)).toBeNull();
  expect(
    modelController.activate.mock.calls.filter(
      ([model]) => model === 'onnx-community/whisper-tiny.en',
    ),
  ).toHaveLength(0);

  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Download and switch' }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(localStorage.getItem(transcriptionModelStorageKey)).toBe(
    'onnx-community/whisper-tiny.en',
  );
});

it('keeps the previous selection after a failed switch and permits retry', async () => {
  modelController.activate.mockImplementation(async (model) => {
    if (model === 'onnx-community/whisper-tiny.en')
      throw new TranscriptionError('download-failed');
    return {
      model,
      isIdle: true,
      dispose: vi.fn(),
      inspect: vi.fn(),
      load: vi.fn(),
      onProgress: vi.fn(() => () => {}),
      transcribe: vi.fn(),
    };
  });
  await openNotebook();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  const dialog = await screen.findByRole('dialog', { name: 'Settings' });
  const select = within(dialog).getByRole('combobox', {
    name: 'Transcription model',
  });
  await waitFor(() => expect(select.textContent).toContain('Whisper Base'));
  fireEvent.click(select);
  const option = screen.getByRole('option', {
    name: 'Whisper Tiny English',
  });
  fireEvent.pointerDown(option, { pointerType: 'mouse' });
  fireEvent.click(option);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByText(/could not be downloaded/)).toBeTruthy();
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
  expect(localStorage.getItem(transcriptionModelStorageKey)).toBeNull();

  modelController.activate.mockImplementation(
    async (model) =>
      ({
        model,
        isIdle: true,
        dispose: vi.fn(),
        inspect: vi.fn(),
        load: vi.fn(),
        onProgress: vi.fn(() => () => {}),
        transcribe: vi.fn(),
      }) as never,
  );
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(localStorage.getItem(transcriptionModelStorageKey)).toBe(
    'onnx-community/whisper-tiny.en',
  );
});
