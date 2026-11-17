import {
  BrowserWindow,
  ipcMain,
  shell,
  systemPreferences,
  type IpcMainInvokeEvent,
} from 'electron';

import { channels } from '../shared/api';
import {
  AudioAppend,
  AudioBegin,
  AudioCancel,
  AudioFinalize,
  AudioRead,
  DiagnosticEvent,
  Id,
  PreferencesPatch,
  RecordingUpdate,
  StorageTarget,
  fail,
  ok,
  parse,
  type Result,
} from '../shared/contracts';
import { errorDetails, type DiagnosticLog } from './diagnostics';
import { CatchStore, StorageError } from './storage/store';
import { isTrustedRendererUrl } from './security';

function isTrustedSender(
  event: IpcMainInvokeEvent,
  rendererEntryUrl: string,
): boolean {
  const window = BrowserWindow.fromWebContents(event.sender);
  const frame = event.senderFrame;
  return (
    window !== null &&
    frame !== null &&
    frame === event.sender.mainFrame &&
    isTrustedRendererUrl(frame.url, rendererEntryUrl)
  );
}

function errorResult(
  error: unknown,
  channel: string,
  log: DiagnosticLog,
): Result<never> {
  log({
    event: 'ipc.failed',
    // Channels are "area:action"; log tokens allow only letters, digits, _ . -
    details: { channel: channel.replace(':', '.'), ...errorDetails(error) },
  });
  if (error instanceof StorageError) return fail(error.code, error.message);
  return fail('INTERNAL', 'The request could not be completed.');
}

function protectedHandler<TInput, TOutput>(
  schema: { safeParse(input: unknown): { success: boolean } },
  handler: (input: TInput) => Promise<TOutput>,
  rendererEntryUrl: string,
) {
  return async (
    event: IpcMainInvokeEvent,
    input: unknown,
  ): Promise<Result<TOutput>> => {
    if (!isTrustedSender(event, rendererEntryUrl))
      return fail('INVALID_INPUT', 'Untrusted request.');
    const valid = parse(schema as never, input);
    if (!valid.ok) return valid;
    return ok(await handler(valid.value as TInput));
  };
}

function protectedRead<TOutput>(
  handler: () => Promise<TOutput>,
  rendererEntryUrl: string,
) {
  return async (event: IpcMainInvokeEvent): Promise<Result<TOutput>> => {
    if (!isTrustedSender(event, rendererEntryUrl))
      return fail('INVALID_INPUT', 'Untrusted request.');
    return ok(await handler());
  };
}

export function registerIpc(
  store: CatchStore,
  rendererEntryUrl: string,
  log: DiagnosticLog,
): void {
  // A thrown error is logged with its channel and becomes a safe failure, so
  // no handler rejects across IPC.
  const handle = (
    channel: string,
    listener: (
      event: IpcMainInvokeEvent,
      input?: unknown,
    ) => Promise<Result<unknown>>,
  ) =>
    ipcMain.handle(channel, (event, input: unknown) =>
      listener(event, input).catch((error: unknown) =>
        errorResult(error, channel, log),
      ),
    );

  handle(
    channels.listRecordings,
    protectedRead(() => store.listRecordings(), rendererEntryUrl),
  );
  handle(
    channels.getRecording,
    protectedHandler(
      Id,
      async (id: string) => {
        const recording = await store.getRecording(id);
        if (!recording)
          throw new StorageError('NOT_FOUND', 'Recording not found.');
        return recording;
      },
      rendererEntryUrl,
    ),
  );
  handle(
    channels.updateRecording,
    protectedHandler(
      RecordingUpdate,
      (input: Parameters<CatchStore['updateRecording']>[0]) =>
        store.updateRecording(input),
      rendererEntryUrl,
    ),
  );
  handle(
    channels.deleteRecording,
    protectedHandler(
      Id,
      (id: string) => store.deleteRecording(id),
      rendererEntryUrl,
    ),
  );

  handle(
    channels.beginAudio,
    protectedHandler(
      AudioBegin,
      (input: Parameters<CatchStore['beginAudio']>[0]) =>
        store.beginAudio(input),
      rendererEntryUrl,
    ),
  );
  handle(
    channels.appendAudio,
    protectedHandler(
      AudioAppend,
      (input: Parameters<CatchStore['appendAudio']>[0]) =>
        store.appendAudio(input),
      rendererEntryUrl,
    ),
  );
  handle(
    channels.finalizeAudio,
    protectedHandler(
      AudioFinalize,
      (input: Parameters<CatchStore['finalizeAudio']>[0]) =>
        store.finalizeAudio(input),
      rendererEntryUrl,
    ),
  );
  handle(
    channels.cancelAudio,
    protectedHandler(
      AudioCancel,
      (
        input: Parameters<CatchStore['cancelAudio']>[0] extends string
          ? { recordingId: string }
          : never,
      ) => store.cancelAudio(input.recordingId),
      rendererEntryUrl,
    ),
  );
  handle(
    channels.readAudio,
    protectedHandler(
      AudioRead,
      (input: Parameters<CatchStore['readAudio']>[0]) => store.readAudio(input),
      rendererEntryUrl,
    ),
  );

  handle(
    channels.getPreferences,
    protectedRead(() => store.getPreferences(), rendererEntryUrl),
  );
  handle(
    channels.setPreferences,
    protectedHandler(
      PreferencesPatch,
      (patch: Parameters<CatchStore['setPreferences']>[0]) =>
        store.setPreferences(patch),
      rendererEntryUrl,
    ),
  );
  handle(
    channels.getStorageInfo,
    protectedRead(async () => store.storageInfo(), rendererEntryUrl),
  );
  handle(
    channels.revealStorage,
    protectedHandler(
      StorageTarget,
      async (target: 'recordings' | 'database' | 'diagnostics') => {
        const paths = store.storageInfo();
        if (target === 'recordings') await shell.openPath(paths.recordings);
        else shell.showItemInFolder(paths[target]);
      },
      rendererEntryUrl,
    ),
  );
  handle(
    channels.requestMicrophoneAccess,
    protectedRead(async () => {
      if (process.platform !== 'darwin') return true;
      const status = systemPreferences.getMediaAccessStatus('microphone');
      if (status === 'granted') return true;
      if (status === 'denied' || status === 'restricted') return false;
      return systemPreferences.askForMediaAccess('microphone');
    }, rendererEntryUrl),
  );

  ipcMain.on(channels.logDiagnostic, (event, input: unknown) => {
    if (!isTrustedSender(event as IpcMainInvokeEvent, rendererEntryUrl)) return;
    const valid = parse(DiagnosticEvent, input);
    if (valid.ok) log(valid.value);
  });
}
