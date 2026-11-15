# Catch

A privacy-first desktop app that records lectures, transcribes them on-device,
and helps students keep track of what comes next.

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

Students can miss assignment details and important context while balancing
listening, note-taking, and other responsibilities during a lecture. Cloud
recording tools can also create privacy concerns for classroom content.

## Solution

Catch is a local-first Electron application. The current app records audio
after explicit consent, saves it on the device, and uses a local Whisper model
for live and final transcription. The pilot goal is to turn that transcript
into an editable, saved task list that students can verify before relying on.

### Key Features

- Intentional recording with consent, a timer, level meter, Stop, and Cancel.
- On-device Whisper transcription with WebGPU and multi-threaded WASM paths.
- Local SQLite metadata and audio-file storage behind validated IPC.
- Saved recording history plus a separate notebook and manual to-do workspace.
- No Catch server, telemetry, analytics, or upload of lecture content.

---

## Demo

See the [demo guide](docs/demo.md) for a synthetic-content walkthrough and the
remaining pilot-demo limitations.

[Watch the two-minute desktop demo](docs/demo/main-workflow.mp4). It uses
generated audio as a test input with real local models and storage, and labels
the cut to the app after a full restart.

![Current Catch walkthrough](docs/demo/current-workspace.gif)

**Live Demo:** Not deployed. Catch runs as a local desktop application.

---

## Screenshots

| Feature                       | Screenshot                                                       |
| ----------------------------- | ---------------------------------------------------------------- |
| Recording consent             | ![Recording consent](docs/screenshots/recording-consent.jpg)     |
| Lecture permission            | ![Lecture permission](docs/screenshots/recording-permission.jpg) |
| Local model choices           | ![Model choices](docs/screenshots/model-settings.jpg)            |
| Active recording              | ![Recording workspace](docs/screenshots/recording-workspace.jpg) |
| Reopened transcript and tasks | ![Saved results](docs/screenshots/recording-result.jpg)          |
| Notebook                      | ![Notebook dashboard](docs/screenshots/notebook-dashboard.jpg)   |
| Editable session              | ![Editable session](docs/screenshots/session-editor.jpg)         |
| Manual to-do list             | ![To-do list](docs/screenshots/todo-list.jpg)                    |

Recaptured November 15, 2026, from fetched `main` at `8f1f480` with an isolated
`Demo student` profile. A generated-speech test `MediaStream` supplied the audio;
Whisper, task extraction, IPC, and SQLite storage ran for real. The notebook
screens show separate manual notes and to-dos. No real lecture or microphone
content appears in these assets. See the [capture method and limitations](docs/demo.md).

---

## Tech Stack

| Category           | Technology                                        |
| ------------------ | ------------------------------------------------- |
| Desktop / frontend | Electron, React, TypeScript, Tailwind CSS, shadcn |
| Build              | Electron Forge and Vite                           |
| Local data         | SQLite through `sql.js` and local audio files     |
| Transcription      | Transformers.js and `whisper-base.en`             |
| Validation         | zod schemas and a typed preload/IPC boundary      |
| Quality            | Vitest, Testing Library, oxlint, and oxfmt        |

Exact versions are recorded in `package.json` and `package-lock.json`. See the
[architecture guide](docs/architecture.md) for the process and data flow.

---

## Privacy

Catch keeps lecture audio, transcripts and tasks on your computer and asks you
to confirm your professor's permission before every recording. See the
[privacy policy](docs/privacy-policy.md) for what is stored, where, for how
long, and how to delete it.

---

## Getting Started

### Prerequisites

- Git
- Node.js 24 (pinned in `.nvmrc`; Node.js 22.12 or newer is accepted by the
  current package engine)
- npm

### Installation

```bash
git clone https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed.git catch
cd catch
nvm use
npm ci
```

See the [installation guide](docs/installation.md) for packaging and platform
limitations.

### Running Locally

```bash
npm start
```

Opening Catch does not start the microphone. Review the disclosure and obtain
permission before intentionally starting a recording.

### Running Tests

```bash
npm test
npm run typecheck
npm run lint
npm run package
```

`npm run package` creates an unpacked app for the host OS; it does not prove an
installer is signed, notarized, or verified on all supported platforms.

---

## API Reference

Catch has no HTTP API. `src/preload.ts` exposes a narrow typed `window.api`, and
Electron main validates the sender and every payload before accessing local
data.

| Area                | Methods                                                                  |
| ------------------- | ------------------------------------------------------------------------ |
| Recordings          | `listRecordings`, `getRecording`, `updateRecording`, `deleteRecording`   |
| Audio               | `beginAudio`, `appendAudio`, `finalizeAudio`, `cancelAudio`, `readAudio` |
| Preferences/storage | `getPreferences`, `setPreferences`, `getStorageInfo`, `revealStorage`    |
| OS / diagnostics    | `requestMicrophoneAccess`, `logDiagnostic`                               |

Contracts and channel names live in `src/shared/`. See
[local storage and IPC](docs/storage.md) for validation and persistence details.

---

## Project Structure

```text
src/
  main.ts, main/       Electron lifecycle, security, IPC, and local storage
  preload.ts           Narrow renderer bridge
  renderer.tsx         React entry point
  app.tsx              Navigation, notebook, and manual to-dos
  workspace/           Consent, recording, transcript, and history UI
  audio/               Capture, decoding, and segmentation
  transcription/       Local Whisper worker, client, and live captions
  shared/              Typed contracts, API channels, and mocks
  components/ui/       shadcn/Base UI components
docs/                  Setup, architecture, privacy, demo, and evidence
forge.config.mts       Electron packaging and security fuses
vite.*.config.mts      Main, preload, and renderer builds
```

---

## Contributing

Read [AGENTS.md](AGENTS.md) and the
[contributor guide](docs/contributing.md). Keep each pull request focused on one
issue or checklist section, use synthetic fixtures, and record the checks and
limitations reviewers need.

### Branch Naming

- `feature/` — new features
- `fix/` — bug fixes
- `docs/` — documentation updates
- `refactor/` — code refactoring

### Commit Messages

Use an imperative summary and reference the issue, for example:
`Add chunked audio persistence (#3)`.

---

## Acknowledgments

Thanks to SJSU CMPE 195A/B, advisor Ben Reed, and the open-source projects used
to build Catch.

---

## License

The team has not yet recorded an approved license decision. The current
`LICENSE` file is empty and does not grant a project license.

---

_CMPE 195A/B — Senior Design Project | San José State University_
