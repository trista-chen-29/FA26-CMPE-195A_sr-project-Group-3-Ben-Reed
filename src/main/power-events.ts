import type { PowerMonitor, WebContents } from 'electron';
import { channels, type PowerState } from '../shared/api';
import { isTrustedRendererUrl } from './security';

// A lock or a dark screen can leave capture running normally. Only actual
// suspend/resume notifications interrupt a recording (#112).
export function watchPowerEvents(
  monitor: Pick<PowerMonitor, 'on' | 'removeListener'>,
  contents: () => WebContents[],
  rendererEntryUrl: string,
): () => void {
  const send = (state: PowerState) => {
    for (const target of contents()) {
      if (
        !target.isDestroyed() &&
        isTrustedRendererUrl(target.getURL(), rendererEntryUrl)
      )
        target.send(channels.onPowerStateChange, state);
    }
  };
  const suspend = () => send('suspend');
  // Also guard on resume in case the renderer was already frozen at suspend.
  const resume = () => send('resume');
  monitor.on('suspend', suspend);
  monitor.on('resume', resume);
  return () => {
    monitor.removeListener('suspend', suspend);
    monitor.removeListener('resume', resume);
  };
}
