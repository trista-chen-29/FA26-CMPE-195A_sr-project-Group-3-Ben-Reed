# Catch demo guide

Use synthetic content and a separate demo profile. Do not capture a real class,
student, instructor, or meeting. The example below is invented course content.

## Current recording walkthrough

This walkthrough describes the current `main` branch. It uses the real Electron
bridge, local audio/SQLite storage, and Whisper. Accepting the first-run
disclosure does not start capture. Obtain permission from anyone who could be
recorded and confirm that only synthetic speech will be captured before
pressing Start.

1. Run `npm start`. On a clean demo profile, review **Before you record**,
   accept the disclosure, and show that the microphone is still idle.
2. Enter a synthetic lecture title. Explain the first-use model download:
   model files come to the device; lecture content is not uploaded.
3. Enable live captions, choose **Start recording**, and grant OS microphone
   access if requested. Read the synthetic script below. Show the timer, level
   meter, model-loading progress, and then live text if the backend keeps up.
4. Choose **Stop**. Show the final local transcription and saved history row.
   Play the clip in this workspace. Confirm microphone release using the OS
   input indicator. If transcription fails, show the error and Retry.
5. Restart Catch and reopen the saved history item to check its transcript.
   Reopened audio playback is not complete in this baseline; do not present it
   as verified just because same-session playback worked.
6. Start a new synthetic recording and Cancel. Check that no saved history row
   was added and the microphone is released.
7. Open **My notebook**, edit/export a sample note, and manage a manual to-do.
   Explain that these localStorage notes/tasks are separate from SQLite
   recordings. They were not extracted from the audio.

Record actual results and limitations in [verification](verification.md).
This script is a procedure, not evidence that the steps have passed.

## Synthetic lecture script

> Today we compared linear search and binary search. Linear search checks items
> one at a time, while binary search repeatedly halves a sorted list. Before our
> next meeting, read chapter three. Submit a short comparison of the two search
> methods by November sixth. Confirm the due date in the course site.

These words may produce imperfect captions. Do not treat the invented due date
as a real course deadline or a task-extraction accuracy benchmark.

## Current UI media

The GIF and five screenshots below were recaptured from `main` on
**November 4, 2026** with an isolated `Demo student` profile. The active
recording frame used Chromium's fake media device so no real microphone or
lecture content was captured. It verifies the current layout, not transcription
accuracy or long-session behavior.

![Current Catch walkthrough](demo/current-workspace.gif)

- [Consent disclosure](screenshots/recording-consent.jpg)
- [Recording preview](screenshots/recording-workspace.jpg)
- [Notebook dashboard](screenshots/notebook-dashboard.jpg)
- [Editable notebook session](screenshots/session-editor.jpg)
- [Manual to-dos](screenshots/todo-list.jpg)

## Remaining final pilot demo

Refresh the media and capture the complete three-minute flow once its owning
features are integrated and checked:

1. **Consent:** first-run disclosure and a per-lecture professor-permission
   gate. Accepting the disclosure alone must not start recording.
2. **Record and transcribe:** intentional Start/Stop, local model progress,
   microphone release, live captions if enabled, and final transcript.
3. **Tasks and editing:** extracted tasks (#8), saved transcript/task/deadline
   edits and safe rebuilding (#12). Notebook manual tasks are not a substitute.
4. **History/playback:** restart, reopen the recording, and play it (#11).
5. **Deletion:** confirm permanent deletion and verify removal of the audio,
   transcript, tasks, and row (#11/#16). The UI control is still missing.
6. **Privacy:** content remains on-device; exported copies require separate
   deletion. Future P2 Google exports require explicit task-metadata approval.

Real recording/local persistence/short local-model runs are already documented
in [workspace consent](workspace-consent.md), [storage](storage.md), and
[transcription](transcription.md). Remaining release evidence includes bounded
long-lecture decoding (#5), the 75-minute core workflow (#13), all three OS
installers (#14), and the privacy/data-safety audit (#16).

Issue #15 remains open until the final pilot demo, team-approved license, and
remaining platform and long-session checks have evidence.
