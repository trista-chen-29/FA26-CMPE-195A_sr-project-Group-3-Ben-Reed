# Recording workspace and first-run consent (#2)

This feature adds a recording workspace beside the existing notebook. It covers
issue #2's recorder layout, transcript/tasks/history, idle/recording/processing
and empty states, and accessible first-run recording consent.

## Scope and dependency

The workspace uses shared recording/task types and the mock API from
[PR #88](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/pull/88).
#88 and the frontend refactor in #91 are merged into `main`. Review this feature
as a three-PR stack: #92 adds consent and preview foundations, #93 adds the
workspace UI, and #90 integrates it into the app. Merge them in that order;
only #90 closes issue #2 after the full feature reaches `main`.
This feature changes no shared contracts, dependencies, CI, Electron security,
main-process or preload code.

Start records from the real microphone (see "Microphone capture" below), and
Stop transcribes the clip locally (see [transcription.md](transcription.md)).
Recordings are saved through the shared audio API in both modes: with a real
`window.api` (#4) they go to local storage; in the preview the in-memory mock
API holds them until reload, alongside the read-only sample lecture. The
preview never deletes recordings or updates tasks. The preview saves consent
and the live-caption setting under `catch-workspace-consent-v1` and
`catch-workspace-live-transcript-v1`.

SQLite storage itself, task editing, model selection and classroom trials
belong to their respective issues.

## Consent and layout

Minimum desktop window size: **720 × 600 pixels**, matching `src/main.ts`.
Panels stack in narrow windows; the recorder and its status stay visible while
scrolling. The processing indicator respects reduced-motion preferences.

The consent notice explains microphone use, unencrypted local storage,
retention until the student deletes a recording, the planned deletion control,
and initial model download versus audio upload. It does not claim that
deletion is already available. Acceptance requires a checkbox, a successful
preference save, and a separate start action. Opening or accepting the notice
requests no microphone permission. The full
[privacy policy](privacy-policy.md) lists where each statement comes from;
update it when the notice changes.

### Professor permission (#86)

After consent, every Start opens a **Permission to record** modal
(`src/workspace/permission-dialog.tsx`). Its checkbox reads "I confirm that
the professor has given permission for this lecture to be recorded." and
**Record lecture** stays disabled until it is ticked. Only that button calls
`start(true)`; any other path to `start()` opens the modal instead, so the
microphone and `beginAudio` are never reached without the confirmation. The
answer is never saved: the checkbox clears each time the modal opens, so the
next recording asks again. Cancel and Escape close it without recording and
return focus to **Start recording**.

Focus enters the notice heading. Tab/Shift+Tab stay inside the modal, and closing
returns focus to its opener. Escape and **Not now** dismiss without consent;
starting afterward reopens the notice. Unreadable preferences or failed saves
block recording. Dismissal is blocked while a save is pending. Stored consent is
rechecked when starting, including external changes to preview storage.

## Styling and components

The workspace and consent notice use Tailwind utilities and theme tokens from
`src/styles/global.css`; there is no feature stylesheet. Controls come from
`src/components/ui/` (shadcn on Base UI): `Dialog`, `Button`, `Input`,
`Label`, `Checkbox`, `Badge` and `Alert`. Base UI's modal dialog provides focus
trapping, Escape handling and focus return. Checkbox labels sit beside the
control with `htmlFor`; wrapping a Base UI checkbox in its label toggles it
twice per click.

## Microphone capture

`src/audio/microphone.ts` owns every media resource for one recording. After
consent and a Start action, the workspace calls `requestMicrophoneAccess`
(the macOS prompt) and then `getUserMedia` for audio only, with echo
cancellation, noise suppression and automatic gain control off. That call
processing is tuned for a headset; with a distant lecturer it gates the gaps
between words, which made live captions cut mid-sentence, and Whisper is
trained on unprocessed audio. `MediaRecorder` records Opus at 64 kbps in 1-second chunks, using the first
type `isTypeSupported` accepts that also passes `AudioMimeType`. An
`AnalyserNode` drives the level meter, mapping −60 to 0 dBFS onto 0 to 1. A
16 kHz `AudioWorklet` tap measures speech on every recording (see "Rejecting
empty recordings") and feeds live captions when they are on.
Stop, Cancel, unmount and failed starts stop every track and close the
`AudioContext`. A lost device stops the recording, keeps the audio, and shows
an error. Permission, missing-device and busy-device failures map to
actionable messages.

System suspend/resume interrupts capture and requires a fresh Start. The timer
and saved duration now count captured samples; the interruption notice,
verification evidence and OS limitations are in
[Recording and system sleep](recording-sleep.md).

Main installs permission handlers (`src/main/permissions.ts`) that allow only
audio `media` requests from the app's own origin and deny everything else.
Electron grants all requests when no handler is set. `forge.config.mts` sets
`NSMicrophoneUsageDescription` for macOS.

### Saving

`AudioUpload` (`src/workspace/audio-upload.ts`) streams each recording:
`beginAudio` when recording starts, then every MediaRecorder chunk through
`appendAudio`, one at a time and in order (main rejects a sequence gap), then
`finalizeAudio` on Stop, which creates the recording with status
`processing`. Cancel, unmount and a failed start call `cancelAudio`, so no
recording row is created. If storage rejects a chunk, recording stops and
an error is shown rather than capturing audio that cannot be saved.

After Stop the audio is read back with `readAudio` in ranges of at most
4 MB, for playback and transcription. The result is saved with
`updateRecording` at the recording's revision (`ready` with the transcript,
or `failed` with an error); on `CONFLICT` the recording is reloaded and the
update applied once more. Retry sets `processing` and transcribes the stored
audio again. Results are saved even if the workspace closes meanwhile.

Verified against #95's SQLite storage (merged locally, not pushed) on
October 18, 2026: the stored `.webm` matched the recorded byte length,
`ffprobe` read it as Opus, the row was `ready` at revision 1 with the
transcript, and both survived a reload.

Known limitation: Chromium's MediaRecorder WebM output has no duration
metadata, so the player shows no total length.

### Rejecting empty recordings (#3)

Stop discards a recording instead of saving it when it is below any minimum
in `minimumRecording` (`src/workspace/audio-upload.ts`). It calls
`cancelAudio`, so no recording row is created and the partial file is
deleted; the microphone was already released by Stop.

| Minimum    | Value       | Source                                       |
| ---------- | ----------- | -------------------------------------------- |
| Duration   | 800 ms      | the previous implementation's starting point |
| Audio size | 1,000 bytes | the previous implementation's starting point |
| Speech     | 300 ms      | anywhere in the recording                    |

Speech is measured while recording, with or without live captions. Each
100 ms block from the tap is split into 20 ms frames. A frame is speech at or
above three times the room's noise floor (the 10th-percentile frame of the
last 10 seconds), and never below 0.001 RMS (−60 dBFS, the level meter's
zero). Live captions use 0.006 instead. The rejection minimum is lower because
a rejected recording is deleted: quiet, distant speech must still count, and
only a recording with no speech at all is discarded. Tests cover silence, low
hiss, a steady fan, quiet speech at about 0.0035 RMS and speech over a fan.

The user sees "That recording was too short to keep, so nothing was saved."
or "No speech was heard, so nothing was saved. Check that the right
microphone is connected and not muted, then try again."

Verified on Windows 11 on November 3, 2026, in `npm start` with a throwaway
profile (`--user-data-dir`). Chromium's `--use-fake-device-for-media-stream`
and `--use-file-for-fake-audio-capture` fed synthetic WAV files in place of
the microphone:

- A 0.5-second recording showed the too-short message.
- Four seconds of a silent file showed the no-speech message.
- Four seconds of quiet, word-like tone bursts (about 0.0035 RMS) were saved
  as a 32,285-byte `.webm` that decodes to 3.96 seconds. The full pass's own
  speech gate (0.006) treats that audio as silence, so its transcript reads
  "No speech detected", but the audio is kept.

The rejected recordings added no row and left no file in `recordings/`.

## Review

1. Open Catch, read the notice, and try Tab, Shift+Tab and Escape.
2. Attempt to start after dismissing; verify consent opens again.
3. Accept explicitly. Verify focus returns without starting a recording.
4. Start the preview, cancel, then start again and stop. Check recording and
   processing status; choose **Finish sample processing** to view sample results.
5. Select history and **New lecture**. Verify transcript/tasks are read-only
   and no deletion control exists.
6. Check the minimum size and desktop size, including scrolling and keyboard use.
7. Reload to check consent persistence. Check the original notebook's sessions,
   notes, search, course filters, tasks and settings.

## Verification

Run `npm test`, `npm run typecheck`, `npx oxlint`,
`npx oxfmt --check src/app.tsx src/app.test.tsx src/workspace docs/workspace-consent.md`,
and `npm run package`. Use `npm start` for UI review.

Verified on October 16, 2026:

- **46 tests passed**: 31 workspace/consent tests, five notebook regression
  tests, and ten unchanged foundation tests.
- Workspace tests also cover consent accepted outside the current view, leaving
  a real processing record without mutation, and resetting the lecture title.
- Tests include delayed/rejected/failed consent saves, preference read failures,
  keyboard focus, loading and history failures, read-only task display, local
  preview states, timer cleanup and absence of audio/storage mutation calls.
  The simulated 75-minute clock verifies timer display only.
- TypeScript, oxlint and feature-file formatting checks pass.
- Browser checks at 720×600 and 1360×900 pass: no horizontal overflow, responsive
  panels, sticky recording status, consent gating and mock state transitions.
  No browser console warnings/errors were observed.
- The macOS arm64 package builds; Electron keyboard behavior was also checked.
- Full `npm run lint` passes.

Re-verified on October 18, 2026, after porting to Tailwind and shadcn, on Linux:

- **46 tests passed**, with TypeScript, oxlint and formatting checks clean.
  Synthetic Tab events cannot drive Base UI's focus guards, so the Tab
  containment test became an Escape/focus-return test and containment is
  checked manually. The test for blocked dismissal during a save was confirmed
  to fail when the guard is removed.
- In `npm start`, real key events confirmed focus entering the heading,
  Tab/Shift+Tab wrapping inside the notice (skipping the disabled accept
  button), Escape dismissing without consent, and focus returning to the record
  button. Accept, preview start/stop/finish and history selection worked.
- At 720×600 the notice scrolls internally with no horizontal overflow;
  1360×900 was also checked.
- Known issue: shadcn components include `dark:` styles keyed to the OS colour
  scheme, but the theme defines no dark tokens, so inputs look greyer when the
  OS is in dark mode. This affects the whole app and is left for a follow-up.

Microphone capture verified on October 18, 2026, on Fedora Linux (PipeWire,
Bluetooth headset mic) in `npm start`:

- 70 tests pass, including 15 capture tests with mocked media APIs and 3
  permission-policy tests.
- While recording, PipeWire listed a `catch` input stream and the level meter
  responded to sound. After Stop and after Cancel, the input stream was gone.
- A 32-second clip was 254 KB of `audio/webm` Opus, decoded at 48 kHz with
  non-zero signal. Cancel added no history row.
- The new check handler reports the camera permission as `denied`.

Windows, macOS (since the port, and the microphone prompt) and screen-reader
checks remain unverified. No real microphone,
model, database or long recording was tested; those implementations are outside #2.

Professor-permission modal (#86) verified on October 21, 2026, on Windows 11
in `npm start` (isolated `--user-data-dir`, real keyboard events over the
Chromium debugging port):

- 183 tests pass, including four permission tests; three of them fail when
  the `permitted` check in `start()` is removed.
- Start opened the modal with the box unticked, focus on the checkbox and
  **Record lecture** disabled. Escape, and Tab to **Cancel** then Enter, both
  closed it with focus back on **Start recording** and no `getUserMedia` call.
- Space ticked the box; Tab to **Record lecture** and Enter started recording
  with focus on **Stop recording** and one `getUserMedia` call. Cancel removed
  the `.partial` file, and the next Start asked again with the box unticked.
- An occluded Electron window reports `visibilityState: hidden` and stops
  animation frames, which leaves Base UI dialogs in their closing state. That
  is a test-harness artifact: launch with
  `--disable-features=CalculateNativeWinOcclusion` when driving the app
  in the background.
