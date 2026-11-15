# Verification evidence

This log records commands that were actually run for issue #15. It does not
turn mocked or packaging checks into product-feature evidence.

## November 15, 2026 - current main demo

Baseline: fetched `main` at `8f1f480695d49421f456ab1b5fbaab38698287ab`.
Environment: macOS 26.6.2 arm64, Apple M5, Node.js 24.13.0, npm 11.6.2.
Application source, shared contracts, security configuration, and dependencies
are unchanged. Unmerged live-audio branch changes are not included.

The [demo guide](demo.md) links the refreshed media and repeatable synthetic
input procedure. This used the real Electron app started with `npm start`, an
isolated temporary profile, Whisper Base English, the Qwen task model, and real
IPC/audio/SQLite storage. Only the microphone input was substituted with a
generated-audio `MediaStream`. No private lecture or physical microphone was
recorded, and no model outputs or saved task lists were injected.

Observed results:

- Accepting the first-run disclosure left capture idle. The professor-permission
  checkbox was required separately for each synthetic recording.
- A 45.580688-second, mono 16 kHz, 16-bit PCM macOS-voice fixture produced two
  completed recordings whose timers showed 47 and 51 seconds.
- Live captions and task suggestions appeared. The UI reported GPU
  transcription and displayed approximately 0.3–0.4 seconds of caption lag
  during the warm runs. These UI readings are not a formal latency benchmark.
- A report task accepted during recording was shown as pending, then saved
  when Stop completed. Reading and quiz tasks accepted after processing saved
  too. Each recording contained three accepted tasks, with November 20 and
  November 23 deadlines on the report and quiz.
- Same-session playback advanced to 0:14 and Pause worked. This does not
  establish playback from reopened history.
- After a full quit/relaunch, both History entries reopened with their actual
  transcripts and all three accepted tasks. Unaccepted suggestions were gone.
  A read-only query of the profile's SQLite file independently found two
  recordings, two nonempty transcripts, six tasks, and four dated tasks.
- Settings showed Base and Tiny as supported choices. The separate notebook
  rendered, a synthetic manual note was edited, and manual to-dos rendered.
  These are not saved recording transcript/task editing checks.

Automated and media checks for this refresh:

- `npm test`: 31 files and 409 tests passed.
- `npm run typecheck`, `npm run lint`,
  `node --check docs/demo/synthetic-input.js`, and `git diff --check`: passed.
- All 36 local links, image/video references, and heading anchors in the changed
  Markdown resolved. The README introduction and complete Team section still
  match the original byte for byte.
- Ten 1200-pixel-wide JPEG screenshots were checked. The GIF has nine frames
  with a 2.5-second delay each. Sampled video frames at the beginning, during
  live capture, and after restart were visually reviewed, including the captions.
- The exported MP4 decoded successfully at 1360 × 940 with a 119.97-second
  duration. Its restart cut is at 99.98 seconds, as the visible caption states.

Capture and setup limitations:

- The app initially opened minimized, so window captures froze on an older
  surface. A user-approved local macOS helper restored only Catch's window.
- Chromium's fake-file input returned silence. Its audio service emitted
  `Failed to read … as input to the fake device.` (temporary fixture path
  redacted). The app correctly rejected that attempt without creating a row;
  another silent attempt was cancelled. The successful runs used the
  documented development-only test-input script. The sandbox stayed enabled.
- Models produced recognition errors, duplicate suggestions, and
  false suggestions. Finding the three intended tasks on this synthetic clip
  is not an accuracy result for natural speech or classroom recordings.
- The video has no audio track. It joins a continuous cached-model workflow
  segment to a separate post-restart segment at approximately 1:40, with a
  visible caption identifying that cut. No desktop or restart interval is
  included. The GIF is a nine-frame montage of actual app screenshots.
- Hardware microphone release, saved transcript/task editing, reopened audio
  playback, permanent deletion, offline inference, CPU/WASM behavior, 75-minute
  operation, and Windows/Linux installers were not verified by this capture.
  Issue #15 and the remaining pilot checks stay open.

## November 4, 2026 - rebase and current UI refresh

Baseline: `main` at `cc31f59`, including silent/short recording rejection and
the isolated `app://catch` renderer with multi-threaded WASM. Environment:
macOS 26.6.2 arm64, Node.js 24.13.0, npm 11.6.2.

- Rebased the documentation branch onto that exact `main` commit. The branch's
  `package.json` and `package-lock.json` match `main`; no source or dependency
  changes are part of this update.
- `npm test`: 20 files and 220 tests passed.
- `npm run typecheck`, `npm run lint`, `git diff --check`, and macOS arm64
  `npm run package`: passed.
- A local-link check covered the README and changed Markdown guides; every
  relative link and media target exists.
- The refreshed GIF contains five 1200 x 760 frames with a 2.5-second delay per
  frame. Five JPEG screenshots were also visually checked.

Manual review used `npm start` with an isolated temporary profile:

- The first-run disclosure rendered over the real empty recording workspace.
  Accepting it left the recorder idle and saved consent in the temporary
  profile. The workspace name was changed to the synthetic `Demo student`.
- The current notebook dashboard, sample session editor, and manual to-do list
  rendered. These notebook samples are separate from SQLite recordings.
- Catch was relaunched with Chromium's built-in fake media device. Starting the
  synthetic `Synthetic algorithms demo` showed the active timer, level meter,
  Stop/Cancel controls, and local-model loading state. The real microphone was
  not used.
- The app was closed without saving that synthetic run. This UI check does not
  verify final transcription quality, persistence after Stop, microphone
  hardware behavior, or a long session.

The refreshed screenshots and walkthrough contain no real lecture, student,
instructor, task, or filesystem-path data. The existing Vite
`configLoader: 'native'` warning still appeared and did not prevent startup.

## October 27, 2026 - documentation refresh against main

Baseline: `main` at `cd2b93f`, including SQLite/IPC (#95), recording/local
Whisper/live captions (#97), and lifecycle safeguards (#102/#105/#106).
Environment: macOS 26.6.2 arm64, Node.js 24.13.0, npm 11.6.2.

- Merged that baseline into the existing PR branch without committing. The
  only merge conflict was the root Node engine declaration in
  `package-lock.json`; it now matches `package.json`.
- Compared the resolved lockfile with `main`: every dependency entry was
  preserved, including `sql.js` and `@huggingface/transformers`. Only the root
  engine declaration differs. No dependency was added or upgraded by this fix.
- `npm test`: 19 files, 182 tests passed. `npm run typecheck` and
  `npm run lint`: passed. Source code matches the integrated `main` baseline.
- An isolated source copy excluded `.git`, `node_modules`, `.vite`, and `out`.
  Under explicit Node.js 24.13.0, `npm ci --prefer-offline`, tests (182),
  typecheck, lint, and `npm run package` all passed. Packaging produced a
  `darwin/arm64` app. This is fresh-copy evidence, not a new remote-clone or
  clean-machine installer test.
- The first sandboxed install selected Node 25.2.1 outside the project and
  warned `npm warn EBADENGINE Unsupported engine`. It failed downloading
  `sql.js` with `getaddrinfo ENOTFOUND registry.npmjs.org`. The successful retry
  explicitly selected Node 24 and allowed the required registry access.
- The successful install reported 12 dependency vulnerabilities (3 moderate,
  7 high, 2 critical). No automated dependency fixes were applied.
- A local-link check verified Markdown links and media targets; formatting
  was limited to the changed documentation and resolved lockfile.

Manual review used `npm start -- -- --user-data-dir=<temporary-demo-profile>`:

- The real Electron workspace opened with empty recording history, rather
  than a synthetic recording preview. The first-run disclosure appeared.
- Dismissal returned to the idle workspace. Explicit disclosure acceptance
  saved `consentAccepted=true` in the temporary profile's SQLite database.
  The recorder stayed idle at `00:00`; its recording count remained zero.
- No microphone recording, model download/inference, 75-minute run, installer,
  or new platform-quality check was performed for this documentation fix.
  Prior real-model/Linux evidence remains in [transcription](transcription.md)
  and [workspace consent](workspace-consent.md), with its original limitations.
- Vite emitted this existing warning at startup: `Your Vite config uses
features that are unsupported by configLoader: 'native'`, identifying
  `__dirname` in `vite.renderer.config.mts`. The app still loaded.

The full final demo, a team-approved license, and remaining pilot/platform
verification still belong to #15 and its linked issues; this documentation
refresh did not close #15.

## Historical evidence

The sections below describe the code available on those dates, before real
recording, SQLite/IPC, and Whisper were integrated. Their preview-only limits
are historical and do not describe today's feature status.

## October 18, 2026 - post-integration documentation refresh

Environment:

- macOS 26.6.2
- arm64
- Node.js 24.13.0
- npm 11.6.2

Working-tree checks after rebasing onto the integrated recording workspace:

- `npm run lint`: passed; oxlint and oxfmt reported no errors.
- `npm test`: passed; 6 test files and 46 tests.
- `npm run typecheck`: passed.
- `git diff --check`: passed.
- `npm run package`: passed for `darwin/arm64`. The first sandboxed attempt
  failed with `TypeError: fetch failed`; the same command passed after the
  required Electron artifact download was allowed.

Manual checks:

- `npm start` opened the integrated recording workspace. The first-run consent
  dialog, simulated recording controls, synthetic transcript/tasks/history,
  notebook dashboard, session editor, and to-do list rendered.
- Five screenshots and the animated walkthrough were recaptured from that run
  with the synthetic workspace name `Demo student`.
- The preview did not request microphone access, create a recording, or run a
  transcription model. These checks do not prove real recording behavior.

Fresh-copy validation:

- The current working tree was copied without `.git`, `node_modules`, `.vite`,
  or `out` into an isolated temporary directory.
- `npm ci` completed under the pinned Node.js 24.13.0 and npm 11.6.2.
- `npm run lint`, `npm test` (46 tests), `npm run typecheck`, and
  `npm run package` all passed in that isolated copy. The sandboxed packaging
  attempt first failed with `TypeError: fetch failed` and passed after the
  Electron artifact download was allowed.

## October 17, 2026 - pre-integration documentation baseline

Environment:

- macOS 26.6.2
- arm64
- Node.js 24.13.0
- npm 11.6.2

Working-tree checks:

- `npm run lint`: passed; oxlint and oxfmt reported no errors.
- `npm test`: passed at that commit; 5 test files and 21 tests.
- `npm run typecheck`: passed.
- `npm run package`: passed for `darwin/arm64`.
- `npm run make`: passed and created
  `catch-darwin-arm64-1.0.0.zip` (127,215,111 bytes; about 127 MB).

Manual checks:

- `npm start` opened the Electron notebook. The synthetic dashboard, editable
  session, disabled recording area, transcript placeholder, and to-do view all
  rendered. The original three notebook screenshots and animated walkthrough
  were captured from that run.
- The packaged app launched from the generated `.app` bundle and rendered the
  notebook from its packaged `app.asar` resources.
- `codesign -dv --verbose=4` reported an ad-hoc signature and no team
  identifier. This is not a Developer ID distribution signature.
- `spctl -a -vv --type execute` did not provide a successful Gatekeeper
  assessment; no notarization evidence exists.

Fresh-copy validation:

- A local clean clone was overlaid only with this branch's documentation/media
  changes, with no copied `node_modules` or `out` directory.
- `npm ci` completed using the pinned Node.js 24.13.0 and npm 11.6.2.
- `npm run lint`, `npm test` (21 tests at that commit), `npm run typecheck`, and
  `npm run package` all passed in that isolated copy.

Dependency-audit observation:

- `npm ci` reported 9 known vulnerabilities (7 high and 2 critical) in the
  complete dependency tree.
- `npm audit --omit=dev` reported 7 high-severity transitive findings through
  the direct `shadcn` CLI package and its globbing/code-generation
  dependencies. No package was changed automatically: dependency changes need
  separate team review and are outside this documentation-only PR.

Not verified by this documentation work:

- real microphone capture or release;
- SQLite/audio persistence or recording deletion;
- any Whisper download, cache, WebGPU/WASM inference, or quality result;
- a 75-minute recording/transcription run;
- Developer ID signed/notarized macOS or signed Windows installers;
- installation on Windows or a Linux desktop.

Those checks remain with issues #3-#5 and #11-#14. Future evidence should state
the date, OS/architecture, artifact/model/backend, test duration, result, and
limitations without including private file paths or lecture content.
