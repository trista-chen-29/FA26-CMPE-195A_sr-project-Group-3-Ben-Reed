export function isTrustedRendererUrl(
  candidateUrl: string,
  rendererEntryUrl: string,
): boolean {
  try {
    const candidate = new URL(candidateUrl);
    const rendererEntry = new URL(rendererEntryUrl);

    if (rendererEntry.protocol === 'file:') {
      return (
        candidate.protocol === 'file:' &&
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
