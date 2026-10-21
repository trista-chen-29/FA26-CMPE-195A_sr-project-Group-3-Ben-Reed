import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConsentDialog } from './consent-dialog';

const confirmation =
  'I understand how Catch uses and stores recordings on this device.';

type HarnessProps = {
  onAccept?: () => Promise<void>;
};

function Harness({ onAccept = async () => {} }: HarnessProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button ref={trigger} onClick={() => setOpen(true)}>
        Review recording consent
      </button>
      <ConsentDialog
        open={open}
        preview
        returnFocus={trigger}
        onDismiss={() => setOpen(false)}
        onAccept={async () => {
          await onAccept();
          setOpen(false);
        }}
      />
    </>
  );
}

afterEach(() => vi.restoreAllMocks());

async function openDialog() {
  const trigger = screen.getByRole('button', {
    name: 'Review recording consent',
  });
  trigger.focus();
  fireEvent.click(trigger);
  return screen.findByRole('dialog', { name: 'Before you record' });
}

it('explains the local recording boundaries before acceptance', async () => {
  const accept = vi.fn(async () => {});
  render(<Harness onAccept={accept} />);
  const dialog = await openDialog();

  for (const text of [
    'Microphone access',
    'Stored on this device',
    'Kept until you delete it',
    'Planned deletion control',
    'One initial model download',
  ]) {
    expect(within(dialog).getByText(text)).toBeTruthy();
  }
  expect(
    within(dialog).getByText(/not available in this workspace yet/),
  ).toBeTruthy();
  expect(
    within(dialog).getByText(/it does not upload your audio/),
  ).toBeTruthy();
  expect(within(dialog).getByText(/recordings stay in memory/)).toBeTruthy();
  // Base UI moves focus into the popup a frame after it opens.
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(dialog).getByRole('heading', { name: 'Before you record' }),
    ),
  );
  expect(
    (
      within(dialog).getByRole('button', {
        name: 'Accept and continue',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(accept).not.toHaveBeenCalled();
});

it('requires explicit acceptance and returns focus to the trigger', async () => {
  const accept = vi.fn(async () => {});
  render(<Harness onAccept={accept} />);
  const dialog = await openDialog();
  fireEvent.click(within(dialog).getByRole('checkbox', { name: confirmation }));
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Accept and continue' }),
  );

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(accept).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: 'Review recording consent' }),
  );
});

// Tab containment comes from Base UI's focus guards, which synthetic key events
// cannot exercise; it is checked manually in Electron instead.
it('dismisses with Escape and restores focus', async () => {
  render(<Harness />);
  const dialog = await openDialog();

  fireEvent.keyDown(within(dialog).getByRole('heading'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: 'Review recording consent' }),
  );
});

it('blocks dismissal and extra submissions while acceptance is saving', async () => {
  let finishSave!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  const accept = vi.fn(() => pending);
  render(<Harness onAccept={accept} />);
  const dialog = await openDialog();
  fireEvent.click(within(dialog).getByRole('checkbox', { name: confirmation }));
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Accept and continue' }),
  );

  const saving = await within(dialog).findByRole('button', {
    name: 'Saving consent…',
  });
  expect((saving as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(within(dialog).getByRole('heading'), { key: 'Escape' });
  // A dismissed popup stays mounted while closing, so let that settle first.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(screen.getByRole('dialog')).toBe(dialog);
  fireEvent.click(saving);
  expect(accept).toHaveBeenCalledOnce();

  await act(async () => finishSave());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('shows a failed save and allows a retry', async () => {
  const accept = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce();
  render(<Harness onAccept={accept} />);
  const dialog = await openDialog();
  fireEvent.click(within(dialog).getByRole('checkbox', { name: confirmation }));
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Accept and continue' }),
  );

  expect((await within(dialog).findByRole('alert')).textContent).toContain(
    'Consent could not be saved',
  );
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Accept and continue' }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(accept).toHaveBeenCalledTimes(2);
});
