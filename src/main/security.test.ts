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

  it('allows only the packaged renderer page', () => {
    const entry = 'app://catch/index.html';

    expect(isTrustedRendererUrl(`${entry}#workspace`, entry)).toBe(true);
    expect(isTrustedRendererUrl('app://catch/other.html', entry)).toBe(false);
    expect(isTrustedRendererUrl('app://evil/index.html', entry)).toBe(false);
  });

  it('does not treat opaque-origin URLs as the packaged renderer', () => {
    const entry = 'app://catch/index.html';

    // All of these have the origin 'null', just like the entry URL.
    for (const url of [
      'data:text/html,<script>1</script>',
      'file:///private/tmp/index.html',
      'about:blank',
      'custom://catch/index.html',
    ])
      expect(isTrustedRendererUrl(url, entry)).toBe(false);
  });
});
