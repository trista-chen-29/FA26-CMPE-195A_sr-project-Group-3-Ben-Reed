import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './app';
import { transcriptionModelStorageKey } from './workspace/preview-api';

beforeEach(() => localStorage.clear());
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
  fireEvent.click(screen.getByRole('button', { name: 'Design' }));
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
