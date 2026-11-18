// Energy-based segmentation for live captions (#6). Pure functions over mono
// PCM so the thresholds can be tested with synthetic fixtures.

export type SegmenterOptions = {
  sampleRate: number;
  frameMs: number;
  // Prefer to cut at a pause once the window is at least this long.
  preferCutAfterMs: number;
  // Cut regardless (at the quietest point) once the window reaches this.
  forceCutAtMs: number;
  // Shortest pause that counts as a gap between phrases.
  minGapMs: number;
  // A frame is quiet below max(minQuietRms, min(noise floor * quietFactor,
  // median * medianFactor)).
  minQuietRms: number;
  quietFactor: number;
  medianFactor: number;
  // A frame is speech at or above max(speechRms, noise floor * snrFactor).
  // Judging against the room's noise floor (not a fixed level) keeps steady
  // fan, HVAC and headset noise from reaching Whisper, which turns noise into
  // invented text ("Thank you.", repetition loops).
  speechRms: number;
  snrFactor: number;
  // Audio with less speech than this is not sent to the model at all.
  minSpeechMs: number;
  // The noise floor is the 10th-percentile frame level over this long.
  noiseWindowMs: number;
  // Speech is sent with this much context around it, not the noise beyond.
  paddingBeforeMs: number;
  paddingAfterMs: number;
};

export const defaultSegmenterOptions: SegmenterOptions = {
  sampleRate: 16_000,
  frameMs: 30,
  preferCutAfterMs: 5_000,
  forceCutAtMs: 15_000,
  minGapMs: 400,
  minQuietRms: 0.002,
  quietFactor: 2.5,
  medianFactor: 0.35,
  speechRms: 0.006,
  snrFactor: 3,
  minSpeechMs: 250,
  noiseWindowMs: 10_000,
  paddingBeforeMs: 200,
  paddingAfterMs: 300,
};

const frameSize = (options: SegmenterOptions) =>
  Math.round((options.sampleRate * options.frameMs) / 1000);
const samplesFor = (ms: number, options: SegmenterOptions) =>
  Math.round((options.sampleRate * ms) / 1000);

export function frameRms(
  samples: Float32Array,
  options: SegmenterOptions = defaultSegmenterOptions,
): Float32Array {
  const size = frameSize(options);
  const frames = new Float32Array(Math.floor(samples.length / size));
  for (let frame = 0; frame < frames.length; frame++) {
    let sum = 0;
    for (let i = frame * size; i < (frame + 1) * size; i++)
      sum += samples[i] * samples[i];
    frames[frame] = Math.sqrt(sum / size);
  }
  return frames;
}

function quietThreshold(frames: Float32Array, options: SegmenterOptions) {
  // The 15th percentile approximates the room's noise floor. In continuous
  // speech that "floor" is speech itself, so cap the threshold well below the
  // median level to keep speech from reading as quiet.
  const sorted = Float32Array.from(frames).sort();
  const floor = sorted[Math.floor(sorted.length * 0.15)] ?? 0;
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return Math.max(
    options.minQuietRms,
    Math.min(floor * options.quietFactor, median * options.medianFactor),
  );
}

export function percentile(values: ArrayLike<number>, fraction: number) {
  if (!values.length) return 0;
  const sorted = Float32Array.from(values).sort();
  return sorted[
    Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))
  ];
}

// Rolling estimate of the room's noise level. Real speech has gaps between
// words and phrases, so the quietest tenth of recent frames tracks the noise
// underneath it rather than the speech.
export class NoiseFloor {
  private frames: number[] = [];
  private carry = new Float32Array(0);

  constructor(
    private readonly options: SegmenterOptions = defaultSegmenterOptions,
  ) {}

  add(samples: Float32Array) {
    const joined = new Float32Array(this.carry.length + samples.length);
    joined.set(this.carry);
    joined.set(samples, this.carry.length);
    const frames = frameRms(joined, this.options);
    this.carry = joined.slice(frames.length * frameSize(this.options));
    this.frames.push(...frames);
    const keep = Math.ceil(this.options.noiseWindowMs / this.options.frameMs);
    if (this.frames.length > keep)
      this.frames.splice(0, this.frames.length - keep);
  }

  get value() {
    return percentile(this.frames, 0.1);
  }
}

export function speechThreshold(
  floor: number,
  options: SegmenterOptions = defaultSegmenterOptions,
) {
  return Math.max(options.speechRms, floor * options.snrFactor);
}

export type SpeechRegion = {
  // Sample range covering the speech plus padding.
  start: number;
  end: number;
  speechMs: number;
};

// The part of `samples` worth transcribing, or null when it holds too little
// speech. Leading and trailing noise is trimmed (keeping some padding) because
// Whisper tends to append invented words to it.
export function speechRegion(
  samples: Float32Array,
  floor: number,
  options: SegmenterOptions = defaultSegmenterOptions,
): SpeechRegion | null {
  const size = frameSize(options);
  const threshold = speechThreshold(floor, options);
  const frames = frameRms(samples, options);
  let first = -1;
  let last = -1;
  let count = 0;
  frames.forEach((rms, frame) => {
    if (rms < threshold) return;
    if (first < 0) first = frame;
    last = frame;
    count++;
  });
  const speechMs = count * options.frameMs;
  if (speechMs < options.minSpeechMs) return null;
  return {
    start: Math.max(
      0,
      first * size - samplesFor(options.paddingBeforeMs, options),
    ),
    end: Math.min(
      samples.length,
      (last + 1) * size + samplesFor(options.paddingAfterMs, options),
    ),
    speechMs,
  };
}

// Returns the sample index to cut at, or null to keep growing the window.
// Cuts land in the middle of a pause so words are not split.
export function findCut(
  samples: Float32Array,
  options: SegmenterOptions = defaultSegmenterOptions,
): number | null {
  if (samples.length < samplesFor(options.preferCutAfterMs, options))
    return null;
  const size = frameSize(options);
  const frames = frameRms(samples, options);
  const threshold = quietThreshold(frames, options);
  const minGapFrames = Math.ceil(options.minGapMs / options.frameMs);
  // Keep at least a second before the cut so segments carry context.
  const earliestFrame = Math.ceil(1000 / options.frameMs);

  let cut: number | null = null;
  let runStart = -1;
  for (let frame = 0; frame <= frames.length; frame++) {
    const quiet = frame < frames.length && frames[frame] < threshold;
    if (quiet && runStart < 0) runStart = frame;
    if (!quiet && runStart >= 0) {
      const middle = Math.floor((runStart + frame) / 2);
      if (frame - runStart >= minGapFrames && middle >= earliestFrame)
        cut = middle * size;
      runStart = -1;
    }
  }
  if (cut !== null) return cut;

  if (samples.length < samplesFor(options.forceCutAtMs, options)) return null;
  // No pause in a long stretch of speech: cut at the quietest frame of the
  // last three seconds rather than mid-syllable at the hard limit.
  const searchFrom = Math.max(
    earliestFrame,
    frames.length - Math.ceil(3000 / options.frameMs),
  );
  let quietest = frames.length - 1;
  for (let frame = searchFrom; frame < frames.length; frame++)
    if (frames[frame] < frames[quietest]) quietest = frame;
  return quietest * size + Math.floor(size / 2);
}

// Frame levels for a whole clip, kept so transcript chunks can be checked
// against the audio after it has been handed to the worker.
export type SpeechMap = {
  frames: Float32Array;
  threshold: number;
  frameMs: number;
};

export function speechMap(
  samples: Float32Array,
  options: SegmenterOptions = defaultSegmenterOptions,
): SpeechMap {
  const frames = frameRms(samples, options);
  return {
    frames,
    threshold: speechThreshold(percentile(frames, 0.1), options),
    frameMs: options.frameMs,
  };
}

export function speechMsBetween(
  map: SpeechMap,
  startMs: number,
  endMs: number,
) {
  const first = Math.max(0, Math.floor(startMs / map.frameMs));
  const last = Math.min(map.frames.length, Math.ceil(endMs / map.frameMs));
  let count = 0;
  for (let frame = first; frame < last; frame++)
    if (map.frames[frame] >= map.threshold) count++;
  return count * map.frameMs;
}

export type SampleRange = { start: number; end: number };

// Cuts a whole recording into slices for the full pass after Stop: at pauses,
// at most maxMs long, and only those with enough speech to transcribe. On real
// lectures, transcribing these one at a time made a third fewer word errors
// than Whisper's own overlapping 30 s windows, which merge badly where they
// overlap, and it never ran the model on stretches of noise.
export function speechSlices(
  samples: Float32Array,
  map: SpeechMap,
  {
    maxMs = 28_000,
    preferCutAfterMs = 20_000,
  }: { maxMs?: number; preferCutAfterMs?: number } = {},
  options: SegmenterOptions = defaultSegmenterOptions,
): SampleRange[] {
  const cutOptions = { ...options, preferCutAfterMs, forceCutAtMs: maxMs };
  const max = samplesFor(maxMs, options);
  const msAt = (sample: number) => (sample / options.sampleRate) * 1000;
  const slices: SampleRange[] = [];
  for (let start = 0; start < samples.length; ) {
    let end = Math.min(samples.length, start + max);
    if (end < samples.length)
      end = start + (findCut(samples.subarray(start, end), cutOptions) ?? max);
    if (speechMsBetween(map, msAt(start), msAt(end)) >= options.minSpeechMs)
      slices.push({ start, end });
    start = end;
  }
  return slices;
}
