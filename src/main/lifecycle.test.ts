import { describe, expect, it, vi } from 'vitest';

import { acquireSingleInstanceLock } from './lifecycle';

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
