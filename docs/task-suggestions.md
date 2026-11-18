# Task suggestions (#7, #8, #35)

While a lecture records, Catch suggests assignments, readings, exams and other
tasks it hears. Nothing joins the student's list until they choose **Add**; a
wrong detection costs one **Dismiss**. All of this runs on the device, and
transcripts never leave it.

## Pipeline

1. **Keyword filter** (`mayMentionTask`). The model runs only when a committed
   segment, or the one before it, contains task-like language.
2. **Model** ([`onnx-community/Qwen3-0.6B-ONNX`](https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX),
   Apache 2.0, q4f16, about 570 MB) in its own worker proposes task titles from
   the likely sentences in the two newest segments.
3. **Grounding** (`groundCandidate`). A title's words must have been spoken,
   which also rejects a title copied from a prompt example.
4. **Due phrase and date in code** (`findDuePhrases`, `resolveDeadline`). A due
   phrase is literal text, and small models drop or invent dates. "Next
   Thursday" means the following Monday-to-Sunday week. "Next class" has no date
   and stays in the title.
5. **Merging** (`mergeCandidate`). Repeats collapse, spoken corrections update
   the date, and chapter 1 and chapter 10 stay apart. Different specific
   actions stay apart too: "Read chapter 3" and "Submit chapter 3 summary" are
   two tasks, while "Midterm" still collapses into "Study for the midterm".
6. **Cap** (`withFound`). At most 25 suggestions are listed. Ranking: a
   resolved deadline first, then an unresolved due phrase such as "next class",
   then no date; ties go to whichever was said first. The list keeps spoken
   order and says how many were left out; dismissing one brings the next
   best of those into the list. Tasks already added or saved,
   manual ones included, are never removed or counted. A suggestion that
   repeats a saved task is hidden unless its parsed deadline is a different
   day, so this week's and next week's homework both appear.

The model files download when a recording starts, alongside Whisper, but the
model itself starts only when needed. It runs live on WebGPU with `shader-f16`,
Intel GPUs included. CPU-only machines start it only for the pass after Stop, so
it can't slow captions there and holds no memory while recording. At Stop the
live model is freed while Whisper makes the full transcript, then loaded again
for the pass: decoding a 75-minute recording grew the renderer by over 1 GB.
Before that pass, Whisper is freed if no recording or transcription still needs
it, and it reloads from its cache at the next recording. The worker closes when
nothing needs the model. If the GPU session can't start, loading falls back to
WASM, except after a failed download. If the GPU fails later, while generating,
the worker moves to WASM for as long as it stays open and retries that request
once there. It also tells `TaskModelClient`, whose `load()` then reports WASM,
so a recording that starts while that worker is still open waits for the pass
after Stop instead of running the model on the CPU beside captions. A recording
that is already finding tasks live when the GPU fails keeps doing so, on WASM,
until it stops. A new worker tries the GPU again. With live
captions off, the first download happens after Stop and shows its progress in
the tasks panel.

Four things keep the model in memory on an 8 GB laptop:

- **Basic graph optimization.** The default level grows the WASM heap by about
  550 MB at load, and a WASM heap never shrinks.
- **On-device weight splitting** (`splitOnnx`). The published file embeds its
  weights, which then pass through the WASM heap even on a GPU. The split builds a
  328 KB graph whose tensors point back into the original file, so nothing is
  hosted or stored twice. It takes about 20 ms.
- **A leaner output layer.** The published graph multiplies by a transposed copy
  of the 311 MB embedding table, which ONNX Runtime builds on the CPU at load, so
  both tables pass through the WASM heap and the copy stays on the GPU. It also
  scores all 151,936 tokens for every input position. The split instead slices
  the last position and multiplies the table as it is by the transposed hidden
  state. On an Iris Xe with the model loaded, the WASM heap fell from 667 to about
  370 MB, the renderer's other memory from about 1.2 GB to 375 MB, and the GPU
  process from 1196 to about 900 MB. All 78 dev replies stayed identical. A `Gemm`
  with `transB` saved the same but changed one reply in 78.
- **Closing the worker** frees everything the model held.

Intel GPUs garble this model's output, as they do Whisper's decoder, so their
Sigmoid nodes run on the CPU. This looks like a GPU race, and it is a workaround
tested only on one Iris Xe.

After Stop the transcript is saved first, then the full transcript is scanned
and replaces the live suggestions, unless that pass fails. Tasks already added
or dismissed don't come back, though dismissing a vague title such as "Quiz"
doesn't hide a more specific one such as "Quiz on recursion". Without full-pass
segments (the live-caption fallback), the transcript is scanned a sentence at
a time. Saving the transcript before that pass keeps a long lecture on a slow
machine from sitting in "processing". Live suggestions are saved atomically
with the transcript; what the pass after Stop finds is saved right after it.

A pass that recognizes nothing, such as a Retry on silent audio, keeps any
transcript already saved for the recording and says so. A failed pass leaves
the recording "failed" with its audio, so Retry can run again.

A task added before the transcript is saved waits, marked as not saved yet,
and goes in with that save. Tasks added during it go in with follow-up saves
until none are left. If a save fails, they stay marked as not saved, out of
the task list, and the next Add saves them too. A save that meets a newer
revision adds to the fresh task list rather than replacing it.

If the transcript's own save fails, storage still has the recording as
"processing" with no transcript, while the workspace shows the transcript.
Every later save of that recording (the pass after Stop's suggestions, Add, or
Dismiss) carries the unsaved status and transcript until one succeeds, and the
pass after Stop saves even if it found nothing new. Otherwise a save of only
suggestions or tasks would succeed, return the stored copy, and replace the
transcript on screen with "processing" and no Retry button.

Tasks added but not yet saved go in with those saves too. Any save that stores
the suggestion list (the pass after Stop's, Add or Dismiss) also stores them,
since the list already counts them as answered and they couldn't be added from
it again. A task already stored by a concurrent save isn't added twice. The
pass after Stop also saves while any are waiting.

Suggestions are saved with their recording (`suggestions` in
`src/shared/contracts.ts`, schema version 2 in `docs/storage.md`): the live
ones with the transcript, in the same save, then the pass after Stop's result
in a save of its own. Adding a suggestion saves the task and the shorter
suggestion list together. Dismissals are saved too, so reopening a recording
after a restart shows the same list. Quitting while the pass after Stop is
still running keeps the live suggestions; that pass isn't resumed.

## Speed

Almost all of a check's time is reply tokens: about 200 ms each on an Iris Xe,
against 4 ms each for prompt tokens. So a check does as little as it can:

- **Titles only.** Due phrases come from the text, so the model doesn't write them.
- **The fixed prompt runs once.** Its state is kept on the CPU and reused, because
  `generate()` frees any GPU tensor it replaces.
- **The reply starts prefilled** with `<think></think>` and `{"tasks`. It stops
  before the choice between `":[]` and `":["`: prefilling past it added false tasks.
- **The reply ends when its JSON closes**, instead of waiting for the end token.
- **Fewer checks.** `do`, `may` and `march` count only where they could be a date
  or "due". On a synthetic teaching script, the old rules fired on 29% of segments.

| Iris Xe, WebGPU               | Before  | Now   |
| ----------------------------- | ------- | ----- |
| Median check                  | 4.7 s   | 1.0 s |
| 81 s lecture, Stop to tasks   | 55–65 s | 25 s  |
| Simulated 75-minute lecture   | not run | 55 s  |
| CPU only (WASM), median check | 30–59 s | 8 s   |
| CPU only, 4 threads           | 8.1 s   | 3.8 s |

The WASM worker uses `wasmThreads`, as Whisper does: half the logical CPUs, up to
4, and one thread unless the page is cross-origin isolated. On the first 30 dev
checks (November 17, 2026, Fedora 45), 4 threads took 131 s against 294 s for one,
8 threads were no faster, and the replies were identical. On WebGPU, threads only
help the CPU-side Sigmoid nodes, and the median moved from 1.27 s to 1.21 s.

On Fedora 45 with Mesa 26.2.6, the dev replies matched November 4 exactly, but the
median WebGPU check was 1.1–1.3 s rather than 1.0 s. Without the Sigmoid
workaround the output is still garbage (2 of 43 tasks found).

The simulated lecture is 506 synthetic segments with six planted tasks, without
Whisper, audio or natural speech. It ran 66 checks and found all six, with seven
false suggestions.

Most of a reply token's cost is the Intel workaround: each of the 28 Sigmoid nodes
forces a GPU sync. Forcing fewer is faster but wrong (14 nodes: 2 of 15 replies
changed; 7 or fewer: mostly garbage). Graph levels above `basic` reach 53 ms a token
but fuse those nodes, which brings the garbage back.

## Accuracy

`src/tasks/lecture-fixtures.ts` holds labelled synthetic transcripts split into
`dev`, for tuning, and `holdout`, for judging. A holdout whose score has shaped
the design moves to `dev`. Measured November 4, 2026, on an Intel Iris Xe:

| Set                       | Prompt | Tasks found | Dates right | No-task transcripts clean | False tasks |
| ------------------------- | ------ | ----------- | ----------- | ------------------------- | ----------- |
| Holdout (20, scored once) | New    | 11/11       | 9/10        | 6/10                      | 5           |
| Holdout (20)              | Old    | 11/11       | 9/10        | 7/10                      | 5           |
| Dev (68)                  | New    | 39/43       | 35/36       | 22/30                     | 16          |
| Dev (68)                  | Old    | 38/43       | 34/35       | 23/30                     | 17          |
| Dev (68), WASM            | New    | 40/43       | 36/37       | 21/30                     | 18          |
| Holdout (20), WASM        | New    | 11/11       | 9/10        | 5/10                      | 6           |

"Old" is the previous prompt with the same filter, so it compares prompts alone.
Replies are repeatable on a backend: every dev reply matched across two passes.
Treat the dev row as the realistic one, since the same author wrote all of these.

Scores swing a lot with small changes to the examples. A smaller set scored 30/34
on the earlier dev set, then 5/9 on that holdout, because the model had learned to
answer "no". That holdout is now part of dev.

Two approaches were tried and dropped. Regex rules on the task's sentence reached
0 false tasks on dev but found only 4/9 on a fresh holdout. A second model question
("was the student told to do this?") echoed its last example, and as a classifier
approved nearly everything for 76% more model runs.

Known weaknesses: dated course content ("corporate tax returns"), side remarks
("start early"), awkward titles copied from garbled speech, and tasks stated
across several sentences.

Meetings (#8), November 15, 2026. Five dev fixtures cover office hours, a
project-group meeting and an advisor appointment, with traps for a past
meeting and an anecdote. Two of them were holdouts for these runs, and moved to
dev because their score shaped the keyword filter. The current prompt already finds all three
meeting tasks. Adding "meeting" to the prompt's list of task types found
nothing more and doubled the holdout's false tasks (3 to 6), so it was
dropped. The keyword filter now also passes "meet", "office hours" and
"appointment", so a meeting said without a date still reaches the model;
that run scored the same as before on every fixture. The table uses the
fixture split from before #130, which moved the old holdouts to dev.
Measured on an Apple M2 CPU through onnxruntime-node
(`CATCH_TASK_EVAL=1 npx vitest run src/tasks/task-eval.test.ts`), which is not
comparable with the GPU table above:

| Set (CPU)    | Prompt         | Tasks found | Dates right | No-task clean | False tasks |
| ------------ | -------------- | ----------- | ----------- | ------------- | ----------- |
| Dev (57)     | current        | 30/36       | 25/26       | 16/24         | 21          |
| Dev (57)     | with "meeting" | 30/36       | 25/26       | 15/24         | 20          |
| Holdout (18) | current        | 9/10        | 9/9         | 7/8           | 3           |
| Holdout (18) | with "meeting" | 9/10        | 9/9         | 6/8           | 6           |

## Real-model check

Packaged Linux app, 36.5 s espeak lecture with three tasks and one trap, played
in place of the microphone. On WebGPU, suggestions appeared about 1 s after each
sentence ended, the median caption lag label stayed at 0.3 s (worst 1.8 s), and
the transcript and tasks were done 1.6 s and 3.8 s after Stop. **Add** saved
through real storage with the right deadline. All three tasks were found, along
with several false suggestions.

With `--disable-gpu`, nothing ran during recording and the pass after Stop found
two of the three tasks, but took 129 s for that 36.5 s lecture on a single thread.
A long task-heavy lecture on a CPU-only machine still needs a limit or progress
indicator.

Intel i7-1165G7 with Iris Xe and 7.5 GB of RAM, `npm start` with VS Code open, an
81 s espeak lecture with three tasks and one trap, capped at 3 GB plus 2 GB of
swap:

| Backend | Stop to tasks                      | Reply     | Lowest memory available |
| ------- | ---------------------------------- | --------- | ----------------------- |
| WebGPU  | about 25 s                         | 0.6–4.6 s | 434–470 MB              |
| WASM    | about 430 s, before the speed work | 32–117 s  | 1152 MB                 |

While recording, at least 2 GB stayed available. After the pass, the renderer fell
below 200 MB. WebGPU found all three tasks. WASM found two, before the speed work, and hasn't
been rerun through the UI since. A first run downloaded the model with
visible progress, and a later run worked with the network blocked.

Before the leaner output layer the WebGPU margin was thin: one run fell to 275 MB
and our test watchdog stopped it, and a desktop freeze followed an earlier long
WebGPU run on this laptop, with no cause found. If this recurs, keep Intel on WASM
or add a RAM check.

Live on the same laptop with the leaner output layer (November 17, 2026), with
Whisper and the task model both loaded while recording:

| Recording                   | Checks, with the pass after Stop | Median check | Lowest available                |
| --------------------------- | -------------------------------- | ------------ | ------------------------------- |
| 81 s espeak lecture         | 14                               | 1.2 s        | 814 MB                          |
| 10 min, same lecture looped | 118                              | 1.0 s        | 708 MB at load, then 893–979 MB |

Live text is rougher than the final transcript, so live suggestions included a
false "Entropy" and "Start studying" in place of the midterm; the pass after Stop
replaced them with the three right tasks. In the 10-minute run the renderer grew
about 15 MB a minute at first, which neither Whisper alone nor 300 back-to-back
checks showed.

A 75-minute recording of the same lecture, looped, ran 906 checks with no errors
(median 1.0 s, longest 4.2 s). While recording, the renderer stayed around
800–1000 MB and at least 899 MB stayed available. The first attempt held the
task model through Stop: decoding the whole recording for Whisper then pushed
available memory to 286 MB and our watchdog stopped the app. With the model
freed at Stop, the low point was 512 MB, during that decode. Whisper took about
11.5 minutes and the task pass about 7.5. The looped transcript gave 13
suggestions, several of them recognition variants of the same midterm ("Midterm
MM", "Midterm FMAM") that merging doesn't catch.

macOS, November 15, 2026, before #130 changed how the worker loads the model:
Apple M2 (8 GB), dev build with an isolated data folder. A 21 s lecture made
with `say` (three tasks: an essay due Monday, chapter two before next class,
office hours on Thursday) was saved as AAC through the audio API and run with
**Retry**, the same pass as after Stop. Whisper ran on WebGPU; the five
suggestions appeared 74 s after Retry, including the first task model download.
It found all three tasks, plus a second "meeting" suggestion with the essay's
date and a false "Call Stack". Whisper heard "due" as "do". After a Dismiss and
an Add, quitting and reopening the app showed the same three remaining
suggestions and the added task.

Not verified: natural speech, the microphone path on macOS, a whole lecture's
GPU load and battery use, other Intel GPUs, AMD with the split model, a
packaged build, the current worker on macOS, and Windows.
