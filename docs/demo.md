# Catch demo guide

All demo content must be synthetic. Do not record a real class, student,
instructor, meeting, name, or deadline for the course demo.

## Current rebuild walkthrough

The current app can demonstrate the integrated recording preview and rebuilt
notebook interface:

![Current Catch rebuild walkthrough](demo/current-workspace.gif)

1. Run `npm start`. Catch opens the **Recording workspace** with sample data.
2. Open **Review recording consent** if the first-run dialog is not already
   visible. Explain the local-first disclosure, accept it, and point out that
   this does not request microphone access.
3. Start and stop the preview recording to show the simulated controls. Explain
   that no microphone, audio file, or transcription model is used.
4. Select **Introduction to algorithms** in History and review its synthetic
   transcript and tasks.
5. Open **My notebook**, search for `algorithms`, filter by course, open the
   sample session, edit its notes, and export the note as a text file.
6. Open **To-dos**, add a synthetic task, and mark it complete.
7. Open **Settings**, change the workspace name, restart, and show that the
   notebook preview and consent choice persist in local storage.

Current screenshots:

- [Recording consent](screenshots/recording-consent.jpg)
- [Recording workspace](screenshots/recording-workspace.jpg)
- [Notebook dashboard](screenshots/notebook-dashboard.jpg)
- [Editable session](screenshots/session-editor.jpg)
- [To-do list](screenshots/todo-list.jpg)

This walkthrough does not demonstrate microphone capture, Whisper, or durable
recording storage and must not be presented as the final pilot demo.

## Synthetic lecture script for the final pilot demo

> Today we compared linear search and binary search. Linear search checks items
> one at a time, while binary search repeatedly halves a sorted list. Before our
> next meeting, read chapter three. Submit a short comparison of the two search
> methods by October 16. Remember to confirm the due date in the course site.

## Final demo sequence

Target length: about three minutes after the owning features are integrated.

1. **Consent:** show the first-run disclosure, confirm instructor permission,
   and explain that accepting does not start the microphone.
2. **Recording:** start intentionally, visibly confirm the recording state,
   read the synthetic script, and stop.
3. **Transcript and tasks:** show local progress, live transcript/tasks if that
   P1 feature is included, and the final reconciled transcript and extracted
   tasks.
4. **Editing:** correct one transcript phrase, change a task/deadline, add a
   manual task, and show saved state.
5. **History and playback:** restart Catch, reopen the recording, play a short
   section, and verify the edits persisted.
6. **Deletion:** confirm permanent deletion, show that history no longer lists
   the recording, and verify its audio/transcript/tasks are gone from local
   storage.
7. **Privacy close:** state that lecture content stayed on-device and that any
   future Google export sends only task metadata explicitly selected by the
   student.

## Completion status

- Recording workspace and consent preview: integrated on `main`; issue #2
  remains the tracking issue until its acceptance evidence is approved
- Recording and bounded audio persistence: issue #3
- SQLite, local files, preferences, and IPC: issue #4
- Local Whisper, cache, and long-lecture inference: issue #5
- Optional live transcript/task preview: issue #7
- Final task extraction: issue #8
- History, playback, and deletion: issue #11
- Transcript/task editing and safe rebuild: issue #12
- 75-minute pilot evidence: issue #13
- Installers and three-OS smoke tests: issue #14

Until those dependencies are merged and verified, issue #15 should use
`Part of #15`, not `Closes #15`. The current screenshots cover the integrated
preview; recapture the full sequence above when the pilot behavior is
available.
