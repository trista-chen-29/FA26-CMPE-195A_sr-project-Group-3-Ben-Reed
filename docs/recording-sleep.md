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

These are new automated/injected-event checks on the rebased code, not another
physical lid-close or real-model pass. The historical physical macOS check below
used the earlier signing/audio implementation. Repeat it on this packaged build,
including live captions on, and obtain Windows Modern Standby and Linux evidence
before closing #112. Whole-lecture decode bounds remain tracked by #5.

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
3. Repeat the macOS follow-up with live captions on; Linux suspend remains
   unverified. For each check, record generated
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
