import { EventEmitter } from 'node:events';
import type { PowerMonitor, WebContents } from 'electron';
import { expect, it, vi } from 'vitest';
import { channels } from '../shared/api';
import { watchPowerEvents } from './power-events';

it('forwards only power transitions to live trusted renderers and disposes listeners', () => {
  const monitor = new EventEmitter();
  const target = (url: string, destroyed = false) => ({
    getURL: () => url,
    isDestroyed: () => destroyed,
    send: vi.fn(),
  });
  const trusted = target('app://catch/index.html');
  const other = target('https://untrusted.example');
  const gone = target('app://catch/index.html', true);
  const dispose = watchPowerEvents(
    monitor as unknown as PowerMonitor,
    () => [trusted, other, gone] as unknown as WebContents[],
    'app://catch/index.html',
  );
  monitor.emit('lock-screen');
  monitor.emit('unlock-screen');
  expect(trusted.send).not.toHaveBeenCalled();
  monitor.emit('suspend');
  monitor.emit('resume');
  expect(trusted.send.mock.calls).toEqual([
    [channels.onPowerStateChange, 'suspend'],
    [channels.onPowerStateChange, 'resume'],
  ]);
  expect(other.send).not.toHaveBeenCalled();
  expect(gone.send).not.toHaveBeenCalled();
  dispose();
  monitor.emit('suspend');
  expect(trusted.send).toHaveBeenCalledTimes(2);
  expect(monitor.listenerCount('suspend')).toBe(0);
  expect(monitor.listenerCount('resume')).toBe(0);
});
