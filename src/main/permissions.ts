// Electron grants every permission request when no handler is installed.
// Catch only needs audio input, and only for its own renderer.
import type { Session } from 'electron';
import { appHost, appScheme } from './app-protocol';

export function isAppOrigin(url: string, devServerUrl?: string): boolean {
  try {
    const { protocol, host, origin } = new URL(url);
    if (devServerUrl !== undefined)
      return origin === new URL(devServerUrl).origin;
    return protocol === `${appScheme}:` && host === appHost;
  } catch {
    return false;
  }
}

export function allowsPermission(
  permission: string,
  mediaTypes: readonly string[],
  url: string,
  devServerUrl?: string,
): boolean {
  return (
    permission === 'media' &&
    mediaTypes.length > 0 &&
    mediaTypes.every((type) => type === 'audio') &&
    isAppOrigin(url, devServerUrl)
  );
}

export function installPermissionHandlers(
  session: Session,
  devServerUrl?: string,
) {
  session.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      const mediaTypes =
        'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
      callback(
        allowsPermission(
          permission,
          mediaTypes,
          details.requestingUrl,
          devServerUrl,
        ),
      );
    },
  );
  session.setPermissionCheckHandler(
    (_webContents, permission, requestingOrigin, details) =>
      allowsPermission(
        permission,
        details.mediaType ? [details.mediaType] : [],
        requestingOrigin,
        devServerUrl,
      ),
  );
}
