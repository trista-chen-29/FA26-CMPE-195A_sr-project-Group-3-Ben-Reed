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

Students can miss assignment details while balancing listening and note-taking,
and cloud recording tools can raise privacy concerns for classroom content.
Catch is a privacy-first desktop app that records with permission, transcribes
on-device, and suggests tasks and deadlines for students to review and save.
Lecture audio, transcripts, and tasks stay on the student's computer.

## Proof of Concept Scope

The PoC focuses on connecting microphone capture, local speech and task models,
and durable storage in one desktop workflow. Its checkable goal is: record a
short synthetic lecture after consent, produce a local transcript, add a
suggested task, and reopen the saved transcript and task after restarting Catch.

The current implementation includes:

- Explicit Start, Stop, and Cancel controls, a timer, and a microphone meter.
- A first-run disclosure and professor-permission confirmation before every
  recording. Accepting the disclosure alone does not start the microphone.
- Local Whisper transcription, optional live captions, model download progress,
  cached models, and WebGPU/WASM execution paths.
- Local task suggestions with deadlines, **Add**/**Dismiss** controls, and saved
  accepted tasks attached to their recording. Unaccepted suggestions are kept
  only for the current app session.
- Local audio files and SQLite recordings, transcripts, tasks, and preferences
  accessed through validated IPC.

Prior short real-model measurements and their limitations are linked under
[Demo](#demo). They do not establish the report's accuracy, latency, or
long-lecture targets.
Saved transcript/task editing, recording deletion controls, crash recovery,
bounded long-lecture decoding, and verified 75-minute operation remain open.
Three-platform installer verification is also incomplete; the report places
installers in [195B](#whats-next-195b).

**My notebook** contains separate notes and manual to-dos stored in renderer
`localStorage`. Its sample content and editable notes are not tasks extracted
from recordings.

### 195A goals and current status

The semester goals follow
[Report 1, section 3.4 (October 16, 2026)](https://docs.google.com/document/d/1vZO1-opLvB7Vu0ujaCwc2NzloWcOAGLLoqUZnzK4rNg/edit).
Features already implemented contribute toward these goals; numeric targets
remain unverified until supported by representative measurements.

1. **Transcription:** achieve 95% accuracy with results within one second,
   under the report's "at least 4GB" condition. Local Whisper transcription and
   live captions are implemented; the full accuracy, latency, and hardware
   target has not been verified.
2. **Action items:** generate action items with 90% accuracy across a
   75-minute lecture. Local task suggestions, deadlines, and saving accepted
   tasks are implemented; the 90% target and full 75-minute workflow remain
   unverified.
3. **Recording permission and notice:** request permission and announce when
   recording begins. First-run disclosure, per-lecture professor-permission
   confirmation, a visible recording indicator, and a live status region for
   screen readers are implemented.
4. **Lecture timestamps:** let students flag and revisit lecture timestamps.
   Transcription returns timed segments, but user-created timestamp flags and
   controls to revisit those moments are not implemented.

The report does not define the accuracy metrics, latency measurement boundary,
or meaning of its 4GB condition. These need agreed definitions and hardware
checks before claiming the targets are met; 4GB is not a verified minimum
system requirement.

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

`MediaRecorder` audio chunks are written through the preload bridge to main;
the renderer also supplies PCM to the Whisper worker for live captions. After
Stop, Catch reads and decodes the saved clip for final transcription, then scans
the transcript with the task model. Choosing **Add** persists an accepted task
through the same validated storage boundary. Main checks IPC payloads and the
sender; the renderer receives named methods rather than Node or raw IPC access.
There is no Catch application server or HTTP API.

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

See [storage and IPC](docs/storage.md), [transcription](docs/transcription.md),
and [task suggestions](docs/task-suggestions.md) for implementation details.
The [architecture guide](docs/architecture.md) provides additional background;
its remaining-work list predates task suggestions and per-lecture consent.

## Prerequisites

- Git and npm. npm is included with Node.js.
- Node.js 24, selected by [`.nvmrc`](.nvmrc). The package engine accepts Node.js
  22.12 or newer; use Node.js 24 to match CI and the documented setup.
- A desktop with a graphical session on macOS, Windows, or Linux, plus a
  microphone and OS microphone permission for the recording walkthrough.
- Internet access for dependency installation and the first model downloads.
  No Catch account, API key, paid service, or user-defined environment variable
  is required.

The default speech model is `onnx-community/whisper-base.en` (roughly 80–210 MB
depending on backend); Settings also supports `onnx-community/whisper-tiny.en`.
Task suggestions use `onnx-community/Qwen3-0.6B-ONNX` (roughly 570 MB). Models
download from Hugging Face when first loaded by the app, separately from
`npm ci`. Allow both downloads to finish before testing cached offline use.
Development and packaged apps have separate model caches. See
[model download and cache behavior](docs/transcription.md#offline-use) and
[task-model behavior](docs/task-suggestions.md#pipeline).

Hardware minimums are not established. Short macOS and Fedora checks are
documented, but complete macOS, Windows, and Linux installer/core-workflow
verification is still pending. See [platform evidence and installation
limitations](docs/installation.md#current-platform-evidence).

## Installation

1. Clone the repository and enter it:

   ```bash
   git clone https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed.git catch
   cd catch
   ```

2. Select Node.js 24 with your version manager. If you use `nvm`:

   ```bash
   nvm install
   nvm use
   ```

   Without `nvm`, install Node.js 24 and check `node --version` before continuing.

3. Install the locked dependencies:

   ```bash
   npm ci
   ```

   [`npm ci`](https://docs.npmjs.com/cli/v11/commands/npm-ci/) uses the committed
   lockfile and does not update dependency versions. No `.env` file is needed.

For a local executable bundle for the host OS:

```bash
npm run package
```

The bundle is written to `out/`. Per the
[Electron Forge build commands](https://www.electronforge.io/cli#build-commands),
packaging and making distributable artifacts are different steps. The separate
`npm run make` command uses the configured host-platform maker and writes to
`out/make/`; platform tools and release limitations are described in the
[installation guide](docs/installation.md#package-versus-installer). A successful
package build does not establish a signed, notarized, or tested installer.

## Running the PoC

From the repository root:

```bash
npm start
```

Use the Electron window for durable storage. Browser previews without
`window.api` use in-memory recordings that disappear on reload.

1. Review and accept **Before you record** on first launch. Confirm the recorder
   remains idle; disclosure acceptance does not start capture.
2. Enter a lecture title such as `Synthetic algorithms demo`. Use only invented
   speech for this check, with permission from anyone who could be captured.
3. Choose **Start recording**, confirm professor permission in the per-lecture
   dialog, and grant OS microphone access if prompted. Read this invented script
   clearly, leaving short pauses:

   > Today we compared linear search and binary search. Linear search checks
   > items one at a time. Binary search repeatedly halves a sorted list. Read
   > chapter three. Submit the chapter three summary by November twentieth.

4. Show the timer and microphone level. Allow the initial model downloads to
   finish; live captions and task suggestions depend on device capability.
   CPU-only task extraction waits until after Stop.
5. Choose **Stop**. Check that the OS microphone indicator turns off, and wait
   for the final transcript and task scan. Compare the result with the script;
   models may miss words or suggest false tasks. Choose **Add** for a correct
   suggestion and confirm it appears in the saved Tasks list. Dismiss incorrect
   suggestions. Wait for processing and saving to finish before quitting.
6. Quit Catch, run `npm start` again, and choose the recording in **History**.
   Check that its transcript and accepted task remain. Suggestions that were
   never added do not persist. Record the actual result and any discrepancy.
7. Optionally start another synthetic recording and choose **Cancel**. Check
   that it adds no History entry and releases the microphone.

Transcript/task editing and task completion controls for saved recordings are
not implemented yet. Notebook editing is a separate workflow. This walkthrough
is a verification procedure, not a claim that a new run has passed.

## Testing

Run the existing automated checks from the repository root:

```bash
npm test
npm run typecheck
npm run lint
npm run package
```

Vitest covers synthetic audio/segmentation, worker and model routing, task and
deadline logic, React workspace behavior, IPC validation, and local storage.
Device/model boundaries are mocked; storage tests use temporary local data.
These tests do not request a microphone or download/run the real models.
Passing them does not measure model accuracy or prove 75-minute behavior.

Use the [walkthrough above](#running-the-poc) for consent, real transcription,
task acceptance, microphone release, and restart checks. Record the OS,
hardware, model/backend, clip duration, cache/network conditions, and actual
outcomes with synthetic content. The [verification log](docs/verification.md)
records previous checks with their dates and limitations; the
[installation guide](docs/installation.md#fresh-clone-validation-procedure)
describes clean setup and platform verification. Repeat install/check commands
from a clean checkout before tagging the final submission.

GitHub Actions runs `npm ci`, tests, typecheck, and packaging on Ubuntu in the
[`check` job](.github/workflows/ci.yml). Lint is a separate local check. Follow
[AGENTS.md](AGENTS.md) and the [contributor workflow](docs/contributing.md): one
owner and reviewer per issue, a focused PR with verification evidence, and effort
balanced by difficulty rather than ticket count. Use `Part of #15` for README
work while other documentation/demo acceptance criteria remain open.

## Demo

The existing walkthrough GIF and screenshots were captured **November 4, 2026**
with an isolated `Demo student` profile. The active recording frame used
Chromium's fake media device. They show the UI at that time, contain no real
lecture or student content, and do not demonstrate the full speech-to-task flow.

![Catch UI walkthrough, captured November 4, 2026](docs/demo/current-workspace.gif)

- [Recording consent](docs/screenshots/recording-consent.jpg)
- [Recording workspace](docs/screenshots/recording-workspace.jpg)
- [Notebook dashboard](docs/screenshots/notebook-dashboard.jpg)
- [Editable notebook session](docs/screenshots/session-editor.jpg)
- [Manual to-do list](docs/screenshots/todo-list.jpg)

Previously recorded technical evidence:

- [Local Whisper, offline cache, WebGPU/WASM, and model-switch checks](docs/transcription.md#real-model-check).
- [Task-model accuracy and integrated synthetic Linux check](docs/task-suggestions.md#accuracy).
  A 36.5-second synthetic clip produced all three intended tasks on WebGPU,
  along with false suggestions; the CPU-only pass found two of the three.
  These are prior measurements on the documented hardware, not classroom
  accuracy claims.
- [Dated install/build and UI verification](docs/verification.md).

**Submission video:** a video link has not yet been added. Capture the current
[PoC walkthrough](#running-the-poc), link the video here, and submit that same
link on Canvas with the repository link. The [earlier demo guide](docs/demo.md)
records the older walkthrough and remaining full-pilot demo requirements.

## Technical Stack

- Desktop: [Electron](https://www.electronjs.org/docs/latest/tutorial/tutorial-preload)
  44, with a sandboxed renderer and a typed preload bridge.
- UI: [React](https://react.dev/learn) 19, TypeScript 6, Tailwind CSS 4,
  shadcn/Base UI, and lucide-react.
- Build: Electron Forge 8 and [Vite](https://vite.dev/guide/) 8.
- Speech and task inference:
  [Transformers.js](https://huggingface.co/docs/transformers.js) 4.3.1,
  ONNX Runtime, Whisper Base/Tiny English, and Qwen3-0.6B-ONNX in local workers.
- Storage: SQLite through `sql.js`, local audio files, and separate notebook
  `localStorage`; zod validates shared IPC payloads.
- Quality: Vitest, Testing Library, happy-dom, oxlint, oxfmt, and GitHub Actions.

Exact dependencies are in [package.json](package.json) and
[package-lock.json](package-lock.json). Catch has no telemetry or analytics and
does not send lecture content to a server. See the [privacy policy](docs/privacy-policy.md)
for storage, retention, deletion limitations, and framework download behavior.

License: the team has not yet recorded an approved license decision. The current
[LICENSE](LICENSE) file is empty and does not grant a project license.

## What's Next (195B)

Following Report 1, section 3.4, Semester 2 has five goals:

1. **Dated task export:** create dated tasks in Google Tasks or Google Calendar
   from detected action items. Export is not implemented. It must be opt-in,
   send only explicitly approved task metadata, and preserve the local core
   workflow.
2. **Topic search:** provide at least 80% relevant results within five seconds.
   Local transcript search and its relevance/latency evaluation are not
   implemented.
3. **Cross-platform installers:** provide installers for Windows, macOS, and
   Linux. Electron Forge packaging and maker configuration already exist;
   complete installer and core-workflow verification across all three systems
   remains open in
   [#14](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/14).
   Existing packaging work is progress toward this 195B deliverable.
4. **MCP access:** provide an MCP server for external AI access to transcripts.
   This is not implemented. Its access and consent design must preserve
   on-device transcript handling and student control.
5. **Custom dictionaries:** support technical terms and names with at least
   80% accuracy. Custom dictionaries and evaluation against that target are
   not implemented.

The semester placement above follows the report. Features completed earlier
still count toward their corresponding goals. Natural-speech evaluation,
classroom feedback, and reliability fixes will guide further work; current
measurements and limitations remain documented under [Testing](#testing) and
[Demo](#demo).
