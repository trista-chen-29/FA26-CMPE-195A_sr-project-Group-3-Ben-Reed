// The only surface preload exposes to the renderer, as window.api (#4).
// One method per IPC channel; raw ipcRenderer is never exposed. Request
// methods return Results; event subscriptions return their own disposer.
// Main validates request senders and payloads before acting on them.
import type {
  AudioAppend,
  AudioBegin,
  AudioCancel,
  AudioFinalize,
  AudioRead,
  DiagnosticEvent,
  Preferences,
  PreferencesPatch,
  Recording,
  RecordingSummary,
  RecordingUpdate,
  Result,
  StorageInfo,
  StorageTarget,
} from './contracts';

export type PowerState = 'suspend' | 'resume';

export interface CatchApi {
  listRecordings(): Promise<Result<RecordingSummary[]>>; // newest first
  getRecording(id: string): Promise<Result<Recording>>;
  updateRecording(input: RecordingUpdate): Promise<Result<Recording>>;
  // Removes audio, transcript, tasks and the row. Succeeds if already gone,
  // so a partially failed delete can be retried.
  deleteRecording(id: string): Promise<Result<void>>;

  // Opens a partial audio file; main generates the recording id.
  beginAudio(input: AudioBegin): Promise<Result<{ recordingId: string }>>;
  // seq must be exactly the next number; otherwise CONFLICT and nothing is
  // written. Await each append before sending the next.
  appendAudio(input: AudioAppend): Promise<Result<void>>;
  // Checks chunkCount, then creates the recording with status 'processing'.
  finalizeAudio(input: AudioFinalize): Promise<Result<Recording>>;
  // Deletes the partial file. Succeeds for unknown ids (racing Stop/Cancel).
  cancelAudio(input: AudioCancel): Promise<Result<void>>;
  // An empty array means end of file.
  readAudio(input: AudioRead): Promise<Result<Uint8Array>>;

  getPreferences(): Promise<Result<Preferences>>;
  setPreferences(patch: PreferencesPatch): Promise<Result<Preferences>>;
  getStorageInfo(): Promise<Result<StorageInfo>>;
  revealStorage(target: StorageTarget): Promise<Result<void>>;
  // Prompts on macOS; resolves true on platforms without an OS-level prompt.
  requestMicrophoneAccess(): Promise<Result<boolean>>;
  // Fire-and-forget (ipcRenderer.send); invalid events are dropped by main.
  logDiagnostic(event: DiagnosticEvent): void;
  // Main-originated power events only; dispose the listener on unmount.
  onPowerStateChange(listener: (state: PowerState) => void): () => void;
}

// Shared by preload and main; `satisfies` fails the build if a method has no
// channel or a channel has no method.
export const channels = {
  listRecordings: 'recordings:list',
  getRecording: 'recordings:get',
  updateRecording: 'recordings:update',
  deleteRecording: 'recordings:delete',
  beginAudio: 'audio:begin',
  appendAudio: 'audio:append',
  finalizeAudio: 'audio:finalize',
  cancelAudio: 'audio:cancel',
  readAudio: 'audio:read',
  getPreferences: 'preferences:get',
  setPreferences: 'preferences:set',
  getStorageInfo: 'storage:info',
  revealStorage: 'storage:reveal',
  requestMicrophoneAccess: 'microphone:request',
  logDiagnostic: 'diagnostics:log',
  onPowerStateChange: 'power:state-changed',
} as const satisfies Record<keyof CatchApi, string>;

declare global {
  interface Window {
    api: CatchApi;
  }
}
