import { describe, expect, it, vi } from 'vitest';

import { acquireSingleInstanceLock, showExistingWindow } from './lifecycle';

describe('acquireSingleInstanceLock', () => {
  it('allows only the process that obtains Electron’s lock to continue', () => {
    const primary = {
      quit: vi.fn(),
      requestSingleInstanceLock: vi.fn(() => true),
    };
    const secondary = {
      quit: vi.fn(),
      requestSingleInstanceLock: vi.fn(() => false),
    };

    expect(acquireSingleInstanceLock(primary)).toBe(true);
    expect(primary.quit).not.toHaveBeenCalled();
    expect(acquireSingleInstanceLock(secondary)).toBe(false);
    expect(secondary.quit).toHaveBeenCalledOnce();
  });
});

describe('showExistingWindow', () => {
  it('restores a minimized window before focusing it', () => {
    const window = {
      isMinimized: vi.fn(() => true),
      restore: vi.fn(),
      focus: vi.fn(),
    };
    showExistingWindow(window);
    expect(window.restore).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();

    window.isMinimized.mockReturnValue(false);
    showExistingWindow(window);
    expect(window.restore).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledTimes(2);
    expect(() => showExistingWindow(undefined)).not.toThrow();
  });
});
