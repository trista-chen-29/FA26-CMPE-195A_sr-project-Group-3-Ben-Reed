# Recording titles (#118)

After Stop and a successful transcript save, an **Untitled lecture** can show
an editable title suggestion. **Use title** saves it; **Dismiss title
suggestion** keeps the existing title. A custom title entered before recording
is kept. Saved recordings also have an editable **Lecture title** field and
an explicit **Save title** action, including after empty or failed transcription.

Suggestions reuse words from the opening 12,000 characters of the transcript.
An announced topic (for example, “Today we will discuss binary search”) is
preferred; otherwise a substantive opening sentence is shortened to at most
10 words and 80 characters. Greetings and common non-speech annotations are
skipped. This is an excerpt heuristic, so it can miss the central topic or keep
transcription mistakes. Review the suggestion before saving it.

Title generation runs in the renderer without a model, download, dependency,
or network request. Titles and transcript text are not added to diagnostics.
Accepted and manually edited titles use the existing validated recording update
and SQLite persistence. Failed saves retain the draft for retry. Background
task saves preserve titles; a conflicting title edit is loaded for review rather
than overwritten automatically.

Pending title suggestions and dismissals last for the current workspace session.
They are not regenerated when reopening History. Saved titles survive restart.
Title editing is available after transcription finishes; transcript/task editing
remains in #12.

## Verification

Synthetic unit/component fixtures cover generation, short topics, greetings,
bounded output, accept/edit/dismiss, reopening and later editing, custom titles,
failed/empty transcription, storage failure/retry, concurrent title edits, and a
delayed task pass saving after a rename. Capture and inference are mocked in
these tests.

- `npm test`
- `npm run typecheck`
- `npx oxlint`
- `npx oxfmt --check src/workspace/recording-workspace.tsx src/workspace/recording-title.tsx src/workspace/recording-titles.test.tsx src/workspace/title-suggestion.ts src/workspace/title-suggestion.test.ts docs/recording-titles.md`

### macOS check — November 30, 2026

On macOS 26.6.2 arm64, Electron 44.7.0 and Node 25.2.1:

- Automated checks: 565 tests passed, one opt-in real-model test skipped;
  typecheck, changed-file formatting and `git diff --check` passed. oxlint
  reported only the existing `unicorn(no-useless-spread)` warnings in
  `src/tasks/split-onnx.test.ts` at lines 140 and 188.
- `npm start` launched with an isolated profile. A runtime harness mounted the
  actual workspace and used its consent and per-lecture permission controls.
  Three five-second generated-audio recordings exercised edited suggestion
  acceptance, reopening/renaming, dismissal preserving the fallback, and an
  empty transcript with manual naming. All passed through the actual preload
  API and SQLite store. All three titles survived a full app restart.
- Speech/task inference and the OS microphone-permission response were mocked.
  The audio source was a generated stream; the hardware microphone was not
  opened. This does not measure real-model title quality or 75-minute behavior.
  Windows/Linux UI checks were not run.
- Initial harness attempts were incomplete: Vite dependency optimization
  reloaded the page, and clips captured without Chromium's test user gesture
  were rejected with “That recording was too short to keep, so nothing was
  saved.” The completed run used the user gesture and a fresh isolated profile.
  No product capture thresholds were changed.

### PR review evidence — December 2, 2026

The 22 focused tests passed again (13 title-generation cases and 9 workspace
interaction cases). The full suite also passed on this source revision:
565 passed, one optional real-model test skipped. Typecheck and changed-file
formatting passed; the same two existing oxlint warnings remain.

Screenshots were captured at 1200 CSS pixels from the actual workspace in an
isolated Electron profile. All lecture content is synthetic. Speech/task
inference and the OS permission response were mocked; saving used the actual
preload and SQLite store.

- [Suggestion before acceptance](screenshots/118/suggestion.jpg): the saved
  title remains **Untitled lecture** while the candidate is editable.
- [Accepted title reopened from History](screenshots/118/saved-title.jpg):
  an edited suggestion is saved and reopened after a full app restart as
  **Algorithms: binary search**. All three synthetic fixture rows survived.
- [Manual fallback title](screenshots/118/empty-transcript.jpg): an empty
  transcript fixture retains the fallback while allowing a manual title edit.
  This fixture was seeded through the storage API using generated audio;
  it is a UI/storage check, not an ASR quality result.

The screenshot harness timed out while advancing its multi-recording flow
(“Evidence check timed out: Runtime.evaluate”). Its title selector was scoped
to the mounted workspace after a duplicate-id lookup caused “Evidence UI wait
timed out”; the restart check then passed. The fallback screenshot uses the
labeled fixture above. The completed November 30 check remains the evidence for
the generated-audio empty-transcript and dismissal flows.

Renderer microbenchmark of `suggestRecordingTitle`, on the same macOS arm64
machine: 50 warm-up calls followed by 200 individually timed calls per fixture
using `performance.now()`:

- 54-character synthetic transcript: median **0.005 ms**, p95 **0.015 ms**.
- 680,054-character synthetic string: median **0.345 ms**, p95 **0.460 ms**.
  Only the first 12,000 characters are examined; this is a long-string helper
  benchmark, not a 75-minute recording/transcription test.
- Both fixtures produced a 5-word, 31-character title. Generated titles are
  capped at 10 words/80 characters, and use no additional model or download.

Timings cover only the helper, excluding inference, React rendering, IPC and
disk writes. They are local observations, not cross-device performance targets.

Implementation references: [React state](https://react.dev/reference/react/useState),
[Base UI Input](https://base-ui.com/react/components/input), and the existing
[Electron preload IPC pattern](https://www.electronjs.org/docs/latest/api/ipc-renderer).
