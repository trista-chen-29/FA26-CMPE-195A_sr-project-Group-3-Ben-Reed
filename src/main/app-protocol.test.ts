import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  appEntryUrl,
  createAppHandler,
  isolationHeaders,
  resolveAppFile,
} from './app-protocol';

const root = path.resolve('/app/renderer');

describe('resolveAppFile', () => {
  it('maps app URLs to files inside the renderer root', () => {
    expect(resolveAppFile(appEntryUrl, root)).toBe(
      path.join(root, 'index.html'),
    );
    expect(resolveAppFile('app://catch/assets/a%20b.js?v=1', root)).toBe(
      path.join(root, 'assets', 'a b.js'),
    );
  });

  it('keeps dot segments inside the root', () => {
    // URL parsing collapses them, encoded or not, before the root is applied.
    for (const url of [
      'app://catch/../secret.txt',
      'app://catch/%2e%2e/secret.txt',
    ])
      expect(resolveAppFile(url, root)).toBe(path.join(root, 'secret.txt'));
  });

  it.each([
    ['an encoded separator', 'app://catch/..%2f..%2fsecret.txt'],
    ['a deeper encoded separator', 'app://catch/assets%2f..%2f..%2fsecret.txt'],
    ['an encoded sibling', 'app://catch/..%2frenderer-old%2fa.js'],
    ['the root itself', 'app://catch/'],
    ['another host', 'app://evil/index.html'],
    ['another scheme', 'https://catch/index.html'],
    ['malformed encoding', 'app://catch/%E0%A4%A'],
    ['not a URL', 'nonsense'],
  ])('rejects %s', (_label, url) => {
    expect(resolveAppFile(url, root)).toBeNull();
  });
});

describe('createAppHandler', () => {
  const get = (url: string) => new Request(url);
  const fileResponse = (body: string, type?: string) =>
    vi.fn(
      async () =>
        new Response(body, { headers: type ? { 'Content-Type': type } : {} }),
    );

  it('serves files with isolation headers and strict MIME types', async () => {
    const fetchFile = fileResponse('wasm-bytes');
    const handler = createAppHandler(root, fetchFile);
    const response = await handler(get('app://catch/assets/ort.wasm'));

    expect(fetchFile.mock.lastCall).toBeDefined();
    expect(String((fetchFile.mock.lastCall as unknown[])[0])).toMatch(
      /^file:.*\/assets\/ort\.wasm$/,
    );
    expect(await response.text()).toBe('wasm-bytes');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/wasm');
    for (const [name, value] of Object.entries(isolationHeaders))
      expect(response.headers.get(name)).toBe(value);
  });

  it.each([
    ['index.html', 'text/html; charset=utf-8'],
    ['assets/worker.js', 'text/javascript'],
    ['assets/ort.mjs', 'text/javascript'],
    ['assets/app.css', 'text/css'],
  ])('labels %s as %s', async (file, type) => {
    const handler = createAppHandler(root, fileResponse('x'));
    const response = await handler(get(`app://catch/${file}`));
    expect(response.headers.get('Content-Type')).toBe(type);
  });

  it('falls back to the file type for other assets', async () => {
    const handler = createAppHandler(root, fileResponse('x', 'image/png'));
    const png = await handler(get('app://catch/logo.png'));
    expect(png.headers.get('Content-Type')).toBe('image/png');

    const unknown = createAppHandler(root, fileResponse('x'));
    const response = await unknown(get('app://catch/data.bin'));
    expect(response.headers.get('Content-Type')).toMatch(
      /^(application\/octet-stream|text\/plain)/,
    );
  });

  it('answers 404 without reading anything outside the root', async () => {
    const fetchFile = fileResponse('secret');
    const handler = createAppHandler(root, fetchFile);
    const response = await handler(get('app://catch/..%2f..%2fsecret.txt'));
    expect(response.status).toBe(404);
    expect(fetchFile).not.toHaveBeenCalled();
  });

  it('answers 404 for missing files and read failures', async () => {
    const missing = createAppHandler(
      root,
      vi.fn(async () => new Response('', { status: 404 })),
    );
    expect((await missing(get('app://catch/none.js'))).status).toBe(404);

    const failing = createAppHandler(
      root,
      vi.fn(async () => {
        throw new Error('ENOENT');
      }),
    );
    expect((await failing(get('app://catch/none.js'))).status).toBe(404);
  });

  it('rejects methods other than GET', async () => {
    const fetchFile = fileResponse('x');
    const handler = createAppHandler(root, fetchFile);
    const response = await handler(
      new Request(appEntryUrl, { method: 'POST', body: 'x' }),
    );
    expect(response.status).toBe(405);
    expect(fetchFile).not.toHaveBeenCalled();
  });
});
