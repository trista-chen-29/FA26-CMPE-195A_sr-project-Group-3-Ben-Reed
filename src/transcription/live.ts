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
  type SegmenterOptions,
} from '../audio/segmenter';
import type {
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

export type LiveOptions = SegmenterOptions & {
  // New audio required before another provisional pass.
  minNewAudioMs: number;
  now: () => number;
};

const blockMs = 100;

const defaultLiveOptions: LiveOptions = {
  ...defaultSegmenterOptions,
  minNewAudioMs: 300,
  now: () => performance.now(),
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
  private passInFlight = false;
  private provisional = '';
  private lagMs: number | null = null;
  private nextSeq = 0;
  // Committed segments by seq; undefined while its request is in flight.
  private segments = new Map<number, TranscriptSegment | undefined>();
  private placeholders = new Map<number, string>();
  private commits: Promise<void>[] = [];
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
    // Room for the forced-cut limit plus a few seconds of blocks.
    this.window = new Float32Array(
      Math.ceil(
        ((this.options.forceCutAtMs + 5000) / 1000) * this.options.sampleRate,
      ),
    );
  }

  push(block: Float32Array) {
    if (this.stopped) return;
    if (this.length + block.length > this.window.length) {
      // Only reachable if the segmenter never cuts; keep the newest audio.
      this.commit(this.length);
    }
    this.noise.add(block);
    this.window.set(block, this.length);
    this.length += block.length;
    this.lastBlockAt = this.options.now();
    const cut = findCut(this.window.subarray(0, this.length), this.options);
    if (cut !== null) this.commit(cut);
    this.schedulePass();
  }

  // Commits the remaining audio and resolves once every segment is back.
  async finish(): Promise<TranscriptSegment[]> {
    if (this.stopped) return this.ordered();
    this.stopped = true;
    if (this.length) this.commit(this.length);
    this.provisional = '';
    await Promise.all(this.commits);
    this.emit();
    return this.ordered();
  }

  cancel() {
    this.stopped = true;
    this.cancelled = true;
    this.length = 0;
  }

  private ms(sample: number) {
    return Math.round((sample / this.options.sampleRate) * 1000);
  }

  private commit(cut: number) {
    const audio = this.window.slice(0, cut);
    const startSample = this.windowStart;
    this.window.copyWithin(0, cut, this.length);
    this.length -= cut;
    this.windowStart += cut;
    this.samplesAtLastPass = Math.max(0, this.samplesAtLastPass - cut);
    // Noise without speech costs a model run and comes back as invented text.
    const region = speechRegion(audio, this.noise.value, this.options);
    if (!region) return;

    const seq = this.nextSeq++;
    this.segments.set(seq, undefined);
    // Keep showing the last provisional text until the commit lands.
    this.placeholders.set(seq, this.provisional);
    this.provisional = '';
    const done = this.whisper
      .transcribe(audio.slice(region.start, region.end))
      .then((result) => joinText(result, region.speechMs))
      // A failed segment is dropped; the full pass after Stop covers it.
      .catch(() => '')
      .then((text) => {
        this.segments.set(seq, {
          seq,
          startMs: this.ms(startSample + region.start),
          endMs: this.ms(startSample + region.end),
          text,
        });
        this.placeholders.delete(seq);
        this.emit();
      });
    this.commits.push(done);
    this.emit();
  }

  private schedulePass() {
    if (this.passInFlight || this.stopped) return;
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
      if (this.provisional) {
        this.provisional = '';
        this.emit();
      }
      return;
    }
    this.samplesAtLastPass = this.length;
    const windowStart = this.windowStart;
    const audioEndAt = this.lastBlockAt;
    this.passInFlight = true;
    this.whisper
      .transcribe(window.slice(region.start, region.end), { replaceable: true })
      .then((result) => {
        // A commit since the request moved the window; this text is stale.
        if (this.cancelled || this.stopped || windowStart !== this.windowStart)
          return;
        this.provisional = joinText(result, region.speechMs);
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
        this.passInFlight = false;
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

  private emit() {
    if (this.cancelled) return;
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
