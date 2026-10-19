# Privacy, model, storage, and limitations

This page separates current behavior from planned pilot behavior. Statements
about the design are not evidence that the corresponding feature is complete.

## What the current rebuild does

- The running notebook preview saves sessions, notes, manually managed to-dos,
  and the workspace name in renderer `localStorage` under
  `catch-notebook-v1`.
- Initial notebook content and `src/workspace/fixtures.ts` are synthetic. The
  default recording workspace displays those in-memory fixtures and simulated
  recording states; it does not capture audio or run a model.
- The integrated consent preview stores an accepted/declined choice under
  `catch-workspace-consent-v1`. No real student audio or lecture content is
  included in the repository.
- The current preload is empty. There are no main-process IPC handlers,
  database writes, audio files, model downloads, or Google integrations in the
  running app.
- No recording-level playback or complete deletion control is available. A
  contributor may clear the preview through browser/application data, but that
  is not the product deletion experience required by issue #11.

## Planned local model

Issue [#5](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/5)
plans to use
[`onnx-community/whisper-base.en`](https://huggingface.co/onnx-community/whisper-base.en),
an ONNX version of the English Whisper base model that can be loaded with
Transformers.js.

The intended first-use behavior is:

1. Catch clearly explains that transcription requires a one-time model-file
   download.
2. The model host receives an ordinary request for model assets; Catch does not
   attach audio, transcripts, notes, or task content to that request.
3. The downloaded assets are cached on the device and reused for later local
   inference, including offline use when the cache is complete.
4. Settings/storage UI will show the actual cache location and provide any
   removal control only after the implementation is known and tested.

The rebuild does not yet include `@huggingface/transformers`, a cache path, a
download progress UI, WebGPU/WASM inference, or offline-cache evidence. The
exact asset size, cache location, and fallback performance must therefore be
documented by #5 rather than guessed here.

## Planned local storage and deletion

Issue [#4](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/4)
owns SQLite, local audio paths, preferences, and the validated preload/IPC
implementation. Issue [#11](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/11)
owns reopening, playback, and permanent recording deletion.

The shared contract requires a recording delete to remove audio, transcript,
tasks, and the database row. It is designed to succeed when the record is
already gone so an interrupted deletion can be retried. That contract is not
proof that files are currently deleted; filesystem and restart evidence must be
recorded by #11 and audited by #16.

## Network and privacy boundary

The MVP must not send student audio, transcripts, notes, or tasks to a Catch
server. There is no Catch backend in the current repository. The
`DiagnosticEvent` contract restricts diagnostic event/detail tokens and rejects
sentence-like or path-like detail. `AppError.message` is only length-bounded,
so the schema alone cannot prevent private content from being logged.
Implementations must never put lecture text, task titles, audio, or user paths
in error messages, and issues #10 and #16 must verify the emitted logs.

Two future network boundaries are intentionally narrow:

- A model download may retrieve model files, never upload lecture content.
- P2 Google Tasks/Calendar integrations may send only task metadata that the
  student explicitly selects and approves. They must be optional and must not
  weaken the local core workflow or silently send a transcript.

## Consent requirements

- The student must have the instructor's or speaker's permission before
  recording and must follow applicable school policy and law.
- Opening Catch or accepting the disclosure must not start the microphone.
- Catch requests microphone access only as part of an explicit start action.
- The UI must visibly announce recording state and release the microphone after
  stop, cancel, failure, and application exit.
- Exported copies are outside recording deletion and must be deleted separately.

Issue #2 tracks the first-run disclosure/workspace acceptance criteria; its
preview is integrated in the current app. Issue #86 tracks the broader
privacy-policy and lecture-recording-consent language.

## Evidence-based limitations

- **Recording duration:** the 75-minute target is unverified. Chunk schemas and
  mocks do not prove bounded memory or durable long recordings.
- **Transcription:** no real-model inference has been run in the rebuild. Noise,
  accents, overlapping speakers, microphone quality, and technical vocabulary
  can reduce accuracy. Students must verify deadlines against official course
  sources.
- **Task extraction:** the current notebook tasks are synthetic or manually
  entered. Accuracy and deduplication have not been measured.
- **Hardware:** no minimum CPU, memory, or GPU has been established. Planned
  WebGPU and WASM paths need real-device measurements.
- **Platforms:** only the source/check workflow on macOS arm64 and Ubuntu CI are
  currently recorded. Windows and real Linux desktop installation remain
  unverified.
- **Releases:** the macOS bundle has only an ad-hoc signature; no Developer ID
  signed/notarized macOS release or signed Windows installer is available.
- **Accessibility:** the rebuild includes keyboard-tested components, but a
  complete keyboard, screen-reader, zoom, and contrast audit remains open.

See [installation](installation.md) and [verification evidence](verification.md)
for dated build results.
