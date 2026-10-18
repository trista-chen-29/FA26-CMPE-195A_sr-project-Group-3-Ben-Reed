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
  // A window is silent when fewer than minSpeechFrames reach speechRms.
  // Deliberately conservative: skipping speech loses words, while letting
  // noise through only costs a model run.
  speechRms: number;
  minSpeechFrames: number;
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
  minSpeechFrames: 3,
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

export function isSilent(
  samples: Float32Array,
  options: SegmenterOptions = defaultSegmenterOptions,
): boolean {
  let speech = 0;
  for (const rms of frameRms(samples, options))
    if (rms >= options.speechRms && ++speech >= options.minSpeechFrames)
      return false;
  return true;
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
