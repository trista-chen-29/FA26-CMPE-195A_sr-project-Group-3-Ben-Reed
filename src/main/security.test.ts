import { describe, expect, it } from 'vitest';

import { isTrustedRendererUrl } from './security';

describe('isTrustedRendererUrl', () => {
  it('allows the configured development origin', () => {
    const entry = 'http://localhost:5173/';

    expect(isTrustedRendererUrl(entry, entry)).toBe(true);
    expect(isTrustedRendererUrl('http://localhost:5173/workspace', entry)).toBe(
      true,
    );
  });

  it('rejects lookalike and external development origins', () => {
    const entry = 'http://localhost:5173/';

    expect(
      isTrustedRendererUrl('http://localhost:5173@evil.example/', entry),
    ).toBe(false);
    expect(isTrustedRendererUrl('http://localhost:5174/', entry)).toBe(false);
    expect(isTrustedRendererUrl('https://localhost:5173/', entry)).toBe(false);
    expect(isTrustedRendererUrl('not a URL', entry)).toBe(false);
  });

  it('allows only the packaged renderer file', () => {
    const entry = 'file:///Applications/Catch/resources/renderer/index.html';

    expect(isTrustedRendererUrl(`${entry}#workspace`, entry)).toBe(true);
    expect(
      isTrustedRendererUrl(
        'file:///Applications/Catch/resources/renderer/other.html',
        entry,
      ),
    ).toBe(false);
    expect(isTrustedRendererUrl('file:///private/tmp/index.html', entry)).toBe(
      false,
    );
  });
});
