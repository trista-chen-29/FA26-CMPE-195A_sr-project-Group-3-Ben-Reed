import { contextBridge, ipcRenderer } from 'electron';

import { channels, type CatchApi } from './shared/api';

const api: CatchApi = {
  listRecordings: () => ipcRenderer.invoke(channels.listRecordings),
  getRecording: (id) => ipcRenderer.invoke(channels.getRecording, id),
  updateRecording: (input) =>
    ipcRenderer.invoke(channels.updateRecording, input),
  deleteRecording: (id) => ipcRenderer.invoke(channels.deleteRecording, id),
  beginAudio: (input) => ipcRenderer.invoke(channels.beginAudio, input),
  appendAudio: (input) => ipcRenderer.invoke(channels.appendAudio, input),
  finalizeAudio: (input) => ipcRenderer.invoke(channels.finalizeAudio, input),
  cancelAudio: (input) => ipcRenderer.invoke(channels.cancelAudio, input),
  readAudio: (input) => ipcRenderer.invoke(channels.readAudio, input),
  getPreferences: () => ipcRenderer.invoke(channels.getPreferences),
  setPreferences: (patch) => ipcRenderer.invoke(channels.setPreferences, patch),
  getStorageInfo: () => ipcRenderer.invoke(channels.getStorageInfo),
  revealStorage: (target) => ipcRenderer.invoke(channels.revealStorage, target),
  requestMicrophoneAccess: () =>
    ipcRenderer.invoke(channels.requestMicrophoneAccess),
  logDiagnostic: (event) => ipcRenderer.send(channels.logDiagnostic, event),
  onPowerStateChange: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, state: unknown) => {
      if (state === 'suspend' || state === 'resume') listener(state);
    };
    ipcRenderer.on(channels.onPowerStateChange, receive);
    return () =>
      ipcRenderer.removeListener(channels.onPowerStateChange, receive);
  },
};

contextBridge.exposeInMainWorld('api', api);
