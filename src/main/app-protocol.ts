// Serves the packaged renderer from app://catch/ instead of file://.
//
// Multi-threaded WASM needs SharedArrayBuffer, which needs cross-origin
// isolation, which needs COOP and COEP response headers. file:// responses
// cannot carry them, so a privileged scheme of our own has to.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const appScheme = 'app';
export const appHost = 'catch';
export const appEntryUrl = `${appScheme}://${appHost}/index.html`;

export const appSchemePrivileges = {
  scheme: appScheme,
  privileges: {
    standard: true, // relative URLs resolve and the origin is stable
    secure: true, // WebGPU, the Cache API and isolation need a secure context
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
};

export const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

// Strict MIME types browsers require for modules, workers and streaming WASM.
const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
};

// The file a request maps to, or null if it is not inside the renderer root.
export function resolveAppFile(
  requestUrl: string,
  root: string,
): string | null {
  try {
    const url = new URL(requestUrl);
    if (url.protocol !== `${appScheme}:` || url.host !== appHost) return null;
    const file = path.join(root, decodeURIComponent(url.pathname));
    const relative = path.relative(root, file);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
      return null;
    return file;
  } catch {
    return null;
  }
}

export function createAppHandler(
  root: string,
  fetchFile: (fileUrl: string) => Promise<Response>,
) {
  return async (request: Request): Promise<Response> => {
    const notFound = () => new Response('Not found', { status: 404 });
    if (request.method !== 'GET') return new Response(null, { status: 405 });
    const file = resolveAppFile(request.url, root);
    if (!file) return notFound();
    try {
      const response = await fetchFile(pathToFileURL(file).toString());
      if (!response.ok) return notFound();
      return new Response(response.body, {
        headers: {
          'Content-Type':
            contentTypes[path.extname(file)] ??
            response.headers.get('Content-Type') ??
            'application/octet-stream',
          ...isolationHeaders,
        },
      });
    } catch {
      return notFound();
    }
  };
}
