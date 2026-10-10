import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import App from './app';

beforeEach(() => localStorage.clear());

it('completes a to-do and keeps it after a reload', () => {
  const { unmount } = render(<App />);
  fireEvent.click(
    screen.getAllByRole('button', { name: 'Complete Read chapter 3' })[0],
  );
  expect(
    screen.getAllByRole('button', { name: 'Uncomplete Read chapter 3' }),
  ).not.toHaveLength(0);

  unmount();
  render(<App />);
  expect(
    screen.getAllByRole('button', { name: 'Uncomplete Read chapter 3' }),
  ).not.toHaveLength(0);
});
