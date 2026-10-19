# Catch architecture

The team's Fall 2026 report describes Catch as an on-device pipeline: laptop
microphone audio enters Catch, a local Whisper model produces a transcript, a
local task-extraction step produces action items, and future Google exports are
separate integrations. The rebuild keeps that privacy boundary while adapting
the diagram to Electron's renderer, preload, and main-process trust boundaries.

## Current rebuild

```mermaid
flowchart LR
  USER[Student] --> UI[React renderer]
  UI --> WORKSPACE[Recording workspace preview]
  WORKSPACE --> CONSENT[(Consent choice in localStorage)]
  WORKSPACE --> FIX[In-memory synthetic transcript, tasks, and history]
  UI --> NOTEBOOK[Notebook workspace]
  NOTEBOOK --> LS[(Notebook localStorage)]
  CONTRACTS[Zod contracts + CatchApi] --> MOCK[Mock API used by tests/previews]
  MOCK --> FIX
  MAIN[Electron main] --> WINDOW[BrowserWindow lifecycle]
  PRELOAD[Preload]:::empty

  classDef empty stroke-dasharray: 5 5;
```

What exists today:

- `src/app.tsx` provides navigation and opens the integrated recording
  workspace by default. It also implements the notebook, editable notes,
  search/filtering, manually managed to-dos, and settings.
- Notebook data is saved under `catch-notebook-v1` in renderer
  `localStorage`; initial content is synthetic and visibly identified.
- The recording workspace simulates recording states and displays synthetic
  transcript, task, and history fixtures. Those fixtures and simulated states
  remain in memory; only the consent choice is saved under
  `catch-workspace-consent-v1`.
- `src/shared/contracts.ts` and `src/shared/api.ts` define the data and channel
  contract. `src/shared/mock-api.ts` provides an in-memory implementation for
  tests and previews.
- `src/workspace/` contains the tested consent dialog and recording preview
  integrated from issue #2.
- `src/preload.ts` is still empty and `src/main.ts` currently owns only window
  lifecycle. There is no SQLite, audio-file, or Whisper implementation in the
  running app.

## Pilot architecture

```mermaid
flowchart LR
  USER[Student] --> CONSENT[Consent and professor-permission confirmation]
  CONSENT --> MIC[Microphone capture]

  subgraph RENDERER[Electron renderer]
    MIC --> CHUNKS[Bounded audio chunks]
    CHUNKS --> WORKER[Local Whisper Web Worker]
    WORKER --> TRANSCRIPT[Editable transcript]
    TRANSCRIPT --> EXTRACT[Local task extraction]
    EXTRACT --> TASKS[Editable tasks]
  end

  subgraph TRUST[Validated desktop boundary]
    API[Narrow window.api]
    IPC[Named, validated IPC channels]
    API --> IPC
  end

  subgraph MAIN[Electron main process]
    STORE[SQLite metadata]
    AUDIO[Local audio files]
    PREFS[Preferences and private diagnostics]
  end

  CHUNKS --> API
  TRANSCRIPT --> API
  TASKS --> API
  IPC --> STORE
  IPC --> AUDIO
  IPC --> PREFS
  STORE --> API
  AUDIO --> API

  TASKS -. future explicit opt-in metadata only .-> GOOGLE[Google Tasks / Calendar]
```

### Process responsibilities

- **Renderer:** accessible UI, microphone capture after consent, bounded audio
  segmentation, local Whisper worker, transcript/task editing, and displaying
  errors without putting lecture content in logs.
- **Preload:** the only renderer bridge. It will expose one named method per
  `CatchApi` channel through `contextBridge`; raw `ipcRenderer`, Node APIs, and
  arbitrary file paths must never be exposed.
- **Main process:** validates every IPC input, owns application data paths,
  streams audio to disk, updates SQLite atomically, reads audio in bounded
  ranges, handles OS microphone/storage operations, and deletes all data that
  belongs to a recording.
- **Worker:** downloads/loads the planned ONNX Whisper model, reuses its local
  cache, and performs inference without sending lecture content to a server.

### Data flow and ownership

1. A student confirms permission and accepts the recording disclosure.
2. The renderer requests microphone access only when recording starts.
3. Ordered chunks cross the typed API and are appended to a partial local file;
   the contracts cap each chunk at 4 MiB.
4. The local worker converts bounded audio segments to transcript segments.
5. Transcript and extracted tasks are saved through validated IPC. Students can
   correct both before relying on them.
6. History reads the local recording. Deletion must remove its audio,
   transcript, tasks, and database row and be safe to retry.
7. A future Google action may send only the task metadata the student selects.
   It is outside the pilot's core path and cannot silently upload audio or
   transcript content.

Steps 2-7 describe the approved design, not completed behavior. Their owning
issues are listed in [privacy, model, and limitations](privacy-model-and-limitations.md).

## Repository mapping

- `src/main.ts`: Electron lifecycle now; validated IPC and storage later.
- `src/preload.ts`: future narrow `window.api` implementation.
- `src/renderer.tsx` and `src/app.tsx`: renderer entry, navigation, and
  notebook UI.
- `src/workspace/`: integrated issue #2 consent and recording-workspace
  preview.
- `src/shared/`: contracts, channel names, result/error shapes, and mock API.
- `src/components/ui/`: reusable UI primitives.
- `forge.config.mts`: package makers, Vite entries, and Electron security fuses.

There is intentionally no HTTP API or Catch application server in this
architecture.
