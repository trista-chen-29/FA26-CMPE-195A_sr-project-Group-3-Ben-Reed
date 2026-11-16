# Live audio segmentation and queueing (#6)

This completes the missing cancellation, PCM timing, and tail-flush behavior
around the live caption pipeline merged in #97. It is rebased on `main` at
`e90c71e` and uses the existing `AudioSegment`/`TranscriptSegment` fields without
changing shared contracts, IPC, storage, dependencies, or Electron settings.

## Behavior

- `findCut` uses the existing configurable 5 s preferred boundary, 400 ms quiet
  gap, and 15 s forced boundary. Even a batched callback holding several
  windows cannot select a cut beyond the first window's limit. Silence and
  steady noise are gated; a valid trailing speech segment is committed on Stop.
- Chromium resamples the microphone stream to the 16 kHz `AudioContext`.
  The worklet averages input channels to mono and transfers 100 ms blocks,
  each with a monotonically increasing sequence number and sample offset.
  `onPcm` also receives `seq`, `startMs`, and `endMs` using the existing
  `AudioSegment` timing shape. Callback delivery delays do not change these
  timestamps. The encoded, playable MediaRecorder stream continues separately.
  The tap also runs with captions off for the recording-validation speech
  measurement introduced in #109; flushed speech contributes to that measurement.
- Stop requests a worklet flush and waits for its remaining partial block and
  acknowledgement before closing the port. A 1 s timeout releases resources
  even if the worklet stalls. Cancel closes the port immediately and discards
  pending PCM. Stop, Cancel, and failed setup disconnect created nodes, stop
  every track, and close the audio context. Cleanup is idempotent.
- `WhisperClient` sends one inference request at a time. Committed speech
  queues in capture order; provisional requests remain replaceable. A slow
  worker does not stop capture or reorder committed text. A failed, empty, or
  filtered commit keeps its already displayed provisional text if available;
  otherwise that segment contributes no text and the queue continues. Live
  commits have no automatic retry loop. The saved recording's final pass and
  existing explicit Retry flow provide recovery.
- Each live capture passes cancellation signals to its requests. Cancel removes
  queued audio and suppresses late results and diagnostics. An inference that
  has already started cannot be interrupted safely by this worker API, so it
  keeps its slot until its response arrives. A subsequent capture waits for
  that slot. Stop cancels obsolete provisional work while draining commits.
  Repeated `finish()` calls share the same completion promise. Settled commit
  promises are removed rather than retained for the entire lecture.

## Automated verification

Run with Node 24.13.0 and npm 11.6.2:

```sh
npm test
npm run typecheck
npx oxlint
npx oxfmt --check <changed-files>
npm run package
```

After rebasing, the suite passed: **33 test files, 423 tests**. Tests use synthetic samples,
mocked media APIs, and mocked inference; they do not download a model.
Type checking, lint, and formatting of changed files passed. Packaging passed
for macOS arm64. The first sandboxed packaging attempt built the Vite bundles
but failed while fetching Electron with `TypeError: fetch failed`; the retry
with network access completed. This produced an app bundle, not a signed or
notarized installer.

- `segmenter.test.ts`: silence, noise, continuous speech, boundary gaps,
  configurable cut thresholds, and an oversized input with a later pause.
- `pcm-tap.worklet.test.ts`: executes the actual worklet source, transfers and
  detaches buffers, varies render quantum sizes, verifies stereo averaging,
  flushes an exact-size/empty/partial tail, and stops processing after flush.
- `microphone.test.ts`: stream handoff, 16 kHz context selection, sample-based
  timing, Stop tail delivery, Cancel, flush timeout, racing Stop/Cancel, setup
  failure, and resource release.
- `live.test.ts`: silence skipping, trailing speech, ordered output even when
  a mocked transcriber resolves out of order, failure/fallback policy,
  cancellation, repeated finish, and a 31 s batched input.
- `live-queue.test.ts`: uses the real captioner and client with a fake worker.
  Capture proceeds through 23.4 s of speech/pauses while inference is held;
  commits drain and reach the task-suggestion callback once in order,
  unexpected response IDs are ignored, and cancellation
  drops a backlog before the next recording can use the worker.
- `whisper-client.test.ts`: request serialization, queued/running cancellation,
  listener cleanup, model-switch busy state while a cancelled inference still
  runs, and stale messages/errors from a previous worker generation.

## Original Electron runtime check (October 28, 2026)

macOS 26.6.2 arm64, Electron 44.7.0, a separate temporary user-data profile,
and Chromium's synthetic media device. No physical microphone or student data
was used. `npm start` launched successfully. Its existing Vite warning was:

```text
Your Vite config uses features that are unsupported by configLoader: 'native'
__dirname (vite.renderer.config.mts:9:41). Use import.meta.dirname instead
```

The runtime check called the actual microphone module in the running renderer:
44.1 kHz input became 16 kHz PCM; 13 blocks contained 19,328 samples, including
a final 128-sample tail. Sequence/timing ranges were contiguous. Stop completed
in 3 ms, produced 6,607 encoded bytes, ended the track, closed the audio context,
and delivered no later blocks. A second capture's Cancel also ended its track,
closed its context, and delivered no later blocks.

The app walkthrough accepted the first-run disclosure, started with live
captions on, cancelled back to idle with no history row, started again, stopped
and saved a synthetic clip, and played it. Model loading progress appeared and
the final pass completed with the GPU label. The fake signal is not speech and
does not establish transcription accuracy.

## Rebase verification (November 5, 2026)

The rebase preserves `main`'s always-on speech-validation tap, the
`?url&no-inline` worklet asset required by its CSP, model-specific workers and
idle-only model disposal, professor-permission flow, and live task-suggestion
delivery. No security settings or shared contracts were changed. The packaged
renderer contains the existing CSP and a separate `pcm-tap.worklet-*.js` asset.

The full 423-test suite, typecheck, oxlint, and macOS arm64 packaging passed.
Initial integration failures were fixture mismatches: two task-suggestion
calls lacked the new timing argument (`TS2554: Expected 2 arguments, but got 1`),
and a committed-segment test still selected requests with no options
(`TypeError: Cannot read properties of undefined (reading 'resolve')`). Their
fixtures now pass timing and distinguish provisional requests by `replaceable`.
Packaging again required network access after `TypeError: fetch failed` in the
sandbox.

`npm start` launched with a new temporary profile and Chromium's fake audio
device. The actual renderer's capture module resampled 44.1 kHz input to
16 kHz and delivered 29,440 samples in 19 blocks, including a 640-sample tail,
with contiguous sequence/timing ranges. Stop took 1 ms and produced 17,315
encoded bytes. Stop and Cancel ended tracks and closed contexts without late
PCM. A separate capture with captions off also used 16 kHz, returned a finite
speech measurement, and released its track/context. The first harness run
failed `assert(result.blocks > 10 && result.encodedBytes > 0)` because a fixed
startup delay did not guarantee that much captured audio; it now waits for
captured blocks, with a bounded timeout, before checking the tail.

The disclosure and professor-permission states were inspected. The full UI
record/Stop/playback cycle was not repeated in this pass; the direct runtime
check used only synthetic input, and inference remained mocked in the tests.
The original smoke test above is historical evidence, not a new quality check.

## Real speech check (November 5, 2026)

The real `onnx-community/whisper-base.en` worker ran on WebGPU with an fp16
encoder. A 14.711 s fixture used the installed macOS Samantha voice, with
silence before, between, and after these synthetic sentences:

> Today we are studying sorting algorithms. Please read chapter three before
> the next class. The homework is due Friday at noon. Bring your completed
> worksheet to the lab.

The fixture was injected through a native 48 kHz Web Audio media stream in a
temporary Electron profile. Only the microphone source was substituted:
MediaRecorder, the 16 kHz resampler, AudioWorklet, segmenter, client, and Whisper
worker were the actual app modules. Electron's sandbox stayed enabled. No
physical microphone, student data, or task-extraction model was involved.

- Live captions: 45 updates and three ordered speech segments; all 28 words
  matched after case/punctuation normalization. The task-suggestion callback
  received the same committed text in order. This checks callback delivery,
  not task-extraction quality.
- Stop: 3 ms, 90,083 encoded bytes, and 9,380 ms measured speech. The final
  recording pass took 444 ms and also matched all 28 words, including the
  chapter, Friday-at-noon deadline, and worksheet phrases.
- Cancellation: actual captured PCM was queued into a second live captioner
  using the same real worker. Cancelling during active inference produced no
  late caption updates or delivered segments and returned no cancelled text.
  The running inference released its slot after 175 ms. A subsequent full
  transcription on the same client again matched all 28 words.

The first file-backed fake-microphone harness was invalid because Chromium
could not read that input under its sandbox. It was replaced with the native
media-stream injection above. A subsequent temporary-harness TypeError was
corrected before the successful cancellation check. Neither required product
code changes. This short synthesized fixture does not establish natural
speech, classroom noise, or long-session accuracy.

Remaining checks: physical microphone release/OS indicator, natural-speech
quality, Windows/Linux runtime behavior, and sustained 75-minute CPU/GPU/memory
use. The live input window is bounded; committed audio can still accumulate
when inference is slower than capture. This is not evidence of bounded memory
for a whole lecture. Saved-lecture bounded decoding remains #5; the P0 pilot
and cross-platform gates remain #3/#13/#14/#16.

## Main refresh verification (November 15, 2026)

Rebased onto `main` at `e90c71e`, including the README/demo refresh and offline
packaging support from #120, #121, and #125. There were no conflicts.
`git range-diff` confirmed both existing feature commits retained identical
patches. No audio, transcription, dependency, shared-contract, or security
changes were needed for compatibility with the new base.

With Node 24.13.0 and npm 11.6.2, all 33 test files / 423 tests and typecheck
passed. Oxlint, changed-file formatting, and `git diff --check` passed, and
`npm run package` completed for macOS arm64 without a download failure.

`npm start` launched with an isolated temporary profile and the existing Vite
`__dirname` warning quoted above (now at `vite.renderer.config.mts:44:41`).
A native synthetic 48 kHz media stream replaced only `getUserMedia`; the actual
capture, resampler, worklet, recorder, and decoder ran with Electron's sandbox
enabled. The check received 19,712 samples in 13 blocks at 16 kHz, including
a 512-sample tail, with contiguous sequence/timing ranges. Stop took 4 ms,
produced 9,113 encoded bytes, and the saved blob decoded to 19,200 samples.
Stop and Cancel ended tracks and closed contexts without later PCM. With
captions off, the tap still ran at 16 kHz and measured 840 ms of synthetic
speech before releasing its resources.

This refresh did not repeat the November 5 real-Whisper accuracy check or a
full UI walkthrough. Its synthetic waveform verifies capture and cleanup,
not speech recognition quality. The physical-microphone, long-session, and
cross-platform limitations above still apply; this remains part of #6.

## API references checked

- [Web Audio sample-rate behavior](https://www.w3.org/TR/webaudio-1.0/#dom-baseaudiocontext-samplerate)
- [AudioWorklet render quanta](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletProcessor/process)
- [MessagePort transfer and closure](https://developer.mozilla.org/en-US/docs/Web/API/MessagePort)
- [AbortSignal lifecycle](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal)
- [Electron device access](https://www.electronjs.org/docs/latest/tutorial/devices)
- [Vite asset imports](https://vite.dev/guide/assets)
- [React effect cleanup](https://react.dev/reference/react/useEffect)
- [Transformers.js pipelines](https://huggingface.co/docs/transformers.js/api/pipelines)
