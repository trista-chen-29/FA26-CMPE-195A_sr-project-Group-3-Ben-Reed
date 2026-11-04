import { appScheme } from './app-protocol';

export function isTrustedRendererUrl(
  candidateUrl: string,
  rendererEntryUrl: string,
): boolean {
  try {
    const candidate = new URL(candidateUrl);
    const rendererEntry = new URL(rendererEntryUrl);

    // Node reports every custom-scheme URL's origin as 'null', the same as
    // data: and file: URLs, so an origin comparison would trust all of them.
    if (rendererEntry.protocol === `${appScheme}:`) {
      return (
        candidate.protocol === rendererEntry.protocol &&
        candidate.host === rendererEntry.host &&
        candidate.pathname === rendererEntry.pathname
      );
    }

    return (
      (rendererEntry.protocol === 'http:' ||
        rendererEntry.protocol === 'https:') &&
      candidate.origin === rendererEntry.origin
    );
  } catch {
    return false;
  }
}
