# Privacy, model, storage, and limitations

This page describes the privacy boundary, storage behavior, and limitations of
the current `main` branch.

## Data saved on this device

- Electron main stores recording metadata, transcripts, recording-linked tasks,
  and consent/live-caption preferences in `catch.sqlite` under
  `app.getPath('userData')`. Playable audio is stored in `recordings/` there.
  These files are not encrypted by Catch. See [storage](storage.md).
- The separate notebook stores notes, sessions, manual to-dos, and the editable
  workspace name in renderer `localStorage` (`catch-notebook-v1`). It is not
  synchronized with the SQLite recording task list.
- Model files use the browser's `transformers-cache` Cache API cache. Dev and
  packaged origins have separate caches. Cache contents can be evicted, and a
  different backend/precision can require additional model files.
- Browser previews without `window.api` hold recordings in memory until
  reload. They persist only consent/live-caption settings in preview
  `localStorage`, alongside the separate notebook data.

Electron documents the platform defaults for `userData` in its
[app path reference](https://www.electronjs.org/docs/latest/api/app#appgetpathname):
macOS uses `~/Library/Application Support/catch`, Windows uses `%APPDATA%/catch`,
and Linux uses `$XDG_CONFIG_HOME/catch` or `~/.config/catch`. The runtime path
is the source of truth; the storage API returns the actual fixed targets.
Do not include a user's absolute paths in logs or bug reports.

## Model, download, and offline use

Catch currently uses
[`onnx-community/whisper-base.en`](https://huggingface.co/onnx-community/whisper-base.en)
through Transformers.js 4.3.1 in a Web Worker. It downloads model assets from
Hugging Face, shows progress, and runs inference on-device. Model requests do
not contain the recording, transcript, notes, or task content. ONNX WASM runtime
assets are bundled with the app.

The backend depends on the device: WebGPU uses an fp16/fp32 encoder and q4
decoder; Intel uses a WASM q8 decoder; the CPU fallback uses WASM q8. The
packaged renderer's isolated `app://catch` origin lets WASM use up to four
threads. Approximate model downloads range from 77 MB to 206 MB for the
documented configurations.
See [transcription](transcription.md) for exact policy, download estimates,
Fedora real-model measurements, and offline-cache evidence. Cached use requires
all files for the chosen backend/precision; first use with an incomplete cache
needs a connection. Failed transcription keeps the audio and offers Retry.

## Network and diagnostics

There is no Catch backend, telemetry, analytics, cloud sync, or Google export.
The core design keeps audio, transcripts, notes, and tasks on-device. Model
assets are downloaded, and Electron may also download spellcheck dictionaries
on Windows/Linux. See Electron's
[spellchecker documentation](https://www.electronjs.org/docs/latest/tutorial/spellchecker).
The app-wide network audit remains #16; do not treat a model-download check as
proof that every network request has been audited.

The diagnostics channel validates `DiagnosticEvent` tokens and drops invalid
events, but durable diagnostics are not implemented (#10). Dev caption logs
contain numeric timing/quality metrics and backend/device identifiers. Lecture
text, task titles, audio, and user paths must stay out of logs/error messages.

## Consent, retention, and deletion

Accepting the first-run disclosure saves consent and does not start recording.
Start rechecks consent and requests microphone access. Stop, Cancel, unmount,
and failed starts release capture resources. Obtain permission from the
instructor and other recorded participants before using Catch; the current app
does not enforce a separate per-lecture confirmation.

Saved recordings remain in app data. Cancel removes the unfinished recording,
and Stop also discards clips under one second or with no detected speech. A
crash may leave `.partial` files, and startup recovery is not implemented.
Storage implements recording deletion (audio, transcript, tasks, and row), but
there is no in-app permanent-deletion control yet (#11). Removing a notebook
session does not delete a SQLite recording. The complete deletion audit is #16.

For a complete local reset, quit Catch and remove its app-data folder only
after identifying it and deciding which data to keep. This loses recordings,
transcripts, tasks, notebook data, and preferences. A browser preview stores
its data under that browser's separate origin. Exported notes and backups
remain separate and need their own deletion. Do not assume uninstalling the
app removes saved data; per-OS uninstall behavior still needs verification.

## Evidence and remaining limitations

- Real capture, local SQLite persistence, live captions, and short local-model
  checks are documented in [workspace consent](workspace-consent.md),
  [storage](storage.md), and [transcription](transcription.md). Their results
  are specific to the machines and code versions recorded there.
- The complete 75-minute workflow is unverified. Stop currently assembles and
  decodes the whole clip; streaming audio writes do not prove bounded
  transcription memory. #5/#13 own that remaining evidence.
- Whisper can omit or invent text. Noise, accents, overlapping speakers, and
  technical vocabulary need natural-speech checks; verify deadlines against
  official course sources.
- Automatic task extraction (#8), recording-linked editing (#12), and the
  complete playback/deletion workflow (#11) remain open. Notebook manual tasks
  and sample tasks are not extracted-task evidence.
- Hardware minimums and three-platform installer support are not established.
  A successful source/package run does not prove an installable pilot release.
- Signed/notarized distribution, a complete accessibility audit, crash
  recovery, and the privacy/network audit remain unfinished.
- Future P2 Google integrations may send only explicitly selected and approved
  task metadata. They must not silently upload audio or transcripts or weaken
  the local core workflow.

See [installation](installation.md) and [verification](verification.md) for
dated build evidence and its limitations.
