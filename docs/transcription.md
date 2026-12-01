# Local transcription (#5)

Catch transcribes recordings on the device with one of two explicitly reviewed
English Whisper models through Transformers.js 4.3.1 in a Web Worker. Audio
and transcripts never leave the device; the only network traffic is model-file
downloads from the Hugging Face Hub.

## Supported models and selection (#85)

| Setting              | Exact model ID                                                                            | Use                                                      | Approximate first download¹ |
| -------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------- | --------------------------- |
| Whisper Base English | [`onnx-community/whisper-base.en`](https://huggingface.co/onnx-community/whisper-base.en) | Default; preferred balance of quality and speed          | 80–210 MB                   |
| Whisper Tiny English | [`onnx-community/whisper-tiny.en`](https://huggingface.co/onnx-community/whisper-tiny.en) | Faster and lighter, but normally less accurate than Base | 44–123 MB                   |

¹ The exact files depend on the selected backend and precision. Before an
uncached switch, Catch uses Transformers.js
[`ModelRegistry`](https://huggingface.co/docs/transformers.js/api/utils/model_registry)
to calculate the bytes missing for that device and asks for confirmation.
Arbitrary model IDs are not accepted by the shared preference schema or the
worker.

The active model is visible in Settings and persists in SQLite. A switch is
allowed only while the recorder and transcription queue are idle. Catch probes
cache state in a short-lived worker, then disposes the active pipeline and waits
for its acknowledgement before starting the replacement. The preference is
saved only after the replacement loads. A download or initialization failure
restores the previous selection, leaves Settings open and can be retried. A
terminated worker's late messages are ignored.

Changing the model affects live captions and full-pass transcription for future
work only. Existing transcripts and tasks are not rewritten; retranscription is
still an explicit Retry action.

## Flow

1. Stop hands the recorded clip to `decodeForWhisper` (`src/audio/decode.ts`).
   `decodeAudioData` on a 16 kHz `OfflineAudioContext` decodes and resamples
   with the browser's band-limited resampler. Multi-channel audio is rendered
   into one channel using the Web Audio "speakers" down-mix (stereo becomes
   (L + R) / 2). Mono input skips the second render. Offline contexts never open
   an output device.
2. `WhisperModelController` (`src/transcription/model-controller.ts`) owns the
   active model-specific `WhisperClient`. The client creates its worker on first
   use and keeps it, so the model stays loaded between recordings. It sends one
   request at a time and transfers the audio buffer. A `replaceable` request
   supersedes waiting replaceable ones, which live captions use to process only
   the latest audio.
3. The worker (`whisper.worker.ts`) delegates to `createWhisperEngine`, which
   picks the backend, loads the model once (a failed load can be retried) and
   runs inference with timestamps. Audio over 30 s would be split into 30 s
   windows with a 5 s stride, but the full pass after Stop sends speech slices
   of at most 28 s instead (see [Full pass by speech slices](#full-pass-by-speech-slices)).
   Results use `TranscriptionResult` from `src/shared/contracts.ts`.
4. Errors are typed (`download-failed`, `init-failed`, `invalid-audio`,
   `inference-failed`) and their messages never contain audio or transcript
   text. A failed recording keeps its clip and offers Retry.

## Backend and precision

| Condition                         | Encoder       | Decoder    | Base download | Tiny download |
| --------------------------------- | ------------- | ---------- | ------------- | ------------- |
| WebGPU adapter with `shader-f16`  | WebGPU, fp16  | WebGPU, q4 | ~169 MB       | ~107 MB       |
| WebGPU adapter without it         | WebGPU, fp32  | WebGPU, q4 | ~210 MB       | ~123 MB       |
| Intel adapter (any OS)            | WebGPU, fp16¹ | WASM, q8   | ~98 MB        | ~51 MB        |
| No adapter, or a fallback adapter | WASM, q8      | WASM, q8   | ~80 MB        | ~44 MB        |

¹ fp32 (~136 MB) without `shader-f16`.

Whisper's encoder is sensitive to quantization, so WebGPU never uses q8 for it.
Fallback adapters (SwiftShader) run on the CPU and are rejected.

On Intel GPUs the decoder runs on WASM (`wasmDecoderVendors` in
`whisper-engine.ts`). On an Iris Xe laptop (Fedora 44, Mesa 26.2.4), ONNX
Runtime's WebGPU decoder returned near-empty or garbled text that changed from
run to run, while the WebGPU encoder was correct. Precision, graph
optimizations, hiding the `subgroups` feature or the Intel vendor, Dawn Vulkan
toggles, dispatch batching, buffer cache modes and ONNX Runtime 1.30 vs the
1.31 nightly made no difference; moving any one of several op types to the CPU
fixed it, which points to a GPU synchronization or buffer-lifetime bug rather
than one kernel. It matches
[onnxruntime#24442](https://github.com/microsoft/onnxruntime/issues/24442)
(wrong WebGPU results in Electron on Intel). The split transcribes a 4–15 s
slice in 0.8–1.9 s there, against 3–4 s on WASM alone. AMD GPUs are
unaffected.

On Linux, `main.ts` adds `--enable-unsafe-webgpu` and
`--enable-features=Vulkan`. Without both, Chromium offers no adapter or only
SwiftShader on most GPUs. macOS and Windows enable WebGPU by default.

## Multi-threaded WASM

WASM threads need `SharedArrayBuffer`, which requires cross-origin isolation:
COOP `same-origin` and COEP `require-corp` response headers. `file://` responses
cannot carry them, and adding them with `webRequest.onHeadersReceived` did not
isolate the page and stopped the model from starting. So the packaged renderer
is served from a privileged `app://catch/` scheme (`src/main/app-protocol.ts`)
that sets the headers on every response and refuses paths outside the renderer
directory. The Vite dev server sets the same headers. `wasmThreads` then uses
half the logical CPUs, up to 4, and one thread if the page is not isolated.

Node reports every custom-scheme URL's origin as `null`, the same as `data:` and
`file:` URLs, so the IPC and permission checks compare the scheme, host and path
rather than origins. Moving to a new origin means the model downloads once more
for an existing install; recordings in main-process storage are unaffected.

Measured November 3, 2026, in the packaged Linux app on a Ryzen 7 9800X3D with
`--disable-gpu`, using a 31.5 s espeak clip: Stop to transcript fell from 7.6 s
to 2.8 s, the renderer used 3.8 cores during that pass, and live captions read
about 0.6–1.5 s behind instead of 1.8–3.7 s. WebGPU stayed at 1.8 s. Offline use
from the cache still worked. macOS, Windows and laptop CPUs are unverified.

## Offline use

- Model files are cached with the browser Cache API (`transformers-cache`),
  per origin: the dev server and the packaged `app://catch` app have separate
  caches.
- Cache checks use the exact task/model/device/dtype tuple. Cached models load
  with no network access; an uncached offline check or load shows an actionable
  connection error and keeps the previous selection.
- Aggregate `progress_total` byte events drive one progress bar. Cached reads
  also emit progress, so the UI says "preparing" rather than claiming every
  byte is being downloaded.
- Transformers.js would load the ONNX runtime
  (`ort-wasm-simd-threaded.asyncify.{mjs,wasm}`, ~27 MB) from a CDN. The worker
  imports both files as Vite assets and sets `wasmPaths`, so they ship inside
  the app.

## Real-model check

October 18, 2026, Fedora Linux, AMD Radeon RX 9060 XT (RDNA 4, Vulkan),
16 CPU threads. Input: a 31.5 s synthetic lecture generated with `espeak-ng`
(no real recordings), played into the app in place of the microphone.

| Run                                      | Backend     | Stop → transcript |
| ---------------------------------------- | ----------- | ----------------- |
| Dev, empty cache (includes download)     | WebGPU fp16 | 5.3 s             |
| Dev, offline (DNS blocked), cached       | WebGPU fp16 | 3.0 s             |
| Dev, `--disable-gpu` (includes download) | WASM q8     | 9.3 s             |
| Packaged, empty cache                    | WebGPU fp16 | 5.3 s             |
| Packaged, offline, cached                | WebGPU fp16 | 2.8 s             |

Per-pass inference (median of 3, warm model) from the earlier benchmark:
2 s audio in 148 ms (WebGPU fp16) vs 1,517 ms (WASM q8); 10 s in 363 ms vs
1,903 ms; 30 s in 833 ms vs 2,770 ms.

Accuracy on the robotic espeak voice is mediocre for every backend ("time and
pace" for "time and space"); WASM q8 degraded further at the end of the clip.
This is a speed check, not a quality verdict: re-check with natural speech.

### Model-switch check

October 26, 2026, macOS 26.6.2, Apple M5. Input: a 4.64 s synthetic
macOS-voice fixture (15 reference words; no real recording or student data).
The repeatable command-line check used Transformers.js 4.3.1 with q8 on its
Node CPU backend; these timings compare the models but do not represent the
Electron WebGPU/WASM policy above.

| Model | First load | Cached load | Inference | Word errors |
| ----- | ---------- | ----------- | --------- | ----------- |
| Base  | 14.19 s    | 307 ms      | 462 ms    | 0 / 15      |
| Tiny  | 7.42 s     | 209 ms      | 310 ms    | 0 / 15      |

With remote models disabled and `local_files_only` enabled, both cached models
produced the same 0/15 result (Base: 308 ms load + 462 ms inference; Tiny:
211 ms + 319 ms). In the Electron app, an idle Base → Tiny → Base switch was
also exercised: the uncached Base path displayed a 209 MB confirmation and
byte progress, both models initialized, the selection persisted after each
switch, and Base was restored as the active setting. No microphone or saved
recording was used for this check.

This single clear synthetic sentence does not establish natural-speech
accuracy. Tiny's quality trade-off still needs classroom-like speech, accents,
noise and longer samples on macOS, Windows and Linux.

### November 4, 2026 - rebase and cache regression check

Rebased onto `main` at `13ad45b`, preserving silent/short recording rejection,
the isolated packaged renderer, and the existing WASM thread policy. On macOS
26.6.2 arm64 with Node.js 24.13.0:

- `npm test`: 22 files and 245 tests passed; typecheck and lint passed.
- macOS arm64 packaging passed after the worker changes.
- A clean temporary Electron profile completed Base → Tiny → Base, showing
  uncached download confirmation and byte progress. A full restart retained
  Tiny as the active model. Cached switching succeeded after the fix below.
- With Chromium's fake audio device, both models completed live and final
  transcription, and Settings disabled model switching during recording.
  Previously saved synthetic recordings remained unchanged after switching.
- DevTools Offline mode cancelled the development server's worker-module
  request before inference. The app showed "The speech model could not be
  started. Please retry." Restoring connectivity and retrying succeeded. This
  attempt does not establish packaged Electron offline behavior.
- Both cached q8 models transcribed a new 6.45-second synthetic macOS-voice
  fixture on the Node CPU backend with remote models disabled and
  `local_files_only` enabled: Base loaded in 284 ms and inferred in 528 ms;
  Tiny loaded in 196 ms and inferred in 342 ms. Each made 1 word error out of
  15 reference words. These are CPU comparison measurements, not Electron
  WebGPU/WASM accuracy measurements.

Manual switching exposed a Transformers.js 4.3.1 registry mismatch: cache file
discovery calls Whisper's encoder session `model`, while loading uses
`encoder_model`. Without an alias, the registry inspected the fp32 encoder
after an fp16 encoder had already been cached, causing an unnecessary download
prompt and preventing cached offline switching. `whisperCacheOptions` supplies
the alias for cache inspection. Regression tests use the installed registry
with a synthetic config and no downloads to check both models' encoder/decoder
filenames for fp16, fp32, split Intel, and WASM plans.

The live-recording UI checks used generated device audio, which can produce
hallucinated words; they verify wiring and persistence, not speech quality.
Real microphone quality, natural classroom speech, Windows/Linux switching,
and the full 75-minute workflow remain unverified by this pass.

The packaged app contains no `node_modules` (`onnxruntime-node` from the
Transformers.js dependency tree is not bundled); the asar holds the worker and
the ONNX runtime assets.

## Not yet covered

- Long lectures: the whole clip is decoded in memory (~288 MB of 16 kHz PCM for
  75 minutes, plus decoding overhead). Bounded chunked decoding is the remaining
  #5 section.
- macOS and Windows backends, integrated laptop GPUs, and natural-speech
  accuracy are unverified.

## Live captions (#6)

Live captions are on by default (`Preferences.liveTranscript`, toggled in the
recorder card) and change nothing about the recording itself.

1. With captions on, `startMicrophone` runs its `AudioContext` at 16 kHz
   (Chromium resamples the 48 kHz track) and adds `pcm-tap.worklet.js`, an
   AudioWorklet with no outputs that posts 100 ms mono blocks. Blocks carry
   sequence numbers and sample-based timing. Stop flushes the final partial
   block before detaching the tap, clipping delayed blocks at the Stop-time
   audio-clock boundary; Cancel discards them immediately. The captioner
   validates sequence and timing continuity before accepting each block.
2. `LiveCaptioner` (`src/transcription/live.ts`) keeps a window of at most
   ~15 s. Whenever the worker is free and 300 ms of new audio has arrived, it
   re-transcribes the window as a `replaceable` request: the result is the
   grey provisional text.
3. `findCut` (`src/audio/segmenter.ts`) looks for a pause of at least 400 ms
   once the window passes 8 s, and forces a cut at the quietest point of the
   last 3 s at 15 s (see [Live commit length](#live-commit-length)). The audio before the cut is committed with a normal
   request, which is never dropped; committed text is shown in seq order and
   the provisional text stays on screen until its commit lands.
4. Audio without enough speech is never sent to the model, speech is trimmed
   of surrounding noise, and invented text is filtered (see "Noise and
   invented text" below).
5. A commit never erases text the user already saw. If it fails, comes back
   empty or is filtered, the provisional text for the audio before the cut
   (by Whisper chunk timestamps) is kept as that segment's text. A slice that
   misses the 250 ms speech minimum on its own is still sent when the
   provisional pass heard words in it: a distant lecturer can sit just above
   the noise floor. In dev builds each commit logs a `[live] commit` line
   with numbers only (outcome, slice and speech ms, floor, threshold, text
   lengths) for tuning against real rooms.
6. Recording start calls `load()`, so captions are not held up by loading the
   model. The label shows loading progress, then "Live · ~N s behind".
7. After Stop, the full-clip transcription replaces the live text. If it fails
   or returns nothing, the live text is kept and an alert says so.

Cancellation removes that capture's queued requests in one pass. Cancelling
or unmounting during Stop's tail drain also cancels the captioner and prevents
the upload from being finalized. A running inference
retains its worker slot until it replies, but its cancelled result is ignored;
the next capture cannot overlap it. There is no automatic live retry; the saved
recording's final pass and explicit Retry provide recovery. Repeated `finish()`
calls share completion. See [live audio verification](live-audio.md) for test
coverage, runtime evidence, and limitations.

Quiet frames (for finding cuts) are below max(0.002, min(2.5 × the
15th-percentile frame RMS, 0.35 × the median)), so pauses are found in noisy
rooms without continuous speech reading as quiet.

### Noise and invented text

Whisper turns noise into text: "Thank you.", "You", "The", or decoding loops
such as one phrase repeated 22 times. A fixed silence threshold (0.006 RMS)
let steady room noise (~0.012–0.017 RMS from a fan or headset) through, so
both live captions and the full pass invented text. Three guards apply now:

1. **Speech gate** (`speechRegion`, `NoiseFloor` in `segmenter.ts`). The
   noise floor is the 10th-percentile 30 ms frame level over the last 10 s;
   gaps between words expose the noise underneath speech. A frame is speech
   at or above max(0.006, 3 × floor), about +10 dB over the room. Audio with
   under 250 ms of speech is not sent to the model.
2. **Trimming.** Speech is sent with 200 ms before and 300 ms after it, not
   the noise beyond, because Whisper appends invented words to trailing noise.
   Committed segment timestamps follow the trimmed range.
3. **Text filters** (`hallucination.ts`). Non-speech markers are removed;
   output with few distinct word trigrams (a loop) is dropped; Whisper's stock
   noise phrases ("Thank you.", "Thanks for watching!", "You", …) are dropped
   only when the audio held under 1 s of speech, so a lecturer clearly saying
   "Thank you" is kept.

The full pass after Stop builds a speech map of the whole clip (floor taken
over the clip) before handing the samples to the worker. A clip without
speech skips the model and shows "No speech detected"; transcript chunks
whose time range (±200 ms) held under 250 ms of speech are dropped, and the
text filters apply to the rest.

Measured with a 37 s fixture of two espeak sentences in brown noise
(~0.012 RMS, ~0.017 in noise-only stretches):

|                                       | Before                                                          | After                                       |
| ------------------------------------- | --------------------------------------------------------------- | ------------------------------------------- |
| Live text in 30 s of noise-only audio | "The", "You", "So, we're going to be in the water.", a 22× loop | none                                        |
| Full pass                             | second sentence lost ("free capture free before Thursday.")     | second sentence garbled and partly repeated |

The remaining full-pass error came from Whisper merging its overlapping 30 s
windows over noisy audio, not from noise-only text. The full pass now
transcribes speech slices instead (below); this fixture hasn't been re-measured
since. Energy gating does not handle non-stationary noise (typing, chatter,
chairs) as well as a neural VAD such as Silero would.

## Full pass by speech slices

After Stop, `speechSlices` (`src/audio/segmenter.ts`) cuts the recording at
pauses into slices of at most 28 s, preferring a cut after 20 s, using the
whole clip's speech map. `transcribeSlices` (`src/transcription/full-pass.ts`)
sends each slice with at least 250 ms of speech to Whisper on its own, places
its segments on the recording's timeline, and skips the rest. Before, the whole
clip went to Whisper's own 30 s windows with a 5 s overlap, whose merging
dropped and repeated words, and noise between speech still reached the model.

Measured November 18, 2026, on the Intel i7-1165G7 laptop (WebGPU fp16 encoder,
WASM q8 decoder), through the app's real model and the same transcript filter
as the workspace. Input: the first 20 minutes of four MIT OpenCourseWare
lectures (CC BY-NC-SA, downloaded for local evaluation only, never committed),
scored against their human captions after lowercasing, removing punctuation,
speaker labels and sound tags, and writing numbers as digits. The captions are
lightly edited, so every setting's error rate is inflated by the same amount.

| Full pass                          | Word errors            | Task words¹     | Time for 80 min |
| ---------------------------------- | ---------------------- | --------------- | --------------- |
| 30 s windows, 5 s overlap (before) | 9.51% (1,096/11,527)   | 324/350 (92.6%) | 1,070 s         |
| Speech slices, ≤28 s               | 5.92% (682/11,527)     | 321/350 (91.7%) | 671 s           |
| Speech slices, ≤20 s               | 6.32%                  | 323/350         | 717 s           |
| ≤28 s with an fp32 WASM decoder    | 6.05%                  | 322/350         | 461 s           |
| **≤28 s without timestamps**       | **5.58% (643/11,527)** | 322/350         | **509 s**       |

¹ Words task detection relies on: due, exam, quiz, problem set, reading,
weekdays, numbers and similar.

Per lecture, word errors fell from 5.1%, 10.4%, 13.6% and 7.6% to 3.4%, 5.2%,
10.3% and 3.3%. Most of what remains in the third is students answering from
the audience, which the lecture microphone barely picks up. Before, Whisper
also fell into a loop there (a run of "5" over a hundred times), which the
transcript filter removed along with the real words around it.

The full pass asks Whisper for no timestamps (`transcribe(samples, {
timestamps: false })`), so each slice comes back as one segment, placed in time
by the slice itself. Whisper then skips its timestamp tokens and seek loop:
24% faster than with timestamps, and slightly more accurate. Nothing shows
segment times. Because a segment is now a whole slice, the transcript reaches
task detection a sentence at a time. Live captions keep timestamps, which
decide what provisional text belongs before a cut.

Task detection after Stop on the same four lectures (20 minutes each), with
real tasks read off the captions (8 in all: a website to read, a reading
assignment, problem sets, a final exam, signing up for problem-set partners
and warm-ups):

| Full pass            | Transcript ready | Tasks ready | Real tasks found | Other suggestions |
| -------------------- | ---------------- | ----------- | ---------------- | ----------------- |
| With timestamps      | 643 s            | 842 s       | 7/8              | about 33          |
| Without, by sentence | 513 s            | 690 s       | 6/8              | about 18          |

The task missed without timestamps was "go to the website… read the
collaboration policy". Both missed "I've already posted the first reading
assignment". With eight real tasks this is a small sample; most suggestions on
real lectures are course topics rather than tasks either way.

On 60 s of pink, brown and quiet white noise and a 120 Hz hum, the 30 s
windows produced text for all four ("So, we're going to be doing this."),
which the transcript filter then removed; speech slices sent none of them to
the model.

The fp32 decoder made no difference to accuracy here, but was faster than q8,
whose dynamic quantization costs time on the CPU. It is four times the download
(208 MB against 54 MB) and grew the renderer by nearly 1 GB in the live test
(1,904 MB against 937 MB peak); without prepacking, 1,693 MB. A q4 decoder was
slower than q8 and used 1,670 MB. On a CPU-only run (2×10 minutes), an fp32
decoder was 22% faster than q8 but likewise used about 1 GB more, so q8 stays.
`graphOptimizationLevel: 'basic'` stalled live captions. Passing several slices
at once to the pipeline gave no speedup: it still runs them one after another.
Running task detection alongside the full pass made the transcript a minute
later on 20 minutes of lecture, since both models share the GPU and CPU. Beam search isn't available: Transformers.js
4.3.1 decodes greedily. Its documented Whisper `prompt_ids` aren't used by
`generate()` either, so a vocabulary prompt would need its own decoder input.

Not verified: other GPUs (the q4 WebGPU decoder), WASM-only machines, live
captions (unchanged, they already send short slices), accents and noisier
rooms.

### Measured latency

October 18, 2026, same machine. A 34 s espeak fixture of eight sentences, each
followed by ~1.2 s of silence, was played into the app in place of the
microphone. Latency is the time from the last audible sample of a sentence to
its final word appearing in the transcript panel (polled every 50 ms).

| Backend          | Median | Worst (8 sentences) | Full pass after Stop |
| ---------------- | ------ | ------------------- | -------------------- |
| WebGPU fp16 + q4 | 166 ms | 381 ms              | 1.7 s                |
| WASM q8          | 4.1 s  | 5.0 s               | 6.3 s                |

With the speech gate (same fixture, WebGPU): median 316 ms, worst 462 ms,
full pass 1.8 s.

WebGPU meets the 2 s target with a wide margin; CPU-only machines do not. The
lag label is a lower bound: it is the age of the newest captioned audio when
its text arrives, and a word can wait up to one more pass (it read ~0.8 s on
WebGPU and 1.7–3.4 s on WASM in these runs). Live text has more errors than
the full pass ("what a time" for "one at a time"), which the full pass fixes.

### Live commit length

Text first appears from the provisional pass, so committing later doesn't hold
it back; it gives each commit more context. Measured November 18, 2026, on the
Intel i7-1165G7 laptop (WebGPU fp16 encoder, WASM q8 decoder).

Accuracy: the real `LiveCaptioner` fed the first 20 minutes of the same four
MIT OpenCourseWare lectures as [Full pass by speech slices](#full-pass-by-speech-slices),
faster than real time (commits depend only on the audio), scored on the
committed text the same way.

| Commit after, forced at   | Word errors | Task words | Median commit |
| ------------------------- | ----------- | ---------- | ------------- |
| 5 s, 15 s (before)        | 7.50%       | 314/350    | ~4 s          |
| **8 s, 15 s**             | **6.86%**   | 319/350    | ~6.4 s        |
| 10 s, 20 s                | 6.62%       | 320/350    | ~8.2 s        |
| 5 s, 15 s, 500 ms padding | 7.58%       | 313/350    | ~4 s          |

Lag: 5 minutes of one lecture played in real time through the fake
microphone, sampling the "Live · ~N s behind" label every 500 ms.

| Commit after, forced at | Median     | 90th percentile | Max        |
| ----------------------- | ---------- | --------------- | ---------- |
| 5 s, 15 s (two runs)    | 1.4, 1.5 s | 2.4, 2.6 s      | 3.6, 3.2 s |
| 8 s, 15 s (two runs)    | 1.6, 1.5 s | 2.7, 2.6 s      | 3.4, 3.4 s |
| 10 s, 20 s              | 1.7 s      | 2.9 s           | 8.6 s      |

8 s with the 15 s limit kept the lag within run-to-run variation, so it is the
default. Commits use only the text, so they also skip Whisper's timestamps
(`{ timestamps: false }`): on the same four lectures the commits took 802 s of
model time instead of 936 s, at 6.78% word errors against 6.86%, and the lag in
real time was 1.6 s median, 2.6 s at the 90th percentile and 2.9 s at most.
Provisional passes keep timestamps. A later forced cut lets the provisional window grow, and each pass
over it takes longer. Committed text, and the live task suggestions made from
it, arrive a few seconds later than before; what the student sees first does
not. Other GPUs and WASM-only machines were not measured.

Progress events fire for cached model reads as well as downloads, so the UI
says "loading" rather than "downloading".

Not covered: mid-sentence word latency, natural speech, integrated GPUs, a
75-minute session's GPU load and battery use, and macOS/Windows.
