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

## Schema version 2

`schema_version` contains the current schema version. Existing databases are
opened in place; an absent database is created with version `2`. A version 1
database gains the two suggestion tables below and is marked version `2`;
nothing already saved is rewritten. A database from a newer version is
rejected instead of overwritten, so an older Catch refuses a version 2 file.

`recordings` holds generated recording IDs, user-editable metadata, transcript,
processing state, error code/message, and a revision number. `tasks` holds its
generated ID, title, optional wall-clock deadline, completion state, origin
(`manual` or `extracted`), order, and its required `recording_id`.
`task_suggestions` (version 2, #8) holds tasks the model found that the student
hasn't added or dismissed yet: ID, title, the due phrase as spoken, optional
deadline and order. `answered_suggestions` holds the titles already added or
dismissed, so a later pass doesn't suggest them again. All three cascade on
recording deletion. sql.js turns foreign keys off on every `export()`, so each
transaction turns them back on first; without that, a deleted recording's task
and suggestion rows stayed in the file. `settings` holds the known boolean keys
`consentAccepted` and `liveTranscript`, initialized from the shared application
defaults without replacing values already stored by the user.

Every database mutation uses `BEGIN IMMEDIATE`, exports to a sibling temporary
file, then atomically renames it into place. Audio appends and finalization use
the same process-local write queue, while Electron's single-instance lock
prevents a second process from becoming a writer. If final database persistence
fails, the SQLite snapshot is restored and completed audio is moved back to its
retryable partial path. Saved audio playback reads only the requested validated
byte range rather than loading a full lecture into memory.

## Renderer boundary and Electron configuration

Preload exposes only the named `window.api` methods in `src/shared/api.ts`.
Main validates the sender's main frame against the configured Vite development
origin or the exact packaged renderer file, then validates every payload with
strict shared schemas. IDs are constrained generated identifiers, and no API
accepts arbitrary paths or exposes Node or `ipcRenderer` to the renderer.

The main window uses `contextIsolation: true`, `nodeIntegration: false`, and
`sandbox: true`. New windows and non-local navigations are denied. This is an
intentional Electron sandbox configuration; native filesystem and SQLite access
remain solely in main. The packaged renderer loads from `app://catch/index.html`
(see `docs/transcription.md`), and IPC only trusts that exact page.

## Diagnostic log

`catch-diagnostics.log` holds one JSON line per event:
`{"t":"<UTC time>","event":"ipc.failed","details":{...}}`. Main appends each
line synchronously, so lines stay in order and are on disk before a quit. When
the next line would take the file past 512 KB, it is renamed to
`catch-diagnostics.log.1`, replacing the older copy, so the log never uses
more than about 1 MB. A failed write is ignored rather than interrupting
recording or saving. Only the primary instance writes it.

Every event, from main or from the renderer's `logDiagnostic`, must fit the
`DiagnosticEvent` shape in `src/shared/contracts.ts`: names and string values
are short tokens without spaces or path separators. A detail value that does
not fit is written as `null`; it is never rewritten to fit. Errors are
recorded as their name, Catch's error code, and the operating system's code
and system call (for example `EPERM` and `rename`), never as their message or
path.

| Event                                                 | Recorded when                                                                                                               |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `app.startup-failed`                                  | Launch failed, for example a database from a newer Catch. Catch shows an error and quits instead of running with no window. |
| `ipc.failed`                                          | A renderer request failed. Includes the channel, such as `audio.append`.                                                    |
| `renderer.gone`, `child-process.gone`                 | The page or a helper process (GPU, utility) exited, with its reason and exit code.                                          |
| `renderer.unresponsive`, `renderer.responsive`        | The page stopped or resumed responding.                                                                                     |
| `preload.failed`, `page.load-failed`                  | The preload script or the page failed to load.                                                                              |
| `main.unhandled-rejection`, `main.uncaught-exception` | An error escaped main's handlers.                                                                                           |

## Verification evidence and limits

Automated tests use only synthetic audio bytes, titles, and transcripts in
temporary directories. They cover first-run defaults, reopen persistence,
failed atomic writes, task ownership, concurrent edit conflicts, and rejected
IPC senders/payloads. The macOS arm64 package command was run on the development
machine on 2026-10-17. Windows and Linux packaging, a real microphone flow, a
75-minute recording, and real Whisper-model behavior have not been exercised
here; the latter flows belong to their recording/transcription issues and need
per-OS pilot evidence before release.
