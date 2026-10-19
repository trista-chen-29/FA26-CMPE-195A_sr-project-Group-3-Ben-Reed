# Catch

A privacy-first desktop app that transcribes lectures into notes and actionable items.

## Team

| Name        | GitHub                                                           | Email                  |
| ----------- | ---------------------------------------------------------------- | ---------------------- |
| Trista Chen | [@trista-chen-29](https://github.com/trista-chen-29)             | trista.chen@sjsu.edu   |
| Kevin Huang | [@NotMyPersonalAccount](https://github.com/NotMyPersonalAccount) | kevin.huang02@sjsu.edu |
| Emily Thach | [@codebyemily](https://github.com/codebyemily)                   | emily.thach01@sjsu.edu |
| Wesley Wong | [@weslayer](https://github.com/weslayer)                         | wesley.wong@sjsu.edu   |

**Advisor:** [Ben Reed](mailto:ben.reed@sjsu.edu)

---

## Problem Statement

Students who balance classes, work, extracurricular activities, and job
searching can miss assignment instructions, deadlines, and important lecture
context while multitasking. Catch is intended to give those students a private,
reviewable record of a lecture without replacing the instructor, encouraging
recording without permission, or treating an automated transcript as an
authoritative course source.

## Solution

Catch is a privacy-first Electron desktop application that is being built to
record a lecture with explicit consent, transcribe it on the student's device,
and turn the transcript into an editable, saved to-do list. The current rebuild
contains an integrated recording-workspace preview and consent disclosure, the
notebook interface, shared typed contracts, and automated checks. The preview
uses synthetic in-memory lecture data; real recording, durable storage, local
Whisper, task extraction, playback/deletion, and installable releases remain
tracked in their linked issues.

### Key Features

- **Notebook workspace (available):** create and search sessions, edit and
  export notes, manage to-dos, and personalize the workspace. Preview data is
  synthetic and notebook changes are saved in renderer `localStorage`.
- **Recording workspace and consent preview (available):** the default view
  explains microphone use, local-first storage, the planned model download,
  and the unavailable deletion control. It can simulate recording states and
  display synthetic transcript, task, and history fixtures without using a
  microphone or model. Only the consent choice is persisted.
- **Typed desktop boundary (contracts available):** zod schemas and a narrow
  `CatchApi` define the future preload/IPC boundary. The actual bridge, SQLite,
  and audio-file storage belong to [#4](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/4).
- **Pilot target:** locally record at least 75 minutes, run
  `onnx-community/whisper-base.en` on-device, extract editable tasks, and reopen,
  play, and permanently delete a saved lecture. These are goals, not current
  capabilities.

---

## Demo

See the [current demo guide](docs/demo.md) for a synthetic-data walkthrough of
the recording preview and rebuilt notebook, plus the exact script for the final
pilot demo. The guide labels every step that is waiting on another open issue.

![Current Catch rebuild walkthrough](docs/demo/current-workspace.gif)

**Live Demo:** Not deployed. Catch is a local desktop application; run it with
`npm start`.

---

## Screenshots

| Feature             | Screenshot                                                       |
| ------------------- | ---------------------------------------------------------------- |
| Recording consent   | ![Recording consent](docs/screenshots/recording-consent.jpg)     |
| Recording workspace | ![Recording workspace](docs/screenshots/recording-workspace.jpg) |
| Notebook            | ![Notebook dashboard](docs/screenshots/notebook-dashboard.jpg)   |
| Editable session    | ![Editable session](docs/screenshots/session-editor.jpg)         |
| To-do list          | ![To-do list](docs/screenshots/todo-list.jpg)                    |

These screenshots were captured from the integrated rebuild on October 18,
2026, using the synthetic workspace name `Demo student` and sample lecture
content. The recording controls are a preview; they do not access a microphone
or run a transcription model.

---

## Tech Stack

| Category             | Technology                                                                                                                                                                                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop and frontend | Electron 44, React 19, TypeScript 6, Tailwind CSS 4, shadcn/Base UI                                                                                                                                                          |
| Build                | Electron Forge 8, Vite 8                                                                                                                                                                                                     |
| Contracts            | zod schemas and typed `CatchApi` IPC surface                                                                                                                                                                                 |
| Testing and quality  | Vitest, Testing Library, happy-dom, oxlint, oxfmt                                                                                                                                                                            |
| Current preview data | Renderer `localStorage` and in-memory synthetic fixtures                                                                                                                                                                     |
| Planned pilot data   | SQLite plus local audio/model files ([#4](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/4), [#5](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/5)) |

There is no Catch web backend and no HTTP API. See
[Architecture](docs/architecture.md) for current and planned process
boundaries.

### Architecture at a glance

Solid arrows show behavior present in the current rebuild. Dashed arrows show
the approved pilot direction owned by open issues.

```mermaid
flowchart LR
  MIC[Microphone after consent] -. issue 3 .-> UI[React renderer]
  UI --> WORKSPACE[Recording workspace preview]
  WORKSPACE --> CONSENT[(Consent choice in localStorage)]
  WORKSPACE --> FIXTURES[In-memory sample transcript, tasks, and history]
  UI --> NOTEBOOK[Notebook workspace]
  NOTEBOOK --> LS[(localStorage preview)]
  UI -. typed window.api / issue 4 .-> PRELOAD[Preload bridge]
  PRELOAD -. validated IPC .-> MAIN[Electron main process]
  MAIN -. issue 4 .-> DATA[(SQLite + local audio files)]
  UI -. issue 5 .-> WHISPER[Local Whisper worker]
  WHISPER -. transcript .-> TASKS[Local task extraction]
  TASKS -. editable transcript and tasks .-> UI
  TASKS -. explicit opt-in metadata only / P2 .-> GOOGLE[Google Tasks or Calendar]
```

---

## Getting Started

### Prerequisites

- Node.js 24 (pinned in `.nvmrc`; run `nvm use 24`)
- npm (included with Node.js) and Git

The current toolchain also supports Node.js 22.13.x and 26+, but not Node.js
23 or 25. The pinned version is the supported contributor default.

### Installation

```bash
# Clone the repository
git clone https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed.git catch
cd catch

# Install dependencies from the lockfile
npm ci
```

For platform evidence, packaging terminology, and fresh-clone steps, see the
[installation guide](docs/installation.md).

### Running Locally

```bash
# Development mode
npm run start

```

### Notebook UI preview

The app opens in the issue #2 recording workspace preview with shared sample
transcript, tasks and history, and first-run recording consent. The minimum
supported desktop window is 720 × 600 pixels. See the
[workspace review checklist](docs/workspace-consent.md).

The Electron app includes a notebook dashboard with a sage and cream palette, lined paper, pastel course cards, and a sticky-note to-do list. Use `npm run start` to open it.

You can create sessions, edit and export notes, search and filter by course, add and complete to-dos, and personalize your workspace name in Settings. Notes and to-dos are saved in local browser storage on this device. The initial lectures and tasks are labeled sample content. Audio recording, transcription, and automatic task extraction are not connected yet.

Run `npm run typecheck` to check TypeScript and `npm run package` to create an
unpacked desktop application for the current operating system. `npm run make`
asks Electron Forge to create configured distributable artifacts; it is not a
claim that those artifacts are distribution-signed, notarized, or
independently smoke-tested.

### Running Tests

```bash
npm test            # Vitest: *.test.ts in node, *.test.tsx in happy-dom
npm run typecheck   # tsc --noEmit, includes tests
npm run lint        # oxlint and oxfmt checks
npm run package     # unpacked app bundle for this host OS
```

Tests need no microphone, Electron window or model download. Component tests can use `createMockApi()` from `src/shared/mock-api.ts` in place of `window.api`.

### Continuous Integration

`.github/workflows/ci.yml` runs `npm ci`, `npm test`, `npm run typecheck` and `npm run package` on pushes to `main` and on every pull request. Any failing step fails the run. To make it a merge gate, add the **`check`** status to `main`'s branch protection rules.

### Shared contracts

`src/shared/contracts.ts` defines recordings, tasks, preferences, diagnostics and transcription types as zod schemas; `src/shared/api.ts` defines `window.api` and its IPC channels. Main must validate every IPC payload with these schemas, and every API call resolves to `{ ok, value } | { ok, error: { code, message } }` rather than throwing.

---

## API Reference

<details>
<summary>Click to expand the typed desktop API</summary>

Catch does not expose HTTP endpoints. `src/shared/api.ts` defines one typed
method per future IPC channel, and `src/shared/contracts.ts` defines the zod
schemas used to validate data crossing from the renderer to the main process.

| Area                | `CatchApi` methods                                                                               | Status                                                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recordings          | `listRecordings`, `getRecording`, `updateRecording`, `deleteRecording`                           | Contract and mock only; implementation [#4](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/4)                                                                                             |
| Chunked audio       | `beginAudio`, `appendAudio`, `finalizeAudio`, `cancelAudio`, `readAudio`                         | Contract and mock only; implementation [#3](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/3), [#4](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/4) |
| Preferences/storage | `getPreferences`, `setPreferences`, `getStorageInfo`, `revealStorage`, `requestMicrophoneAccess` | Contract and mock only; implementation [#4](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/4)                                                                                             |
| Private diagnostics | `logDiagnostic`                                                                                  | Contract only; implementation [#10](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/10)                                                                                                    |

The current `src/preload.ts` does not expose `window.api`, and `src/main.ts`
does not register these handlers yet. Main-process implementations must parse
every input and resolve to `Result<T>` rather than throwing across IPC.

</details>

---

## Project Structure

```
.
├── .github/workflows/ci.yml    # Tests, typecheck, and host packaging in CI
├── docs/                       # Installation, architecture, privacy, and demo evidence
├── src/
│   ├── app.tsx                 # Current workspace and notebook renderer
│   ├── components/ui/          # Shared React UI primitives
│   ├── main.ts                 # Electron lifecycle and window creation
│   ├── preload.ts              # Future narrow renderer bridge
│   ├── shared/                 # Contracts, typed API, and mock implementation
│   ├── styles/                 # Tailwind theme and application styles
│   └── workspace/              # Consent and synthetic recording-preview foundation
├── forge.config.mts            # Forge makers, Vite entries, and Electron fuses
├── package.json                # Commands and exact dependency ranges
└── README.md                   # Course overview and status
```

---

## Contributing

Read the [contributor workflow](docs/contributing.md) before starting. Each
child issue has one owner and a reviewer; several focused pull requests may
complete one issue, and contribution balance is evaluated by effort and
difficulty rather than ticket count.

1. Create a feature branch (`git checkout -b feature/amazing-feature`)
2. Commit your changes (`git commit -m 'Add amazing feature'`)
3. Push to the branch (`git push origin feature/amazing-feature`)
4. Open a Pull Request

### Branch Naming

- `feature/` - New features
- `fix/` - Bug fixes
- `docs/` - Documentation updates
- `refactor/` - Code refactoring

### Commit Messages

Use clear, descriptive commit messages:

- `Add user authentication endpoint`
- `Fix database connection timeout issue`
- `Update README with setup instructions`

Every pull request should identify its issue with `Closes #N` only when the PR
finishes all remaining acceptance criteria. Use `Part of #N` for a focused
slice, list the checks actually run, and record any OS, real-model, or
long-duration evidence that still needs another machine.

---

## Acknowledgments

- San José State University CMPE 195A/B and project advisor Ben Reed
- The students who shared the note-taking and lecture-review problems that
  informed the team report
- Electron, React, Vite, and the open-source libraries listed in `package.json`
- The planned [`onnx-community/whisper-base.en`](https://huggingface.co/onnx-community/whisper-base.en) ONNX model for local transcription

---

## License

The team has not selected a license yet. The current [LICENSE](LICENSE) file is
empty and does **not** grant permission to use, copy, modify, or distribute the
project. This section will be updated only after the team records an approved
license decision.

---

_CMPE 195A/B - Senior Design Project | San José State University_
