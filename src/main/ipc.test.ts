import { beforeEach, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => {
  const handlers = new Map<
    string,
    (event: unknown, input?: unknown) => unknown
  >();
  return {
    BrowserWindow: { fromWebContents: vi.fn() },
    ipcMain: {
      handle: vi.fn((channel: string, handler: unknown) => {
        handlers.set(
          channel,
          handler as (event: unknown, input?: unknown) => unknown,
        );
      }),
      on: vi.fn(),
    },
    shell: { openPath: vi.fn(), showItemInFolder: vi.fn() },
    systemPreferences: {
      askForMediaAccess: vi.fn(),
      getMediaAccessStatus: vi.fn(),
    },
    handlers,
  };
});

vi.mock('electron', () => electron);

import { channels } from '../shared/api';
import { registerIpc } from './ipc';
import { type CatchStore } from './storage/store';

const validId = 'recording-0001';
const rendererEntryUrl = 'file:///catch/index.html';

function trustedEvent(url = 'file:///catch/index.html') {
  const frame = { url };
  return { sender: { mainFrame: frame }, senderFrame: frame };
}

function storeStub(): CatchStore {
  return {
    appendAudio: vi.fn(),
    beginAudio: vi.fn(),
    cancelAudio: vi.fn(),
    deleteRecording: vi.fn(),
    finalizeAudio: vi.fn(),
    getPreferences: vi.fn(),
    getRecording: vi.fn(async () => null),
    listRecordings: vi.fn(),
    readAudio: vi.fn(),
    setPreferences: vi.fn(),
    storageInfo: vi.fn(() => ({
      database: '/private-data/catch.sqlite',
      diagnostics: '/private-data/catch-diagnostics.log',
      recordings: '/private-data/recordings',
    })),
    updateRecording: vi.fn(),
  } as unknown as CatchStore;
}

function handler(channel: string) {
  const registered = electron.handlers.get(channel);
  if (!registered) throw new Error(`Missing handler: ${channel}`);
  return registered;
}

describe('registerIpc', () => {
  beforeEach(() => {
    electron.handlers.clear();
    vi.clearAllMocks();
    electron.BrowserWindow.fromWebContents.mockReturnValue({});
  });

  it('rejects untrusted senders before calling storage', async () => {
    const store = storeStub();
    registerIpc(store, rendererEntryUrl);

    await expect(
      handler(channels.getRecording)(
        trustedEvent('https://untrusted.example'),
        validId,
      ),
    ).resolves.toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: 'Untrusted request.' },
    });
    expect(store.getRecording).not.toHaveBeenCalled();
  });

  it('rejects malformed IDs and filesystem-path payloads', async () => {
    const store = storeStub();
    registerIpc(store, rendererEntryUrl);

    await expect(
      handler(channels.getRecording)(trustedEvent(), '../../private-data'),
    ).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    await expect(
      handler(channels.beginAudio)(trustedEvent(), {
        mimeType: 'audio/webm',
        path: '/private-data/catch.sqlite',
        startedAt: 1_760_000_000_000,
        timeZone: 'UTC',
      }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(store.getRecording).not.toHaveBeenCalled();
    expect(store.beginAudio).not.toHaveBeenCalled();
  });

  it('returns typed not-found errors instead of throwing across IPC', async () => {
    const store = storeStub();
    registerIpc(store, rendererEntryUrl);

    await expect(
      handler(channels.getRecording)(trustedEvent(), validId),
    ).resolves.toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'Recording not found.' },
    });
  });

  it('rejects other local files and spoofed development origins', async () => {
    const store = storeStub();
    registerIpc(store, 'http://localhost:5173');

    await expect(
      handler(channels.getRecording)(
        trustedEvent('http://localhost:5173@evil.example/'),
        validId,
      ),
    ).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });

    electron.handlers.clear();
    registerIpc(store, rendererEntryUrl);
    await expect(
      handler(channels.getRecording)(
        trustedEvent('file:///private/tmp/untrusted.html'),
        validId,
      ),
    ).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(store.getRecording).not.toHaveBeenCalled();
  });
});
