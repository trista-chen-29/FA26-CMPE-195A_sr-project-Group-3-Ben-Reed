# Catch

> A privacy-first desktop app that turns recorded lectures into local transcripts and actionable to-do lists.

## Team

| Name | GitHub | Email |
|------|--------|-------|
| Trista Chen | [@trista-chen-29](https://github.com/trista-chen-29) | trista.chen@sjsu.edu |
| Kevin Huang | [@NotMyPersonalAccount](https://github.com/NotMyPersonalAccount) | — |
| Emily Thach | [@codebyemily](https://github.com/codebyemily) | — |
| Wesley Wong | [@weslayer](https://github.com/weslayer) | — |

**Advisor:** Ben Reed

---

## Problem Statement

Students can miss assignments, deadlines, and instructions while trying to listen and take notes at the same time. Existing transcription products often depend on cloud processing, which creates privacy concerns for classroom recordings and may not turn a long transcript into a useful next-action list.

## Solution

Catch is an Electron app that records a permitted live lecture or meeting, transcribes the audio on the student's laptop, and extracts editable tasks and deadlines. Recordings, transcripts, task lists, and preferences stay in local application storage; no separate backend or user account is required.

### Key Features

- Start, stop, cancel, save, play, bookmark, and delete microphone recordings
- Generate a live transcript during recording and refine it from the complete audio afterward
- Generate to-do items live, rebuild them from a corrected transcript, and normalize spoken deadlines
- Edit task text and deadlines, add or delete tasks, and track completion
- Browse saved recording history with each transcript and task list kept together
- Run English Whisper transcription locally with WebGPU acceleration or a WASM fallback
- Store metadata in a local SQLite database and audio in the operating system's app-data directory
- Surface privacy details and diagnostic logs without writing transcript text to those logs

---

## Demo

Catch is a local desktop application and does not have a hosted web demo. A demo video will be added before the project presentation.

---

## Screenshots

| Feature | Screenshot |
|---------|------------|
| Recording, live transcript, and live tasks | Coming soon |
| Saved recording history and editable tasks | Coming soon |

---

## Tech Stack

| Category | Technology |
|----------|------------|
| Desktop framework | Electron 39, electron-vite |
| Frontend | React 19, TypeScript, Vite |
| Speech-to-text | `@huggingface/transformers`, `onnx-community/whisper-base.en` |
| Task extraction | Local TypeScript text-processing pipeline |
| Database | SQLite through `sql.js` |
| Testing | Vitest, Testing Library |
| Packaging | electron-builder |
| Backend / deployment | None; installable local desktop app |

---

## Getting Started

### Prerequisites

- Node.js 20 or newer
- npm
- A supported Windows, macOS, or Linux computer
- A microphone for live recording
- Internet access for the first speech-model download; the cached model can be reused offline

### Installation

```bash
git clone https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed.git
cd FA26-CMPE-195A_sr-project-Group-3-Ben-Reed
npm install
```

Catch does not require environment variables, a cloud account, or a database migration.

### Running Locally

```bash
npm run dev
```

Electron opens the app in a desktop window. On the first recording, allow microphone access and wait for the English Whisper model to download. Always obtain permission from instructors, classmates, and other participants before recording them.

### Running Tests

```bash
npm test
npm run typecheck
npm run build
```

To exercise the complete speech-to-task pipeline without a microphone on macOS:

```bash
say -f scripts/lecture.txt -o /tmp/lecture.aiff
afconvert -f WAVE -d LEI16@16000 -c 1 /tmp/lecture.aiff /tmp/lecture.wav
npm run check:pipeline -- /tmp/lecture.wav
```

On other platforms, pass any mono 16 kHz PCM WAV file to `npm run check:pipeline -- <path>`.

### Packaging

```bash
npm run package:mac
npm run package:win
npm run package:linux
```

Cross-platform installers are normally built on their target operating system.

---

## Local Application API

Catch has no HTTP API and sends no recording to a backend. The Electron preload bridge exposes a narrow typed API for:

- creating, listing, reading, updating, and deleting recordings;
- loading saved audio for playback;
- reading and writing local preferences;
- requesting microphone access;
- showing storage locations; and
- writing privacy-safe diagnostic events.

The bridge contract is defined in `src/shared/api.ts` and implemented through Electron IPC.

---

## Project Structure

```text
.
├── build/                         # Packaging resources and macOS entitlements
├── docs/                          # Project documentation and future screenshots
├── resources/                     # Runtime assets
├── scripts/                       # End-to-end speech-to-task verification harness
├── src/
│   ├── main/                      # Electron lifecycle, SQLite, files, IPC, diagnostics
│   ├── preload/                   # Typed, isolated renderer bridge
│   ├── renderer/                  # React UI, recorder, transcription worker
│   └── shared/                    # Types, deadlines, task extraction, audio segmentation
├── electron-builder.yml           # Installer configuration
├── electron.vite.config.ts        # Electron/Vite build configuration
├── package.json
└── README.md
```

Tests are colocated with the TypeScript modules they cover as `*.test.ts` and `*.test.tsx` files.

---

## Privacy and Consent

- Microphone access is requested only after the user starts a recording.
- Microphone tracks stop immediately after Stop or Cancel.
- Audio files are stored in Catch's operating-system application-data directory.
- Transcripts, tasks, settings, and recording metadata are stored in local `catch.sqlite` data.
- The speech model may be downloaded from Hugging Face, but recorded audio is not uploaded there.
- Deleting a session removes its audio, transcript, tasks, and database row.
- Diagnostic logs contain event metadata, not transcript text.

Users are responsible for obtaining consent and following their institution's recording policies and applicable law.

## Known Limitations

- Transcription is English-only and has no speaker identification.
- Task extraction is heuristic and may require editing.
- There is no cloud sync, account system, calendar integration, or automatic reminder service.
- Catch cannot recover a lecture unless recording was started while it occurred.
- Live transcription favors responsiveness; the final full-recording pass favors accuracy.

---

## Contributing

1. Create a feature branch (`git checkout -b feature/short-description`).
2. Commit the change with a clear, imperative message.
3. Push the branch and open a pull request for review.
4. Run tests, type checking, and a production build before merging.

### Branch Naming

- `feature/` — new features
- `fix/` — bug fixes
- `docs/` — documentation updates
- `refactor/` — internal restructuring

### Commit Messages

Use concise descriptions such as `Add recording search` or `Fix deadline parsing for weekdays`.

---

## Acknowledgments

- [Electron](https://www.electronjs.org/) and [React](https://react.dev/)
- [Transformers.js](https://huggingface.co/docs/transformers.js/) and the Whisper model family
- [sql.js](https://sql.js.org/) for local SQLite persistence

---

## License

License terms have not yet been selected. See [LICENSE](LICENSE).

---

*CMPE 195A/B - Senior Design Project | San José State University*
