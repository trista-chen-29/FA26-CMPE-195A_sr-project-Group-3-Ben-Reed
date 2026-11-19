# Recording and system sleep (#112)

Catch stops and saves when an Electron suspend or resume event reaches an
active recording. It never restarts that capture automatically. The workspace
announces the interruption, and the existing New lecture / Start controls
remain keyboard accessible. Starting again requires the professor-permission
confirmation again.

## Implementation

`src/main/power-events.ts` forwards only `suspend` and `resume` through
`power:state-changed`, to live web contents whose URL passes the existing
renderer trust check. Preload exposes only `onPowerStateChange(listener)` and
returns a disposer; it accepts only the two literal states and never forwards
the Electron event object. The in-memory preview has a no-op subscription.
There are no dependency, schema, CSP, permission-handler or fuse changes.

Main listens to power events after Electron is ready. Screen locking, a dark
screen and renderer visibility do not themselves stop capture. Resume is a
second guard for a renderer that was already frozen at suspend. The workspace
invalidates pending Start operations across either event and aborts microphone
setup. A stream granted after interruption is released when it becomes
available, without starting its recorder.

Stop calls MediaRecorder.stop and stops all tracks before awaiting final audio
or storage callbacks. Repeated Stop/power notifications use the existing action
lock and one microphone Stop promise. The partial upload is finalized through
the existing save/transcription path; save errors remain visible. This does
not implement interrupted-process recovery from #10.

The always-on 16 kHz PCM tap now drives both visible duration and saved
`durationMs`, including captured silence. Wall-clock and performance-clock
changes do not advance it. Stop requests the final partial PCM block; a
1,000 ms timeout prevents a frozen worklet acknowledgement from keeping resources
open. If that acknowledgement is unavailable, duration uses received samples
and may omit the final partial block (normally less than 100 ms). Encoded and
decoded durations may also differ slightly due to codec framing.

Chunk-arrival delay is deliberately not treated as proof of sleep: browser
tasks can delay MediaRecorder events while capture continues. This avoids
stopping an otherwise uninterrupted lecture merely because the UI was busy.

## Rebase verification on November 18, 2026

Rebased onto main `ad441ed`, including #119, #123, #124, #129, #130,
#131 and #132. The original pre-rebase branch is retained locally as
`backup/112-before-main-rebase-20261118`.

- Resolved conflicts in main-process startup and the microphone/worklet tests
  and implementation. Main's diagnostics/startup failure handler remain intact.
  The worklet source and its stereo/transfer/tail tests now match main exactly:
  #119 already provides the flush protocol needed by #112.
- Preserved #119's PCM sequence/sample/frame metadata, Stop audio-frame cutoff,
  analyser cleanup and one-second flush timeout. Duration counts only accepted
  PCM samples after applying that cutoff. Hardware tracks still stop before
  waiting for the encoder or worklet. The delayed-PCM boundary test additionally
  verifies a 140 ms recorded duration.
- `npm test`: 541 passed, one opt-in real-model test skipped, across 40 files.
  Typecheck, changed-file formatting and diff checks passed. Oxlint reported no
  errors and only the two inherited `split-onnx.test.ts` spread warnings.
- `npm run make` passed for macOS arm64. Both the app and a fresh ZIP extraction
  passed main's `scripts/verify-macos-package.mjs`, checking strict signatures,
  microphone usage/entitlements and the revised local signing/helper policy.
- `npm start` with a fresh isolated profile exercised real main/preload power
  events and local capture/worklet/encoding/SQLite/playback, with generated input
  verified immediately before each Start and mocked inference. Lock-screen kept
  capture alive. Injected suspend/resume saved once, ended the generated track,
  retained the notice, and focused New lecture without spontaneous restart.
  Saved duration was 3,248 ms versus 3,240 ms decoded; playback advanced. A fresh
  consented Start followed by Cancel ended its track and left one saved clip.

These automated/injected-event checks do not establish physical sleep or
real-model behavior. The new physical macOS retests below cover this packaged
build, including hardware capture and real inference. Windows Modern Standby
and Linux evidence remain required before closing #112. Whole-lecture decode
bounds remain tracked by #5.

### Packaged macOS retest with live captions on

On November 18, 2026, the user closed and reopened the lid while running the
ZIP-extracted macOS arm64 app built from the rebased code above (PR head
`dcb101f`; its final commit changes documentation only). The app passed strict
signature/helper-policy verification before launch and used a fresh isolated
profile. Generated input was asserted immediately before Start; model workers
were mocked, while capture, PCM worklet, encoding, power IPC and storage were
real. Live captions were enabled and the mocked transcription worker received
requests before sleep.

- Real suspend/resume notifications arrived 30,847 ms apart. After wake there
  had been one Start, the generated track was ended, capture was inactive, one
  recording was ready and no alert appeared. The renderer had not reloaded.
- Stored duration was 73,688 ms versus 73,680 ms decoded, excluding the sleep
  interval. Playback advanced to 0.331 seconds. The interruption notice remained
  visible and focus was on New lecture; Enter enabled Start for a new lecture
  without starting another capture.
- After terminating the idle test process and reopening the same profile,
  History selected the single ready recording with its saved mocked transcript
  and unchanged duration. Capture remained inactive. History still provided no
  audio player, so reopened playback is not a pass; the existing #11 limitation
  remains separate from the successful same-session playback above.

This completes the macOS live-captions-on physical sleep check with mocked
inference. It does not verify physical microphone release, real-model inference,
75-minute behavior, Windows Modern Standby or Linux suspend. The captions-off
follow-up below adds hardware and real-model evidence.

### Captions off: real models and the built-in microphone

On the same packaged build and date, a fresh isolated profile exercised real
Whisper Base English and Qwen3-0.6B inference. Hardware was an Apple M5 Mac
(`Mac17,3`, 24 GiB RAM), running macOS 26.6.2. No model responses were mocked.

- A captions-off generated-speech run received real suspend/resume events
  21,938 ms apart, stopped once and kept its notice and playable audio. Its
  initial model download failed with: "The speech model could not be downloaded.
  Check your internet connection and retry. Only model files are downloaded;
  your audio stays on this device." Retry while awake produced a saved
  transcript containing the expected fixture topics and four task suggestions.
  The task worker reported WebGPU. These are short functional checks, not a
  transcription/task-quality benchmark.
- This non-looping fixture ended before sleep: stored duration was 76,552 ms,
  versus 45,540 ms decoded (the source fixture was 45,581 ms). That run is not
  counted as a duration-agreement pass. The hardware check below independently
  verifies the sample/codec comparison; a continuous fixture is used for the
  later captions-on check.
- After the user explicitly confirmed readiness in a quiet room, the app
  captured a prescribed non-private test sentence through the built-in
  microphone, with captions off and real models. The observed track ended at
  the suspend event, before the 21,938 ms sleep interval, and never restarted.
  The user confirmed Catch was no longer actively using the microphone in
  Control Center after wake. The test safety-cancel timer did not fire.
- The hardware recording saved 19,928 ms, decoded to 19,920 ms and played to
  0.314 seconds. Real inference completed without Retry, storing a transcript
  and one task suggestion. Capture stayed inactive, the interruption notice
  remained, focus was New lecture and no alert appeared. Enter activated New
  lecture; Start then required a fresh unchecked professor-permission checkbox,
  with Record disabled until confirmation. Cancelling that dialog did not
  reopen capture.
- A full process restart preserved both ready recordings, their exact stored
  durations, transcripts and four/one pending suggestions. History opened both
  and capture remained inactive. Neither reopened selection had an audio
  player: reopened playback remains a limitation of #11, while same-session
  playback passed.

An earlier attempt received no app power events, and the system sleep log
showed no actual sleep during its capture. It was cancelled with its track
ended and no saved row; it is not sleep or long-duration pilot evidence. A
premature playback probe on that empty list failed with
`TypeError: Cannot read properties of undefined (reading 'id')`. The retry was
coordinated after the user disconnected external display/dock connections.
All audio stayed in isolated local test profiles; this evidence file includes
no audio or transcript content.

### Captions on: continuous generated speech and real models

The final November 18 run used the same packaged app and cached real models,
with the generated lecture looping until Stop. The fixture marker was checked
immediately before Start. Both Whisper (including its decoder) and the task
model reported WebGPU. Live inference results were observed before sleep;
neither worker nor its output was mocked.

- User-performed lid close produced suspend/resume events 18,763 ms apart.
  There was one Start, the generated track ended and capture remained inactive
  after wake. The three-minute test-harness safety stop did not fire.
- Stored duration was 89,432 ms versus 89,400 ms decoded; audio playback
  advanced to 0.328 seconds. Full real-model processing finished with a saved
  transcript and five pending task suggestions, no worker failure and no alert.
  Repeated synthetic speech and these suggestions are not a quality benchmark.
- The notice remained visible and focus was New lecture. Enter activated it,
  and Start required a fresh unchecked professor-permission checkbox without
  reopening capture. The subsequent dialog was cancelled.
- After another full process restart, all three real-model recordings were
  ready, with unchanged durations and five/one/four pending suggestions.
  Each opened in History, without restarting capture. Reopened playback still
  lacked a player. The final recording's timer and History both showed 01:29.

The first duration-display probe reported
`Timer/history duration did not match the saved audio`: its regex required a
word boundary after the time, but adjacent badge text had none. Correcting that
test-only matcher and rerunning after restart verified both displays. No
application code was changed for these tests.

Together, these short checks cover macOS sleep with captions on/off, real-model
completion after wake, built-in microphone release, duration, same-session
playback, fresh consent and restart persistence. They do not establish a
75-minute or bounded-memory pass, natural classroom accuracy, Windows Modern
Standby or Linux suspend.

## Verification on November 16, 2026

Baseline: `e90c71e`, branch `fix/112-stop-on-sleep`. Environment: macOS 26.6.2
arm64, Node.js 25.2.1, npm 11.6.2, Electron 44.7.0. All lecture fixtures are
generated, non-private audio. Inference is mocked in the checks below.

Commands:

```bash
npm test
npm run typecheck
npx oxlint
npx oxfmt --check src/main.ts src/main/power-events.ts src/main/power-events.test.ts src/preload.ts src/preload.test.ts src/shared/api.ts src/shared/mock-api.ts src/audio/microphone.ts src/audio/microphone.test.ts src/audio/pcm-tap.worklet.js src/audio/pcm-tap.worklet.test.ts src/workspace/recording-workspace.tsx src/workspace/recording-workspace.test.tsx docs/recording-sleep.md docs/workspace-consent.md
git diff --check
npm run package
```

- Full suite: 424 tests in 34 files passed; typecheck, oxlint and diff checks
  passed. macOS arm64 packaging passed.
- Unit/component checks cover trusted power recipients, listener disposal,
  preload payload filtering, suspend/resume deduplication, pending permission
  and setup races, save failure, unchanged visibility behavior, sample-clock
  duration, tail flushing and hardware release before encoder completion.
- `npm start` with a throwaway profile exercised the real main/preload/renderer
  bridge and local audio/SQLite storage. Only input audio and model boundaries
  were substituted. Injected main-process suspend/resume ended the generated
  track, saved once and left focus on New lecture. Lock-screen did not stop it.
  Saved duration was 3,264 ms; decoded duration was 3,240 ms. Playback advanced.
  A fresh consented Start followed by Cancel saved no additional recording.
- A synthetic WebM's later cluster timestamps were shifted forward by 5,000 ms.
  The actual `decodeForWhisper` path returned the same 3,240 ms of PCM before
  and after the shift: 207,360 decoded bytes from 26,453 encoded bytes; the
  gap decode took 5 ms. This small fixture does not prove bounded memory for
  every container, gap size or lecture length. Whole-clip decoding remains #5.
- A user-performed macOS lid close produced real main-process suspend/resume
  events 52,731 ms apart. The recording saved 33,864 ms of audio and capture
  was inactive after wake. The development renderer reloaded 111 ms after
  suspend; its notice was lost and final processing remained unfinished.
  That run establishes stop/save and duration evidence, not a complete wake
  UI/transcription pass. Interrupted processing recovery remains #10.
- The first packaged app launched, but macOS denied its microphone request before
  the generated input could start. Packaged physical verification is pending
  microphone permission and is not counted as a pass.
  Catch was absent from the system microphone permission list. The bundle
  included the microphone usage description, but strict code-signature
  verification failed with `invalid Info.plist (plist or signature have been modified)`.
  The follow-up packaged check below uses #14's signing fix.

### Packaged macOS lid-close follow-up

Local integration `b21247b` combines #112 commit `0ea45a4` with #14 signing
commit `73d2484` (PR #129), on the same macOS arm64 machine. This is evidence
for that combination, not the unsigned #112 branch by itself. Strict bundle
signature verification, 424 tests and typecheck passed. The isolated packaged
app received microphone permission without resetting or bypassing OS settings.

- With generated input verified immediately before Start and live captions
  off, a user-performed lid close delivered suspend/resume events 21,349 ms
  apart through the real main/preload bridge. Input audio and inference workers
  were substituted; capture, worklet, encoding, IPC and storage were real.
- After wake there had been exactly one Start. The generated track was ended,
  capture was inactive, one recording had status ready, and no error appeared.
  The renderer had not reloaded. The interruption notice remained visible and
  focus was on New lecture. Sending Enter activated it and enabled Start for a
  new lecture, without another capture.
- Saved `durationMs` was 22,472; decoding the saved audio through the existing
  read API returned 22,440 ms. Playback advanced to 0.369 seconds. The saved
  length excludes the 21,349 ms sleep interval. These sample/codec durations
  differ by 32 ms; time before the first captured sample is not counted.
- This establishes the packaged macOS wake/save/notice/playback flow with
  mocked inference. Physical microphone release, live captions on, real-model
  quality and long-duration bounded-memory checks are still outstanding.
- After stopping the idle test process and launching a fresh one, History
  reopened the same single ready recording with `durationMs` 22,472 and a saved
  mocked transcript; capture stayed inactive. The reopened History selection
  did not provide an audio player. Same-session playback above passed, but
  reopened playback remains limited by the existing history/player flow (#11).

The test harness initially lost its temporary generated-input substitution
after a development reload and started the normal microphone path. It was
cancelled when detected; zero partial audio files remained and no extra saved
recording was created. Every subsequent Start asserted the generated-input
marker first. Install the fixture after each reload and do not run packaging
while a development recording is being exercised: generated HTML under out/
can trigger Vite's full-page reload.

## Real-machine checks still required before closure

1. Use an isolated profile and generated input such as the
   [demo fixture](demo.md#reproduce-the-synthetic-input-on-macos). Explicitly
   verify the substitution immediately before every Start, especially after
   any reload. Accept both consent dialogs normally.
2. On a Windows Modern Standby laptop, first establish that Electron's events
   fire for a lid close. Record OS/build, hardware, AC/battery, the power events
   and capture state. Test screen-off idle standby separately: if audio
   continues normally, it must continue recording. API documentation alone
   does not establish these device-specific behaviors.
3. macOS captions-on/off follow-ups are recorded above; Linux suspend remains
   unverified. For the remaining OS checks, record generated
   audio, sleep, wake and verify an inactive track, the interruption notice,
   keyboard focus and no spontaneous restart. Exercise live captions both on
   and off. Inspect playable audio and recorded duration, complete processing,
   then quit and reopen the saved recording.
4. Compare time asleep with the timer and stored duration. Neither should
   count the sleep interval. Try Stop/suspend and Cancel/suspend races, a
   pending permission prompt, and a storage failure in an isolated test profile.
5. Keep #112 open until Windows Modern Standby, macOS and Linux evidence is
   recorded. Do not infer a 75-minute or bounded-decoding pass from these short
   checks; the relevant #3/#5/#13 evidence is still required.

References: [Electron powerMonitor](https://www.electronjs.org/docs/latest/api/power-monitor),
[Electron 44.7.0 event implementation](https://github.com/electron/electron/blob/v44.7.0/shell/browser/api/electron_api_power_monitor.cc),
[MediaRecorder dataavailable timing](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/dataavailable_event),
[MediaStreamTrack.stop](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/stop),
[decodeAudioData](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData).
