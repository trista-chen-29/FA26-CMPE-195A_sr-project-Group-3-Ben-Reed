import { expect, it, vi } from 'vitest';
import type { Session } from 'electron';
import {
  allowsPermission,
  installPermissionHandlers,
  isAppOrigin,
} from './permissions';

const dev = 'http://localhost:5173/';

it('recognizes only the packaged app and the dev server as app origins', () => {
  expect(isAppOrigin('app://catch/index.html')).toBe(true);
  expect(isAppOrigin('app://catch/')).toBe(true);
  expect(isAppOrigin('app://evil/index.html')).toBe(false);
  expect(isAppOrigin('file:///app/index.html')).toBe(false);
  expect(isAppOrigin('data:text/html,x')).toBe(false);
  expect(isAppOrigin('app://catch/index.html', dev)).toBe(false);
  expect(isAppOrigin('http://localhost:5173/index.html', dev)).toBe(true);
  expect(isAppOrigin('http://localhost:5173/', undefined)).toBe(false);
  expect(isAppOrigin('http://localhost:9999/', dev)).toBe(false);
  expect(isAppOrigin('https://example.com/', dev)).toBe(false);
  expect(isAppOrigin('not a url', dev)).toBe(false);
});

it('allows audio capture and nothing else', () => {
  expect(allowsPermission('media', ['audio'], 'app://catch/index.html')).toBe(
    true,
  );
  expect(allowsPermission('media', ['video'], 'app://catch/index.html')).toBe(
    false,
  );
  expect(
    allowsPermission('media', ['audio', 'video'], 'app://catch/index.html'),
  ).toBe(false);
  expect(allowsPermission('media', [], 'app://catch/index.html')).toBe(false);
  expect(allowsPermission('media', ['unknown'], 'app://catch/index.html')).toBe(
    false,
  );
  for (const permission of ['geolocation', 'notifications', 'display-capture'])
    expect(
      allowsPermission(permission, ['audio'], 'app://catch/index.html'),
    ).toBe(false);
  expect(
    allowsPermission('media', ['audio'], 'https://example.com/', dev),
  ).toBe(false);
});

it('installs matching request and check handlers', () => {
  const session = {
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
  };
  installPermissionHandlers(session as unknown as Session, dev);
  const [request] = session.setPermissionRequestHandler.mock.calls[0];
  const [check] = session.setPermissionCheckHandler.mock.calls[0];

  const callback = vi.fn();
  request(null, 'media', callback, {
    mediaTypes: ['audio'],
    requestingUrl: `${dev}index.html`,
  });
  request(null, 'media', callback, {
    mediaTypes: ['video'],
    requestingUrl: `${dev}index.html`,
  });
  request(null, 'notifications', callback, { requestingUrl: dev });
  expect(callback.mock.calls).toEqual([[true], [false], [false]]);

  expect(check(null, 'media', dev, { mediaType: 'audio' })).toBe(true);
  expect(check(null, 'media', dev, { mediaType: 'video' })).toBe(false);
  expect(check(null, 'media', dev, {})).toBe(false);
});
