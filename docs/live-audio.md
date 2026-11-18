# Live audio verification (#6)

The [live-caption flow](transcription.md#live-captions-6) describes capture,
segmentation, queueing, cancellation, and failed-segment fallback. This page
records verification for the implementation rebased onto `main` at `76ea95f`.

## Automated checks — November 18, 2026

- Environment: Node 24.13.0, npm 11.6.2.
- Acceptance tests: **7 files / 175 tests passed** using synthetic
  samples and mocked media/model boundaries. The worklet tests execute its
  actual source and verify buffer transfer/detachment.
- Coverage: configurable pause/forced-cut boundaries, silence/noise gating,
  stereo-to-mono mixing, sample timing, partial tails, Stop/Cancel cleanup,
  ordered delivery, slow inference, unexpected responses, cancellation across
  recordings, and failed-segment fallback/drop behavior. Review regressions
  cover Stop-time PCM clipping, unmount/storage cancellation during Stop,
  throwing callbacks, metadata validation, and a 3,000-request abort group.
- Typecheck, oxlint, changed-file formatting, and `git diff --check` passed.
  Oxlint reported two existing `unicorn(no-useless-spread)` warnings in
  `src/tasks/split-onnx.test.ts` (lines 140 and 188).

Project checks:

```sh
npm test
npm run typecheck
npx oxlint
npx oxfmt --check <changed-files>
npm run package
```

Acceptance rerun:

```sh
npx vitest run \
  src/audio/segmenter.test.ts \
  src/audio/pcm-tap.worklet.test.ts \
  src/audio/microphone.test.ts \
  src/transcription/live.test.ts \
  src/transcription/live-queue.test.ts \
  src/transcription/whisper-client.test.ts \
  src/workspace/recording-workspace.test.tsx --reporter=verbose
```

## Electron capture and packaging — November 18, 2026

- `npm run package` passed for macOS arm64. The app bundle retains its CSP
  and separate `pcm-tap.worklet-*.js` asset; signing/notarization was not tested.
- `npm start` used an isolated profile and a native synthetic 48 kHz stream
  substituted at `getUserMedia`. The actual recorder, resampler, worklet,
  and decoder ran with Electron's sandbox enabled.
- Capture delivered 36,736 samples in 23 blocks at 16 kHz, including a
  1,536-sample tail, with contiguous sequence/timing ranges.
- Stop took 1 ms; its 17,391-byte encoded blob decoded to 35,520 samples.
  Stop and Cancel ended tracks and closed contexts without late PCM.
- With captions off, the tap still ran at 16 kHz, measured 1,620 ms of synthetic
  speech, and released its resources.
- A separate delayed-flush run observed raw post-Stop frames while Stop waited
  1,006 ms for its timeout. None crossed the fixed audio-clock boundary into
  the captioner; sequence/timing and resource cleanup still passed. Inference
  was mocked for this captioner integration check.
- Startup succeeded with the existing Vite warning about `__dirname` under
  `configLoader: 'native'` at `vite.renderer.config.mts:44:41`.
- This check did not repeat inference or a full UI walkthrough. An earlier
  October 28 synthetic UI check exercised disclosure, record/Cancel,
  record/Stop/save, and playback; that evidence predates the current rebase.

## Real Whisper check — November 5, 2026

- Environment: macOS 26.6.2 arm64, Electron 44.7.0, WebGPU with an fp16 encoder,
  `onnx-community/whisper-base.en`.
- Input: a 14.711 s fixture from the macOS Samantha voice, injected through a
  native 48 kHz stream in a temporary profile. Only the microphone source was
  substituted; capture through the real Whisper worker ran with the sandbox
  enabled. No physical microphone, student data, or task-extraction model was
  involved.
- Fixture, with silence before, between, and after the sentences:

  > Today we are studying sorting algorithms. Please read chapter three before
  > the next class. The homework is due Friday at noon. Bring your completed
  > worksheet to the lab.

- Live and final transcription each matched **28/28 words** after
  case/punctuation normalization. Live output had 45 updates and three ordered
  speech segments; the task-suggestion callback received that committed text.
- Stop took 3 ms, produced 90,083 encoded bytes, and measured 9,380 ms of
  speech. Final inference took 444 ms.
- Cancelling a second captioner's captured-PCM backlog during real inference
  produced no late updates, delivered segments, or cancelled text. The worker
  slot drained after 175 ms; another transcription again matched 28/28 words.

## Limits and issue completion

- Automated mocks and short synthetic fixtures do not establish classroom
  accuracy, task-extraction quality, or sustained performance.
- Physical-microphone release/OS indicators, natural speech and classroom
  noise, Windows/Linux runtime, and 75-minute CPU/GPU/memory checks remain.
- The live input window is bounded; queued committed audio can accumulate
  when inference falls behind. Whole-lecture memory bounds are unproven.
  Bounded saved-lecture decoding remains #5; pilot checks remain
  #3/#13/#14/#16.
- After review and merge, the owner and reviewer can close #6 if its checklist
  is satisfied by the recorded evidence and limitations. The issue does not
  explicitly require a successful 75-minute run on every OS for closure.

## API references

- [Web Audio sample-rate behavior](https://www.w3.org/TR/webaudio-1.0/#dom-baseaudiocontext-samplerate)
- [AudioWorklet render quanta](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletProcessor/process)
- [Audio-clock time](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/currentTime)
- [Worklet frame clock](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletGlobalScope/currentFrame)
- [MessagePort transfer and closure](https://developer.mozilla.org/en-US/docs/Web/API/MessagePort)
- [AbortSignal lifecycle](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal)
- [Electron device access](https://www.electronjs.org/docs/latest/tutorial/devices)
- [Vite asset imports](https://vite.dev/guide/assets)
- [Transformers.js pipelines](https://huggingface.co/docs/transformers.js/api/pipelines)
