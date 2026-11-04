import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it } from 'vitest';

import { menuTemplate } from './menu';

const roles = (items: MenuItemConstructorOptions[]): string[] =>
  items.flatMap((item) => [
    ...(item.role ? [item.role] : []),
    ...(Array.isArray(item.submenu) ? roles(item.submenu) : []),
  ]);

describe('menuTemplate', () => {
  it('leaves reload and developer tools out of packaged builds', () => {
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      const packaged = roles(menuTemplate(platform, false));
      expect(packaged).not.toContain('reload');
      expect(packaged).not.toContain('forceReload');
      expect(packaged).not.toContain('toggleDevTools');
      // viewMenu is Electron's default View menu, which includes them.
      expect(packaged).not.toContain('viewMenu');
      expect(packaged).toContain('editMenu');
      expect(packaged).toContain('zoomIn');
      expect(packaged.includes('appMenu')).toBe(platform === 'darwin');
      // appMenu includes About on macOS; elsewhere Help adds it.
      expect(packaged.includes('about')).toBe(platform !== 'darwin');
    }
    expect(roles(menuTemplate('darwin', true))).toContain('viewMenu');
  });
});
