import type { MenuItemConstructorOptions } from 'electron';

// Electron's default menu ships Reload and Toggle Developer Tools in packaged
// builds, so one stray Ctrl+R mid-lecture reloads the window and ends the
// recording. Keep the standard menus (macOS copy and paste need Edit) and
// leave those items to development.
export function menuTemplate(
  platform: NodeJS.Platform,
  development: boolean,
): MenuItemConstructorOptions[] {
  return [
    ...(platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    development
      ? { role: 'viewMenu' }
      : {
          label: 'View',
          submenu: [
            { role: 'resetZoom' },
            { role: 'zoomIn' },
            { role: 'zoomOut' },
            { type: 'separator' },
            { role: 'togglefullscreen' },
          ],
        },
    { role: 'windowMenu' },
  ];
}
