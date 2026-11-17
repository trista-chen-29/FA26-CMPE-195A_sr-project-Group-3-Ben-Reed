import { expect, it, vi } from 'vitest';
import type { CatchApi } from './shared/api';
import { channels } from './shared/api';

const electron = vi.hoisted(() => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: {
    invoke: vi.fn(),
    send: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
}));
vi.mock('electron', () => electron);

it('exposes only validated power states and removes exactly its own listener', async () => {
  await import('./preload');
  const api = electron.contextBridge.exposeInMainWorld.mock
    .calls[0][1] as CatchApi;
  const listener = vi.fn();
  const dispose = api.onPowerStateChange(listener);
  const [channel, receive] = electron.ipcRenderer.on.mock.calls[0];
  expect(channel).toBe(channels.onPowerStateChange);
  receive({ secret: 'Electron event must not cross the bridge' }, 'suspend');
  receive({}, 'resume');
  receive({}, 'lock-screen');
  receive({}, { state: 'suspend' });
  expect(listener.mock.calls).toEqual([['suspend'], ['resume']]);
  dispose();
  expect(electron.ipcRenderer.removeListener).toHaveBeenCalledWith(
    channel,
    receive,
  );
  expect(api).not.toHaveProperty('ipcRenderer');
});
