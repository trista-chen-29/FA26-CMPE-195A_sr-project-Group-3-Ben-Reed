# Local storage and IPC

Catch stores pilot data only in Electron's `app.getPath('userData')` directory.
The renderer never supplies a filesystem path: main derives the following
locations from that root and exposes them only through `storage:info` and the
fixed-target `storage:reveal` API.

| Target        | Location relative to the app-data directory |
| ------------- | ------------------------------------------- |
| `database`    | `catch.sqlite`                              |
| `recordings`  | `recordings/`                               |
| `diagnostics` | `catch-diagnostics.log`                     |

## Schema version 1

`schema_version` contains the current schema version. Existing databases are
opened in place; an absent database is created with version `1`. A database
from a newer version is rejected instead of overwritten.

`recordings` holds generated recording IDs, user-editable metadata, transcript,
processing state, error code/message, and a revision number. `tasks` holds its
generated ID, title, optional wall-clock deadline, completion state, origin
(`manual` or `extracted`), order, and its required `recording_id`. The foreign
key cascades on recording deletion. `settings` holds the known boolean keys
`consentAccepted` and `liveTranscript`, both initialized to `false`.

Every database mutation uses `BEGIN IMMEDIATE`, exports to a sibling temporary
file, then atomically renames it into place. A process-local write queue and
Electron's single-instance lock prevent competing writers. If persistence
fails, the store restores its pre-transaction SQLite snapshot and returns a
typed `STORAGE_FAILED` result.

## Renderer boundary and Electron configuration

Preload exposes only the named `window.api` methods in `src/shared/api.ts`.
Main validates the sender's main frame and local `file:` or Vite localhost URL,
then validates every payload with strict shared schemas. IDs are constrained
generated identifiers, and no API accepts arbitrary paths or exposes Node or
`ipcRenderer` to the renderer.

The main window uses `contextIsolation: true`, `nodeIntegration: false`, and
`sandbox: true`. New windows and non-local navigations are denied. This is an
intentional Electron sandbox configuration; native filesystem and SQLite access
remain solely in main.

## Verification evidence and limits

Automated tests use only synthetic audio bytes, titles, and transcripts in
temporary directories. They cover first-run defaults, reopen persistence,
failed atomic writes, task ownership, concurrent edit conflicts, and rejected
IPC senders/payloads. The macOS arm64 package command was run on the development
machine on 2026-10-17. Windows and Linux packaging, a real microphone flow, a
75-minute recording, and real Whisper-model behavior have not been exercised
here; the latter flows belong to their recording/transcription issues and need
per-OS pilot evidence before release.
