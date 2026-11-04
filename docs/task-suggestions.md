# Task suggestions (#7, #8, #35)

While a lecture records, Catch suggests assignments, readings, exams and other
tasks it hears. Nothing joins the student's list until they choose **Add**; a
wrong detection costs one **Dismiss**. All of this runs on the device, and
transcripts never leave it.

## Pipeline

1. **Keyword filter** (`mayMentionTask`). The model runs only when a committed
   segment, or the one before it, contains task-like language.
2. **Model** ([`onnx-community/Qwen3-0.6B-ONNX`](https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX),
   Apache 2.0, q4f16, about 570 MB) in its own worker proposes tasks from the
   likely sentences in the two newest segments.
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
   order and says how many were left out. Tasks already added or saved,
   manual ones included, are never removed or counted. A suggestion that
   repeats a saved task is hidden unless its parsed deadline is a different
   day, so this week's and next week's homework both appear.

The model downloads alongside Whisper. It runs live only on WebGPU with
`shader-f16`; Intel GPUs and CPU-only machines wait for the pass after Stop, so
it can't slow captions there. Intel uses WASM because Whisper's WebGPU decoder
is garbled on those GPUs and this model hasn't been tested on one. If the GPU
session can't start, loading falls back to WASM, except after a failed
download. With live captions off, the first download happens after Stop and
shows its progress in the tasks panel.

After Stop the transcript is saved first, then the full transcript is scanned
and replaces the live suggestions, unless that pass fails. Tasks already added
or dismissed don't come back, though dismissing a vague title such as "Quiz"
doesn't hide a more specific one such as "Quiz on recursion". Without full-pass
segments (the live-caption fallback), the transcript is scanned a sentence at
a time. That keeps a long lecture on a slow machine from
sitting in "processing", but it does mean tasks aren't saved atomically with
the transcript as #8 describes.

A pass that recognizes nothing, such as a Retry on silent audio, keeps any
transcript already saved for the recording and says so. A failed pass leaves
the recording "failed" with its audio, so Retry can run again.

A task added before the transcript is saved waits, marked as not saved yet,
and goes in with that save. Tasks added during it go in with follow-up saves
until none are left. If a save fails, they stay marked as not saved, out of
the task list, and the next Add saves them too. A save that meets a newer
revision adds to the fresh task list rather than replacing it.

Suggestions live in memory until added, because `src/shared/contracts.ts` has no
state for them. Closing the app discards any not yet added.

## Accuracy

`src/tasks/lecture-fixtures.ts` holds labelled synthetic transcripts split into
`dev`, for tuning, and `holdout`, for judging. A holdout whose score has shaped
the design moves to `dev`. Measured November 3, 2026, on an AMD RX 9060 XT:

| Set                       | Tasks found | Dates right | No-task transcripts clean | False tasks |
| ------------------------- | ----------- | ----------- | ------------------------- | ----------- |
| Holdout (16, scored once) | 8/9         | 8/8         | 6/7                       | 2           |
| Dev (54)                  | 28/34       | 24/25       | 16/23                     | 16          |

Treat the dev row as the realistic one: it includes every hard case found so
far, and the same author wrote all of these. Two approaches were tried and
dropped. Regex rules on the task's sentence reached 0 false tasks on dev but
found only 4/9 on a fresh holdout. A second model question ("was the student
told to do this?") echoed its last example, and as a classifier approved nearly
everything for 76% more model runs.

Known weaknesses: dated course content ("corporate tax returns"), side remarks
("start early"), awkward titles copied from garbled speech, and tasks stated
across several sentences.

## Real-model check

Packaged Linux app, 36.5 s espeak lecture with three tasks and one trap, played
in place of the microphone. On WebGPU, suggestions appeared about 1 s after each
sentence ended, the median caption lag label stayed at 0.3 s (worst 1.8 s), and
the transcript and tasks were done 1.6 s and 3.8 s after Stop. **Add** saved
through real storage with the right deadline. All three tasks were found, along
with several false suggestions.

With `--disable-gpu`, nothing ran during recording and the pass after Stop found
two of the three tasks, but took 129 s for that 36.5 s lecture on a single thread.
Multi-threaded WASM (#113) should cut that by roughly 3.5x. A long task-heavy
lecture on a CPU-only machine still needs a limit or progress indicator.

Not verified: natural speech, a whole lecture's GPU load and battery use,
laptops, Intel GPUs, macOS and Windows.
