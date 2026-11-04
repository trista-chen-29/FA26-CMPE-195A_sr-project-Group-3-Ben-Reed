# Catch architecture

Catch runs as an Electron desktop application with a React renderer, a narrow
preload bridge, local SQLite/audio storage in main, and Whisper inference in a
Web Worker. There is no Catch application server or HTTP API.

## Current data flow

```mermaid
flowchart LR
  USER[Student accepts disclosure and starts recording] --> MIC[Microphone]
  MIC --> REC[MediaRecorder audio chunks]
  MIC --> PCM[Mono PCM AudioWorklet]
  PCM --> LIVE[Silence-aware live captions]
  LIVE --> WORKER[Local Whisper Web Worker]
  REC --> API[Named window.api methods]
  API --> IPC[Main validates sender and payload]
  IPC --> AUDIO[(Local audio files)]
  IPC --> DB[(SQLite metadata, transcript, tasks, preferences)]
  AUDIO --> FULL[Stop: read saved audio and decode complete clip]
  FULL --> WORKER
  WORKER --> UI[Transcript in React workspace]
  UI --> API
  UI --> HISTORY[Saved recording history]
  NOTEBOOK[Separate notebook and manual to-dos] --> LS[(Renderer localStorage)]
```

### Process responsibilities

- `src/main.ts` opens `CatchStore` under Electron's `userData`, registers IPC
  and audio-only permission handlers, serves packaged assets from the isolated
  `app://catch` origin, creates the sandboxed window, acquires the
  single-instance lock, and prevents app suspension during capture.
- `src/main/ipc.ts` checks the sender's main frame and trusted renderer URL,
  validates inputs with shared zod schemas, and calls storage/OS operations.
- `src/preload.ts` exposes one named method per channel through
  `contextBridge`. It does not expose Node, raw `ipcRenderer`, or an arbitrary
  channel invocation method. See Electron's
  [contextBridge reference](https://www.electronjs.org/docs/latest/api/context-bridge).
- `src/main/storage/` owns generated IDs, local paths, ordered audio writes,
  revision-checked updates, and atomic SQLite export/replacement via `sql.js`.
  See [storage](storage.md) for schema and persistence details.
- `src/workspace/recording-workspace.tsx` loads saved preferences/history,
  gates Start on consent, coordinates capture and transcription, saves results,
  and offers Retry for failed transcription.
- `src/audio/` captures playable audio and incremental mono PCM, resamples
  audio, and finds silence-aware segment boundaries. Stop, Cancel, unmount,
  and failed starts release microphone resources.
- `src/transcription/` serializes worker inference, chooses WebGPU/WASM,
  reports model progress, and filters likely noise hallucinations. The worker
  downloads model assets and runs inference locally. See
  [transcription](transcription.md) for backend policy and measured evidence.

## Recording lifecycle

1. Accept the first-run disclosure without starting the microphone. The
   accepted preference is saved in SQLite. Obtain the instructor's permission
   before recording; the current app does not enforce a separate per-lecture
   confirmation.
2. Start explicitly requests microphone access. `MediaRecorder` emits playable
   chunks while the AudioWorklet supplies PCM for optional live captions.
3. `AudioUpload` calls `beginAudio`, then ordered `appendAudio` calls. Main
   appends to a generated `.partial` file and rejects sequence gaps. Each IPC
   payload is capped at 4 MiB; capture can continue during inference.
4. Stop releases the microphone. A clip shorter than one second or containing
   no detected speech is cancelled instead of saved. Otherwise,
   `finalizeAudio` checks the chunk count, renames the audio file, and creates
   a `processing` recording.
5. The renderer reads saved audio in ranges, assembles a Blob, and decodes the
   complete clip to mono 16 kHz PCM. Whisper uses 30-second inference windows
   with a 5-second stride. Whole-clip decoding still allocates the full PCM;
   this is not the bounded long-lecture path required by #5.
6. The final pass replaces live captions. Live text can fill in when that pass
   fails or is empty. The transcript/status is saved through
   `updateRecording`; a revision conflict is reloaded and retried once.
7. History reads SQLite recordings. Cancel discards the unfinished file.
   Startup recovery of interrupted files remains #10's work.

## Two separate workspaces

The notebook in `src/app.tsx` saves notes, manual to-dos, sessions, and the
editable workspace name under `catch-notebook-v1` in renderer `localStorage`.
Its initial lectures/tasks are labeled sample content. It is not the SQLite
recording task list and does not receive extracted tasks automatically.

Electron uses the real `window.api`. If it is absent (for example, a browser
preview), `src/workspace/preview-api.ts` supplies synthetic history and an
in-memory audio store. That fallback still uses a real microphone and local
Whisper; recordings disappear on reload. Only its consent/live-caption
preferences persist in preview `localStorage`. It is not durable recording
evidence.

## Remaining pilot and later work

Task extraction (#8), saved transcript/task editing (#12), complete history
playback/deletion controls (#11), private diagnostic persistence and recovery
(#10), and bounded long-lecture decoding (#5) remain open. Storage already has
task/update/delete APIs; their presence does not establish those UI workflows.
The diagnostics IPC validates events but does not write a diagnostic log yet.

P2 Google exports are not implemented. Future exports require an explicit
selection/approval of task metadata and must preserve the local core workflow.

## Repository map

- `src/renderer.tsx`, `src/app.tsx`: React entry, navigation, and notebook.
- `src/workspace/`: consent, recorder, audio upload, and saved history UI.
- `src/audio/`: microphone, AudioWorklet, decoder, segmentation, and tests.
- `src/transcription/`: Whisper client, worker, engine, captions, and tests.
- `src/main/`: storage, validated IPC, permissions, lifecycle helpers, and the
  packaged `app://catch` protocol.
- `src/shared/`: contracts, channel names, result/error shapes, and mocks.
- `src/components/ui/`: shadcn/Base UI components.
- `forge.config.mts`, `vite.*.config.mts`: host packaging and Vite build entries.

Upstream background: [React](https://react.dev/learn),
[Vite](https://vite.dev/guide/), and
[Transformers.js configuration](https://huggingface.co/docs/transformers.js/custom_usage).
