// Live captions (#6): turns a stream of 16 kHz PCM blocks into committed
// segments plus provisional text for the phrase still being spoken.
//
// The current window (at most ~15 s) is re-transcribed whenever the worker is
// free, as a replaceable request, so on a slow backend we skip ahead instead
// of falling behind. When the segmenter finds a pause, the audio before it is
// committed with a normal request: those are never dropped and finish in
// order. The full-clip pass after Stop supersedes all of this (#7).
import {
  defaultSegmenterOptions,
  findCut,
  NoiseFloor,
  speechRegion,
  speechThreshold,
  type SegmenterOptions,
  type SpeechRegion,
} from '../audio/segmenter';
import type {
  AudioSegment,
  TranscriptSegment,
  TranscriptionResult,
} from '../shared/contracts';
import { filterCaption } from './hallucination';
import { TranscriptionError } from './protocol';
import type { TranscribeOptions } from './whisper-client';

export type Transcriber = {
  transcribe(
    samples: Float32Array,
    options?: TranscribeOptions,
  ): Promise<TranscriptionResult>;
};

export type LiveState = {
  // Committed text in order, then text still being refined.
  committed: string;
  provisional: string;
  // How old the newest captioned audio was when its text arrived; null until
  // the first result.
  lagMs: number | null;
};

// One line per commit for tuning the speech gate against real rooms. Numbers
// only: never transcript text or audio.
export type CommitDiagnostic = {
  outcome: 'ok' | 'empty' | 'filtered' | 'failed' | 'gated';
  // Null when the model did not return a result.
  backend: TranscriptionResult['backend'] | null;
  // The slice failed the speech gate but was sent because the provisional
  // pass had heard words in it.
  relaxed: boolean;
  // The commit's own text was empty, so the provisional text was kept.
  usedFallback: boolean;
  durationMs: number;
  speechMs: number;
  floor: number;
  threshold: number;
  textLength: number;
  // Length of the provisional text shown for this audio before the commit,
  // to spot commits that come back much shorter than what the user saw.
  provisionalLength: number;
};

export type LiveOptions = SegmenterOptions & {
  // New audio required before another provisional pass.
  minNewAudioMs: number;
  now: () => number;
  onCommit: (diagnostic: CommitDiagnostic) => void;
  // Each committed segment's text, once, in spoken order.
  onSegment: (text: string) => void;
};

const blockMs = 100;

const defaultLiveOptions: LiveOptions = {
  ...defaultSegmenterOptions,
  // Text first appears from the provisional pass, so committing later only
  // gives each commit more context. On four real lectures 8 s instead of 5 s
  // cut word errors from 7.5% to 6.9% with no change in caption lag; 10 s with
  // a 20 s limit did slightly better but lagged more.
  preferCutAfterMs: 8_000,
  minNewAudioMs: 300,
  now: () => performance.now(),
  onCommit: () => {},
  onSegment: () => {},
};

// What the latest provisional pass heard, with chunk starts as absolute
// sample indexes so a commit can keep the part before its cut.
type Heard = {
  speechMs: number;
  chunks: { start: number; text: string }[];
};

const joinText = (result: TranscriptionResult, speechMs: number) =>
  filterCaption(
    result.segments.map((segment) => segment.text).join(' '),
    speechMs,
  );

export class LiveCaptioner {
  private readonly options: LiveOptions;
  private window: Float32Array;
  private length = 0;
  // Absolute sample index of window[0], for segment timestamps.
  private windowStart = 0;
  // Wall-clock arrival of the newest block, for lag.
  private lastBlockAt = 0;
  private samplesAtLastPass = 0;
  private provisional = '';
  private heard: Heard | null = null;
  private delivered = 0;
  private lagMs: number | null = null;
  private nextSeq = 0;
  // Committed segments by seq; undefined while its request is in flight.
  private segments = new Map<number, TranscriptSegment | undefined>();
  private placeholders = new Map<number, string>();
  private commits = new Set<Promise<void>>();
  private commitError: { cause: unknown } | undefined;
  private pass: Promise<void> | undefined;
  private nextPcmSeq = 0;
  private pcmEndMs = 0;
  private readonly cancellation = new AbortController();
  private passCancellation: AbortController | undefined;
  private finishing: Promise<TranscriptSegment[]> | undefined;
  private stopped = false;
  private cancelled = false;
  private readonly noise: NoiseFloor;

  constructor(
    private readonly whisper: Transcriber,
    private readonly onUpdate: (state: LiveState) => void,
    options: Partial<LiveOptions> = {},
  ) {
    this.options = { ...defaultLiveOptions, ...options };
    this.noise = new NoiseFloor(this.options);
    this.window = new Float32Array(this.samples(this.options.forceCutAtMs));
  }

  push(block: Float32Array, timing: Omit<AudioSegment, 'samples'>) {
    if (this.stopped) return;
    if (
      timing.seq !== this.nextPcmSeq ||
      timing.startMs !== this.pcmEndMs ||
      Math.abs(timing.endMs - timing.startMs - this.ms(block.length)) > 1
    )
      throw new Error('Non-contiguous live audio.');
    this.nextPcmSeq++;
    this.pcmEndMs = timing.endMs;
    // A delayed or batched capture callback can hold more than one window.
    // Consume it in bounded pieces so the hard cut never grows with backlog.
    let offset = 0;
    while (offset < block.length) {
      const count = Math.min(
        block.length - offset,
        this.window.length - this.length,
      );
      const part = block.subarray(offset, offset + count);
      this.noise.add(part);
      this.window.set(part, this.length);
      this.length += count;
      offset += count;
      this.lastBlockAt = this.options.now();
      const cut = findCut(this.window.subarray(0, this.length), this.options);
      if (cut !== null) this.commit(cut);
    }
    this.schedulePass();
  }

  // Commits the remaining audio and resolves once every segment is back.
  finish(): Promise<TranscriptSegment[]> {
    if (this.cancelled) return Promise.resolve([]);
    return (this.finishing ??= (async () => {
      this.stopped = true;
      this.passCancellation?.abort();
      if (this.length) this.commit(this.length);
      this.provisional = '';
      await Promise.all(this.commits);
      if (this.commitError) throw this.commitError.cause;
      this.window = new Float32Array(0);
      this.emit();
      return this.ordered();
    })());
  }

  cancel() {
    this.stopped = true;
    this.cancelled = true;
    this.cancellation.abort();
    this.passCancellation?.abort();
    this.length = 0;
    this.window = new Float32Array(0);
    this.heard = null;
    this.provisional = '';
    this.segments.clear();
    this.placeholders.clear();
    this.commits.clear();
  }

  private ms(sample: number) {
    return Math.round((sample / this.options.sampleRate) * 1000);
  }

  private samples(ms: number) {
    return Math.round((ms / 1000) * this.options.sampleRate);
  }

  // Provisional text for the audio before `end`, already shown to the user.
  private heardBefore(end: number) {
    if (!this.heard) return '';
    return filterCaption(
      this.heard.chunks
        .filter((chunk) => chunk.start < end)
        .map((chunk) => chunk.text)
        .join(' '),
      this.heard.speechMs,
    );
  }

  private commit(cut: number) {
    const audio = this.window.slice(0, cut);
    const startSample = this.windowStart;
    // Words the user already saw must not vanish if the commit comes back
    // empty; text after the cut is left for the next pass to avoid repeats.
    const fallback = this.heardBefore(startSample + cut);
    this.heard = null;
    this.window.copyWithin(0, cut, this.length);
    this.length -= cut;
    this.windowStart += cut;
    this.samplesAtLastPass = Math.max(0, this.samplesAtLastPass - cut);
    const floor = this.noise.value;
    // Noise without speech costs a model run and comes back as invented text.
    let region: SpeechRegion | null = speechRegion(audio, floor, this.options);
    // A distant lecturer in a reverberant room sits only just above the
    // floor, so a short slice can miss minSpeechMs even though the pass over
    // the whole window heard words in it. Send what speech there is.
    const relaxed = !region && Boolean(fallback);
    if (relaxed)
      region = speechRegion(audio, floor, {
        ...this.options,
        minSpeechMs: this.options.frameMs,
      }) ?? { start: 0, end: audio.length, speechMs: 0 };
    const report = (
      outcome: CommitDiagnostic['outcome'],
      text = '',
      usedFallback = false,
      backend: CommitDiagnostic['backend'] = null,
    ) =>
      this.options.onCommit({
        outcome,
        backend,
        relaxed,
        usedFallback,
        durationMs: this.ms(cut),
        speechMs: region?.speechMs ?? 0,
        floor,
        threshold: speechThreshold(floor, this.options),
        textLength: text.length,
        provisionalLength: fallback.length,
      });
    if (!region) {
      report('gated');
      return;
    }
    const { start, end, speechMs } = region;

    const seq = this.nextSeq++;
    this.segments.set(seq, undefined);
    // Keep showing the provisional text until the commit lands.
    this.placeholders.set(seq, fallback);
    this.provisional = '';
    const done = this.whisper
      // Only the text is used, so Whisper can skip its timestamps: 14% less
      // model time across four lectures, with the same words.
      .transcribe(audio.slice(start, end), {
        signal: this.cancellation.signal,
        timestamps: false,
      })
      .then(
        (result) => {
          const text = joinText(result, speechMs);
          return {
            text,
            backend: result.backend,
            outcome: text
              ? ('ok' as const)
              : result.segments.length
                ? ('filtered' as const)
                : ('empty' as const),
          };
        },
        (error: unknown) => {
          if (!(error instanceof TranscriptionError)) throw error;
          return { text: '', backend: null, outcome: 'failed' as const };
        },
      )
      .then(({ text: own, backend, outcome }) => {
        if (this.cancelled) return;
        // The full pass after Stop replaces fallback text anyway.
        const text = own || fallback;
        report(outcome, text, !own && Boolean(fallback), backend);
        this.segments.set(seq, {
          seq,
          startMs: this.ms(startSample + start),
          endMs: this.ms(startSample + end),
          text,
        });
        this.placeholders.delete(seq);
        this.emit();
      });
    this.commits.add(done);
    // Observe callback failures once, remove settled work on both paths, and
    // propagate the original failure through finish even if it happened earlier.
    void done.then(
      () => {
        this.commits.delete(done);
      },
      (cause: unknown) => {
        this.commits.delete(done);
        this.commitError ??= { cause };
      },
    );
    this.emit();
  }

  private schedulePass() {
    if (this.pass || this.stopped) return;
    const newSamples = this.length - this.samplesAtLastPass;
    if (
      newSamples <
      (this.options.minNewAudioMs / 1000) * this.options.sampleRate
    )
      return;
    const window = this.window.subarray(0, this.length);
    const region = speechRegion(window, this.noise.value, this.options);
    if (!region) {
      // Not counted as a pass: speech starting in the next block should not
      // wait for another minNewAudioMs.
      this.heard = null;
      if (this.provisional) {
        this.provisional = '';
        this.emit();
      }
      return;
    }
    this.samplesAtLastPass = this.length;
    const windowStart = this.windowStart;
    const audioEndAt = this.lastBlockAt;
    this.passCancellation = new AbortController();
    this.pass = this.whisper
      .transcribe(window.slice(region.start, region.end), {
        replaceable: true,
        signal: this.passCancellation.signal,
      })
      .then((result) => {
        // A commit since the request moved the window; this text is stale.
        if (this.cancelled || this.stopped || windowStart !== this.windowStart)
          return;
        this.provisional = joinText(result, region.speechMs);
        const offset = windowStart + region.start;
        this.heard = this.provisional
          ? {
              speechMs: region.speechMs,
              chunks: result.segments.map((segment) => ({
                start: offset + this.samples(segment.startMs),
                text: segment.text,
              })),
            }
          : null;
        // The newest audio in the pass arrived at audioEndAt, after waiting
        // up to one 100 ms block in the worklet.
        this.lagMs = Math.round(this.options.now() - audioEndAt + blockMs);
        this.emit();
      })
      .catch((error: unknown) => {
        if (!(error instanceof TranscriptionError)) throw error;
        // Superseded or failed: the next block schedules another pass.
      })
      .finally(() => {
        this.pass = undefined;
        this.schedulePass();
      });
  }

  private ordered(): TranscriptSegment[] {
    const result: TranscriptSegment[] = [];
    for (let seq = 0; seq < this.nextSeq; seq++) {
      const segment = this.segments.get(seq);
      if (segment?.text) result.push(segment);
    }
    return result;
  }

  private deliverSegments() {
    for (; this.delivered < this.nextSeq; this.delivered++) {
      const segment = this.segments.get(this.delivered);
      if (!segment) return;
      if (segment.text) this.options.onSegment(segment.text);
    }
  }

  private emit() {
    if (this.cancelled) return;
    this.deliverSegments();
    // Committed text flows in seq order: once one segment is still in
    // flight, everything after it (even finished segments) is still refining.
    const committed: string[] = [];
    const refining: string[] = [];
    let blocked = false;
    for (let seq = 0; seq < this.nextSeq; seq++) {
      const segment = this.segments.get(seq);
      if (!segment) blocked = true;
      const text = segment ? segment.text : this.placeholders.get(seq);
      if (text) (blocked ? refining : committed).push(text);
    }
    if (this.provisional) refining.push(this.provisional);
    this.onUpdate({
      committed: committed.join(' '),
      provisional: refining.join(' '),
      lagMs: this.lagMs,
    });
  }
}
