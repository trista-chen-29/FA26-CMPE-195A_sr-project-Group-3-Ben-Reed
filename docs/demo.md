# Catch demo guide

## Captured baseline and media

Captured **November 15, 2026** from fetched `main` at
[`8f1f480`](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/commit/8f1f480695d49421f456ab1b5fbaab38698287ab).
This includes local task suggestions and saving, per-lecture permission, and the
Base/Tiny model selector. Unmerged live-audio branch changes are not included.

- [Two-minute desktop workflow video](demo/main-workflow.mp4).
- The GIF below is a nine-frame screenshot montage, not continuous footage.
- [Verification evidence](verification.md#november-15-2026---current-main-demo)
  records the machine, checks, results, and limitations.

![Current Catch walkthrough](demo/current-workspace.gif)

The silent video shows a cached-model run, followed at approximately **1:40**
by a labeled cut to the app after a full quit/relaunch. Its captions identify
the synthetic input and real local models/storage. The desktop outside Catch
and the quit/relaunch interval are excluded. No model results, transcript text,
or task lists were inserted into the UI.

## What was actually exercised

The isolated `Demo student` profile used the real Electron bridge, local
audio/SQLite storage, Whisper Base English, and Qwen task model. Only the input
device was replaced with a generated-audio `MediaStream`; no physical microphone,
real class, student, or instructor was recorded.

1. Accepted the first-run disclosure and verified that the recorder stayed idle.
2. Opened Settings and showed the transcription-model selection.
3. Confirmed professor permission separately for each synthetic recording.
4. Recorded generated speech with live captions and suggestions. The level
   meter responded, and the UI reported the GPU transcription backend.
5. Chose **Add** for the report suggestion while recording. It stayed marked as
   pending until Stop saved it with the transcript.
6. Added the reading and quiz tasks after processing. Each recording ultimately
   contained three accepted tasks; the report and quiz deadlines were
   November 20 and November 23, 2026.
7. Exercised same-session playback; the audio time advanced and Pause worked.
8. Quit and relaunched Catch, then reopened both saved recordings. Their
   transcripts and all three accepted tasks remained. Unaccepted suggestions
   were gone, as expected.
9. Captured the separate notebook, edited synthetic manual notes, and captured
   the manual to-do view. These notebook items are not extracted recording tasks.

The generated clip was 45.58 seconds. The two saved recording timers showed
47 and 51 seconds, including silence after the generated speech ended.

## Reproduce the synthetic input on macOS

This is a development-only fixture procedure. It substitutes the input device;
it does not bypass the consent UI or mock inference, IPC, or persistence.
Closing/reloading the renderer removes the substitution.

From the repository root, with Node.js 24 and dependencies installed:

```bash
mkdir -p .vite/demo-fixture
say -v Samantha -r 155 -f docs/demo/synthetic-lecture.txt -o .vite/demo-fixture/lecture.aiff
afconvert -f WAVE -d LEI16@16000 -c 1 .vite/demo-fixture/lecture.aiff .vite/demo-fixture/lecture.wav
catch_demo_profile=$(mktemp -d)
npm start -- -- --user-data-dir="$catch_demo_profile" --use-fake-device-for-media-stream --use-fake-ui-for-media-stream
```

The `say` and `afconvert` commands are macOS utilities. The WAV is mono, 16 kHz,
16-bit PCM; generated audio and the temporary profile are not committed.
On other systems, generate an equivalent WAV separately; this procedure has
only been exercised on the documented Mac.

1. Accept the first-run disclosure. Opening Catch and accepting it must leave
   capture idle.
2. Open **View → Toggle Developer Tools → Console**. Paste the contents of
   [synthetic-input.js](demo/synthetic-input.js) and wait for
   `Synthetic demo input ready.` Close DevTools before capturing evidence.
3. Enter a synthetic lecture title, choose **Start recording**, and complete
   the per-lecture permission confirmation. Allow both model downloads to
   finish on first use; the recorded video uses already loaded models.
4. Wait for the generated lecture, then choose **Stop** after about 46–51 seconds.
   Review the actual output before adding suggestions. Do not expect identical
   recognition, model speed, or suggestions on every device.
5. Wait for all saves to finish, quit Catch, relaunch with the same
   `--user-data-dir`, and reopen the recording in History. Do not install the
   test-input script again unless another synthetic recording is intended.

The initial attempt to use Chromium's `--use-file-for-fake-audio-capture` failed
because its sandboxed audio service could not read the WAV; the app rejected
that attempt as silent and saved nothing. The successful runs used the fixture
script above. The Electron sandbox and application security settings were kept
enabled.

## Synthetic lecture script

The [speech source](demo/synthetic-lecture.txt) includes pauses for macOS speech
synthesis and invents three actions:

> Today we are studying search algorithms. Linear search checks each item one
> at a time. Binary search repeatedly halves a sorted list. Your assignment is
> to submit the search comparison report by November twentieth. The report
> should compare linear search and binary search. Read chapter three before
> our next meeting. The quiz on recursion is on November twenty third. Use the
> course website to confirm your assignment deadlines. This is the end of our
> synthetic demonstration lecture.

These are invented deadlines. The model produced recognition errors, a duplicate
report suggestion, and false suggestions such as a generic meeting. Finding the
three intended tasks on this one clear synthetic clip is not a classroom
accuracy benchmark.

## Refreshed screenshots

All images below were captured from the same main-branch baseline and isolated
profile. The original five screenshot paths were refreshed, and the new paths
show the permission gate, model choices, task saving, and reopened results.

- [First-run disclosure](screenshots/recording-consent.jpg)
- [Per-lecture permission](screenshots/recording-permission.jpg)
- [Base/Tiny model choices](screenshots/model-settings.jpg)
- [Live transcription and suggestions](screenshots/recording-workspace.jpg)
- [Accepted task awaiting Stop/save](screenshots/task-pending.jpg)
- [Saved tasks, history, and same-session playback](screenshots/saved-tasks.jpg)
- [Reopened transcript and three tasks after restart](screenshots/recording-result.jpg)
- [Notebook samples](screenshots/notebook-dashboard.jpg)
- [Manually edited notebook notes](screenshots/session-editor.jpg)
- [Separate manual to-do list](screenshots/todo-list.jpg)

## Remaining pilot-demo checks

This capture does not complete issue #15 or the classroom pilot:

- Hardware microphone capture/release and natural classroom speech were not
  tested by the substituted input.
- Saved recording transcript/task/deadline editing and task completion remain
  #12 work. Notebook editing does not establish these features.
- Reopened audio playback and permanent recording deletion remain #11/#16
  work. The reopened recording displayed no audio player in this baseline.
- Model switching was shown as an available choice; a new Base → Tiny → Base
  inference comparison and CPU/WASM run were not performed for this capture.
- Bounded long-lecture decoding (#5), the 75-minute core workflow (#13), all
  three OS installers (#14), crash recovery (#10), the privacy audit (#16), and
  the team-approved license decision still need their own evidence.

Upload the MP4 to the team's chosen video destination and submit its accessible
video URL with the repository URL on Canvas. This refresh does not publish a
video externally or create the `poc-v1` tag.
