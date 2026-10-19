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

function errorResult(error: unknown): Result<never> {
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
    try {
      return ok(await handler(valid.value as TInput));
    } catch (error) {
      return errorResult(error);
    }
  };
}

function protectedRead<TOutput>(
  handler: () => Promise<TOutput>,
  rendererEntryUrl: string,
) {
  return async (event: IpcMainInvokeEvent): Promise<Result<TOutput>> => {
    if (!isTrustedSender(event, rendererEntryUrl))
      return fail('INVALID_INPUT', 'Untrusted request.');
    try {
      return ok(await handler());
    } catch (error) {
      return errorResult(error);
    }
  };
}

export function registerIpc(store: CatchStore, rendererEntryUrl: string): void {
  ipcMain.handle(
    channels.listRecordings,
    protectedRead(() => store.listRecordings(), rendererEntryUrl),
  );
  ipcMain.handle(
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
  ipcMain.handle(
    channels.updateRecording,
    protectedHandler(
      RecordingUpdate,
      (input: Parameters<CatchStore['updateRecording']>[0]) =>
        store.updateRecording(input),
      rendererEntryUrl,
    ),
  );
  ipcMain.handle(
    channels.deleteRecording,
    protectedHandler(
      Id,
      (id: string) => store.deleteRecording(id),
      rendererEntryUrl,
    ),
  );

  ipcMain.handle(
    channels.beginAudio,
    protectedHandler(
      AudioBegin,
      (input: Parameters<CatchStore['beginAudio']>[0]) =>
        store.beginAudio(input),
      rendererEntryUrl,
    ),
  );
  ipcMain.handle(
    channels.appendAudio,
    protectedHandler(
      AudioAppend,
      (input: Parameters<CatchStore['appendAudio']>[0]) =>
        store.appendAudio(input),
      rendererEntryUrl,
    ),
  );
  ipcMain.handle(
    channels.finalizeAudio,
    protectedHandler(
      AudioFinalize,
      (input: Parameters<CatchStore['finalizeAudio']>[0]) =>
        store.finalizeAudio(input),
      rendererEntryUrl,
    ),
  );
  ipcMain.handle(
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
  ipcMain.handle(
    channels.readAudio,
    protectedHandler(
      AudioRead,
      (input: Parameters<CatchStore['readAudio']>[0]) => store.readAudio(input),
      rendererEntryUrl,
    ),
  );

  ipcMain.handle(
    channels.getPreferences,
    protectedRead(() => store.getPreferences(), rendererEntryUrl),
  );
  ipcMain.handle(
    channels.setPreferences,
    protectedHandler(
      PreferencesPatch,
      (patch: Parameters<CatchStore['setPreferences']>[0]) =>
        store.setPreferences(patch),
      rendererEntryUrl,
    ),
  );
  ipcMain.handle(
    channels.getStorageInfo,
    protectedRead(async () => store.storageInfo(), rendererEntryUrl),
  );
  ipcMain.handle(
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
  ipcMain.handle(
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
    // #10 owns durable, sanitized diagnostic storage. Validate its eventual
    // renderer event boundary now rather than accepting arbitrary data later.
    parse(DiagnosticEvent, input);
  });
}
