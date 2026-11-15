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

## Project Description

It's easy to miss deadlines while listening and taking notes. Catch records
with permission, transcribes locally, and suggests tasks. Lecture content stays
on your computer, with no telemetry or analytics. See the
[privacy policy](docs/privacy-policy.md).

## Proof of Concept Scope

Record a short lecture, get a transcript, accept a suggested task, and reopen
both after restarting Catch.

Start, Stop, and Cancel control recording. A timer and microphone meter show
capture activity. Catch has optional live captions, model download progress,
and WebGPU and WASM backends. Add or dismiss tasks and deadlines; accepted tasks go
in SQLite with the recording, and audio stays in local files.

### 195A goals and current status

Our goals come from
[Report 1, section 3.4 (October 16, 2026)](https://docs.google.com/document/d/1vZO1-opLvB7Vu0ujaCwc2NzloWcOAGLLoqUZnzK4rNg/edit).

1. Partly done: local transcription; goal of 95% accuracy within one second.
2. Partly done: task suggestions; goal of 90% accuracy across a 75-minute lecture.
3. Done: recording permission, a visible indicator, and live status for screen readers.
4. Not done: flag and revisit lecture timestamps.

## Status and known limitations

Short runs tested transcription and task saving. Accuracy, latency, and lecture
length targets still need testing. The report leaves accuracy measures, timing,
and "at least 4GB" undefined; minimum hardware needs are unknown.

Still to do: edit saved transcripts and tasks, complete tasks, delete recordings,
recover from crashes, and process long lectures without decoding everything at
once. Google export, search, MCP access, and custom dictionaries are also pending.
Transcription already returns timed segments.

Short macOS and Fedora checks are documented. Packaging does not show that an
installer is signed, notarized, or tested. The full workflow needs testing on
macOS, Windows, and Linux.

Unaccepted suggestions disappear on close. My notebook's sample content, editable
notes, and manual to-dos use renderer `localStorage`, separate from recording tasks.
Browser previews without `window.api` lose recordings on reload; Electron saves them.

## System Architecture

```mermaid
flowchart LR
  MIC[Microphone after consent] --> UI[React recording workspace]
  UI <--> WHISPER[Local Whisper worker]
  UI <--> TASKS[Local task-model worker]
  UI <--> BRIDGE[Typed window.api preload bridge]
  BRIDGE <--> MAIN[Electron main: validated IPC]
  MAIN <--> DB[(SQLite: transcript, accepted tasks, settings)]
  MAIN <--> AUDIO[(Local audio files)]
  UI --> NOTEBOOK[Separate notebook: localStorage]
```

`MediaRecorder` sends chunks through preload to main; Whisper gets PCM for live
captions. Stop starts final transcription and task scanning. Add saves through
the same bridge. Main checks IPC payloads and senders. The renderer gets named
methods, without Node or raw IPC access. Catch has no application server or HTTP API.

```text
src/
  main.ts, main/      Electron lifecycle, security, IPC, SQLite and audio files
  preload.ts          Narrow renderer bridge
  renderer.tsx        React entry point
  app.tsx             Navigation, notebook, manual to-dos and settings
  workspace/          Consent, recording, transcript, suggestions and history UI
  audio/              Capture, decoding and segmentation
  transcription/      Whisper worker, model selection and live captions
  tasks/              Task-model worker, extraction, deadlines and fixtures
  shared/             Typed contracts, API channels and mocks
  components/ui/      shadcn/Base UI components
docs/                 Setup, architecture, privacy, demo and evidence
forge.config.mts      Packaging and Electron security fuses
vite.*.config.mts     Main, preload and renderer builds
```

See [storage and IPC](docs/storage.md) and
[task suggestions](docs/task-suggestions.md) for details.

## Prerequisites

- Git, Node.js 24 (matching [`.nvmrc`](.nvmrc) and CI), and bundled npm.
  Node.js 22.12 or newer is accepted.
- A graphical macOS, Windows, or Linux desktop, microphone, and OS permission.
- Internet for setup. No account, API key, paid service, `.env` file, or
  user-defined environment variable is needed.

See [model downloads and offline use](docs/transcription.md#offline-use) for first use.

## Installation

1. Clone and enter the repository:

   ```bash
   git clone https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed.git catch
   cd catch
   ```

2. Select Node.js 24. With `nvm`:

   ```bash
   nvm install
   nvm use
   ```

   Without `nvm`, install Node.js 24 and check `node --version`.

3. Install the locked dependencies:

   ```bash
   npm ci
   ```

Build a local app bundle for your OS:

```bash
npm run package
```

The bundle goes in `out/`. `npm run make` uses your platform's configured maker
and writes to `out/make/`. See the
[installation guide](docs/installation.md#package-versus-installer) for platform tools.

## Running the PoC

From the repository root:

```bash
npm start
```

1. Accept **Before you record** on first launch. The recorder should stay idle.
2. Enter `Synthetic algorithms demo` as the title. Use invented speech for
   these checks, with permission from anyone who could be captured.
3. Choose **Start recording**, confirm professor permission for this lecture,
   and grant OS microphone access if prompted. Read slowly, with short pauses:

   > Today we compared linear search and binary search. Linear search checks
   > items one at a time. Binary search repeatedly halves a sorted list. Read
   > chapter three. Submit the chapter three summary by November twentieth.

4. Watch the timer and microphone meter. Wait for models to load. Live results
   depend on your device; CPU-only task extraction runs after Stop.
5. Choose **Stop**. The OS microphone indicator should turn off. Compare the
   transcript with the script, add correct suggestions, and dismiss mistakes.
   Added items should appear in Tasks. Wait for processing and saving to finish.
6. Quit, run `npm start` again, and open the recording in **History**.
   Check that the transcript and accepted task are saved.
7. Optionally record again and choose **Cancel**. It should release the
   microphone and leave History unchanged.

## Testing

Run from the repository root:

```bash
npm test
npm run typecheck
npm run lint
npm run package
```

Vitest tests audio, segmentation, model routing, dates, the workspace, IPC, and
storage with mocked devices and models. It uses temporary data. Log manual
results with the machine, OS, model, backend, clip length, cache, and network
conditions in [verification](docs/verification.md). Repeat setup and checks from a clean
checkout before tagging.

Ubuntu [CI](.github/workflows/ci.yml) installs, tests, typechecks, and packages.
Lint runs locally. The [contributor workflow](docs/contributing.md) calls for
focused PRs, one owner and reviewer, and work balanced by effort. Use `Part of #15`.

## Demo

Captured November 15, 2026, from `main` at `8f1f480` with an isolated
`Demo student` profile. Generated speech supplied the audio; Whisper, task
extraction, and local storage ran for real.

[Watch the two-minute desktop demo](docs/demo/main-workflow.mp4). The silent
video shows recording, transcription, task saving, and a labeled cut to the
saved results after restarting Catch. The GIF below is a screenshot montage.

![Catch walkthrough, captured November 15, 2026](docs/demo/current-workspace.gif)

- [Recording consent](docs/screenshots/recording-consent.jpg)
- [Lecture permission](docs/screenshots/recording-permission.jpg)
- [Model settings](docs/screenshots/model-settings.jpg)
- [Recording workspace](docs/screenshots/recording-workspace.jpg)
- [Accepted task awaiting save](docs/screenshots/task-pending.jpg)
- [Saved tasks and playback](docs/screenshots/saved-tasks.jpg)
- [Reopened transcript and tasks](docs/screenshots/recording-result.jpg)
- [Notebook dashboard](docs/screenshots/notebook-dashboard.jpg)
- [Editable notebook session](docs/screenshots/session-editor.jpg)
- [Manual to-do list](docs/screenshots/todo-list.jpg)

See the [Whisper checks](docs/transcription.md#real-model-check) and
[task-model results](docs/task-suggestions.md#accuracy). A 36.5-second generated clip
produced all three intended tasks on WebGPU, plus false suggestions. The
CPU-only pass found two of the three.

TODO: Upload the video and submit its accessible link on Canvas with the
repository link. The [demo guide](docs/demo.md) has reproduction steps and
capture limitations.

## Technical Stack

- Desktop: [Electron](https://www.electronjs.org/docs/latest/tutorial/tutorial-preload)
  44, with a sandboxed renderer and a typed preload bridge.
- UI: [React](https://react.dev/learn) 19, TypeScript 6, Tailwind CSS 4,
  shadcn/Base UI, and lucide-react.
- Build: Electron Forge 8 and [Vite](https://vite.dev/guide/) 8.
- Speech and task inference:
  [Transformers.js](https://huggingface.co/docs/transformers.js) 4.3.1,
  ONNX Runtime, Whisper Base/Tiny English, and Qwen3-0.6B-ONNX in local workers.
- Storage: SQLite through `sql.js`, local audio files, `localStorage`, and zod
  for shared IPC checks.
- Quality: Vitest, Testing Library, happy-dom, oxlint, oxfmt, and GitHub Actions.

Speech defaults to `onnx-community/whisper-base.en` (roughly 80–210 MB by backend);
Settings also offers `onnx-community/whisper-tiny.en`. Tasks use
`onnx-community/Qwen3-0.6B-ONNX` (roughly 570 MB). Both download from Hugging Face
on first use, separately from `npm ci`; finish downloads before going offline.
Development and packaged apps have separate caches.

Exact dependencies are in [package.json](package.json) and
[package-lock.json](package-lock.json).

TODO: Record the team's approved license. [LICENSE](LICENSE) is currently empty.

## What's Next (195B)

1. Export dated tasks to Google Tasks or Google Calendar with opt-in, approved
   task metadata. Keep the local workflow.
2. Search lecture topics locally with at least 80% relevant results within
   five seconds.
3. Provide Windows, macOS, and Linux installers
   ([#14](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/14)).
   Electron Forge packaging and makers are already configured.
4. Provide an MCP server for external AI access to transcripts, with consent
   and access rules that keep transcripts on the device and students in control.
5. Support custom dictionaries with at least 80% accuracy for technical terms
   and names.

Natural-speech tests, classroom feedback, and reliability fixes will guide us.
