# Local transcription (#5)

Catch transcribes recordings on the device with
[`onnx-community/whisper-base.en`](https://huggingface.co/onnx-community/whisper-base.en)
through Transformers.js 4.3.1 in a Web Worker. Audio and transcripts never
leave the device; the only network traffic is the one-time model download from
the Hugging Face Hub.

## Flow

1. Stop hands the recorded clip to `decodeForWhisper` (`src/audio/decode.ts`).
   `decodeAudioData` on a 16 kHz `OfflineAudioContext` decodes and resamples
   with the browser's band-limited resampler. Multi-channel audio is rendered
   into one channel using the Web Audio "speakers" down-mix (stereo becomes
   (L + R) / 2). Mono input skips the second render. Offline contexts never open
   an output device.
2. `WhisperClient` (`src/transcription/whisper-client.ts`) creates the worker on
   first use and keeps it, so the model stays loaded between recordings. It
   sends one request at a time and transfers the audio buffer. A
   `replaceable` request supersedes waiting replaceable ones, which live
   captions will use to process only the latest audio.
3. The worker (`whisper.worker.ts`) delegates to `createWhisperEngine`, which
   picks the backend, loads the model once (a failed load can be retried) and
   runs inference with 30 s windows, 5 s stride and timestamps. Results use
   `TranscriptionResult` from `src/shared/contracts.ts`.
4. Errors are typed (`download-failed`, `init-failed`, `invalid-audio`,
   `inference-failed`) and their messages never contain audio or transcript
   text. A failed recording keeps its clip and offers Retry.

## Backend and precision

| Condition                         | Backend | Encoder | Decoder | Download |
| --------------------------------- | ------- | ------- | ------- | -------- |
| WebGPU adapter with `shader-f16`  | WebGPU  | fp16    | q4      | ~165 MB  |
| WebGPU adapter without it         | WebGPU  | fp32    | q4      | ~206 MB  |
| No adapter, or a fallback adapter | WASM    | q8      | q8      | ~77 MB   |

Whisper's encoder is sensitive to quantization, so WebGPU never uses q8 for it.
Fallback adapters (SwiftShader) run on the CPU and are rejected.

On Linux, `main.ts` adds `--enable-unsafe-webgpu` and
`--enable-features=Vulkan`. Without both, Chromium offers no adapter or only
SwiftShader on most GPUs. macOS and Windows enable WebGPU by default.

## Offline use

- Model files are cached with the browser Cache API (`transformers-cache`),
  per origin: the dev server and the packaged `file://` app have separate
  caches.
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

The packaged app contains no `node_modules` (`onnxruntime-node` from the
Transformers.js dependency tree is not bundled); the asar holds the worker and
the ONNX runtime assets.

## Not yet covered

- Long lectures: the whole clip is decoded in memory (~288 MB of 16 kHz PCM for
  75 minutes, plus decoding overhead). Bounded chunked decoding is the remaining
  #5 section.
- macOS and Windows backends, integrated laptop GPUs, and natural-speech
  accuracy are unverified.
- Live captions (phase 3) will reuse the client's `replaceable` requests and
  should call `load()` when recording starts so the first caption is not slowed
  by model loading.
