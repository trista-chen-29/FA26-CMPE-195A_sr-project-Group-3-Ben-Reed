import { describe, expect, it } from 'vitest';
import {
  defaultSegmenterOptions as options,
  findCut,
  frameRms,
  NoiseFloor,
  speechMap,
  speechMsBetween,
  speechRegion,
  speechSlices,
} from './segmenter';

const rate = options.sampleRate;

// Synthetic fixtures: "speech" is a steady 220 Hz tone, "words" are tone
// bursts with the short gaps real speech has (240 ms on, 60 ms off), "noise"
// is steady room noise at ~0.015 RMS, and silence is a faint hiss.
type Kind = 'speech' | 'words' | 'noise' | 'silence';
function build(...parts: Array<[Kind, number]>) {
  const total = parts.reduce((sum, [, ms]) => sum + (ms * rate) / 1000, 0);
  const samples = new Float32Array(total);
  let offset = 0;
  let seed = 1;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };
  for (const [kind, ms] of parts) {
    const length = (ms * rate) / 1000;
    for (let i = 0; i < length; i++) {
      const hiss = random() * 0.0005;
      const tone = 0.1 * Math.sin((2 * Math.PI * 220 * (offset + i)) / rate);
      const inWord = i % (0.3 * rate) < 0.24 * rate;
      samples[offset + i] =
        kind === 'speech'
          ? tone + hiss
          : kind === 'words'
            ? (inWord ? tone : 0) + hiss
            : kind === 'noise'
              ? random() * 0.026
              : hiss;
    }
    offset += length;
  }
  return samples;
}

const seconds = (sample: number | null) =>
  sample === null ? null : +(sample / rate).toFixed(2);

it('measures RMS per 30 ms frame', () => {
  const frames = frameRms(build(['speech', 300], ['silence', 300]));
  expect(frames).toHaveLength(20);
  expect(frames[0]).toBeCloseTo(0.1 / Math.SQRT2, 2);
  expect(frames[19]).toBeLessThan(0.001);
});

function floorOf(samples: Float32Array) {
  const noise = new NoiseFloor();
  noise.add(samples);
  return noise.value;
}

it('tracks the room noise floor, not the speech over it', () => {
  expect(floorOf(build(['silence', 3000]))).toBeLessThan(0.001);
  expect(floorOf(build(['noise', 3000]))).toBeCloseTo(0.015, 2);
  // Gaps between words expose the noise underneath.
  const room = build(['noise', 3000]);
  const mixed = build(['words', 3000]).map((sample, i) => sample + room[i]);
  expect(floorOf(mixed)).toBeLessThan(0.03);
});

it('builds the floor from odd-sized blocks and forgets old audio', () => {
  const noise = new NoiseFloor();
  const quiet = build(['silence', 2000]);
  for (let i = 0; i < quiet.length; i += 1000)
    noise.add(quiet.subarray(i, i + 1000));
  expect(noise.value).toBeLessThan(0.001);
  noise.add(build(['noise', 11_000]));
  expect(noise.value).toBeCloseTo(0.015, 2);
});

it('finds no speech in steady room noise above the old fixed threshold', () => {
  // ~0.015 RMS: louder than the 0.006 absolute minimum, so a fixed threshold
  // would send this to Whisper.
  const room = build(['noise', 4000]);
  expect(speechRegion(room, floorOf(room))).toBeNull();
});

it('finds words over room noise and trims the noise around them', () => {
  const noise = build(['noise', 6000]);
  const speech = build(['noise', 2000], ['words', 1200], ['noise', 2800]);
  const samples = speech.map((sample, i) =>
    i >= 2 * rate && i < 3.2 * rate ? sample + noise[i] : sample,
  );
  const region = speechRegion(samples, floorOf(noise))!;
  expect(region).not.toBeNull();
  expect(seconds(region.start)).toBeCloseTo(1.8, 1);
  // The last burst ends at 3.14 s; 300 ms of padding follows it.
  expect(seconds(region.end)).toBeCloseTo(3.44, 1);
  expect(region.speechMs).toBeGreaterThanOrEqual(900);
});

it('keeps quiet-room speech and ignores clicks', () => {
  const quiet = floorOf(build(['silence', 2000]));
  expect(
    speechRegion(build(['silence', 2000], ['words', 600]), quiet),
  ).not.toBeNull();
  // Shorter than the 250 ms minimum.
  expect(
    speechRegion(build(['silence', 2000], ['speech', 150]), quiet),
  ).toBeNull();
});

it('maps speech across a whole clip for checking transcript chunks', () => {
  const map = speechMap(
    build(['silence', 2000], ['words', 3000], ['silence', 2000]),
  );
  expect(speechMsBetween(map, 0, 1950)).toBe(0);
  expect(speechMsBetween(map, 2000, 5000)).toBeGreaterThan(2000);
  expect(speechMsBetween(map, 5000, 7000)).toBeLessThan(100);
});

it('waits for at least five seconds before cutting', () => {
  expect(
    findCut(build(['speech', 2000], ['silence', 800], ['speech', 1500])),
  ).toBe(null);
});

it('cuts in the middle of the latest pause after five seconds', () => {
  const cut = findCut(
    build(
      ['speech', 2000],
      ['silence', 600],
      ['speech', 2500],
      ['silence', 800],
      ['speech', 500],
    ),
  );
  // Second pause spans 5.1–5.9 s.
  expect(seconds(cut)).toBeCloseTo(5.5, 1);
});

it('ignores pauses shorter than the minimum gap', () => {
  expect(
    findCut(build(['speech', 3000], ['silence', 200], ['speech', 3000])),
  ).toBe(null);
});

it('cuts at a pause that ends exactly at the window edge', () => {
  const cut = findCut(build(['speech', 5000], ['silence', 600]));
  expect(seconds(cut)).toBeCloseTo(5.3, 1);
});

it('does not cut inside the first second', () => {
  expect(findCut(build(['silence', 900], ['speech', 5000]))).toBe(null);
});

it('forces a cut at the quietest point once speech runs for 15 seconds', () => {
  const samples = build(['speech', 13_000], ['silence', 90], ['speech', 2000]);
  // The 90 ms dip is too short to be a gap but is the quietest point.
  expect(seconds(findCut(samples))).toBeCloseTo(13.04, 1);
  expect(findCut(build(['speech', 14_000]))).toBe(null);
  const cut = findCut(build(['speech', 15_000]));
  expect(cut).not.toBeNull();
  expect(cut!).toBeLessThan(15 * rate);
  expect(cut!).toBeGreaterThan(12 * rate);
});

it('adapts the quiet threshold to a noisy room', () => {
  // Room noise at 0.01 RMS would be "speech" with a fixed threshold.
  const noisy = build(['speech', 3000], ['silence', 600], ['speech', 3000]).map(
    (sample, i) => sample + 0.014 * Math.sin(i * 1.3),
  );
  expect(seconds(findCut(noisy))).toBeCloseTo(3.3, 1);
});

it('honors custom preferred and forced boundaries within the caller window', () => {
  const custom = {
    ...options,
    preferCutAfterMs: 2000,
    forceCutAtMs: 6000,
    minGapMs: 300,
  };
  expect(findCut(build(['speech', 1900]), custom)).toBeNull();
  const pause = findCut(build(['speech', 2100], ['silence', 400]), custom);
  expect(seconds(pause)).toBeCloseTo(2.3, 1);
  expect(findCut(build(['speech', 6000]), custom)).toBeLessThanOrEqual(
    6 * rate,
  );
});

describe('speechSlices', () => {
  const slices = (samples: Float32Array) =>
    speechSlices(samples, speechMap(samples)).map(({ start, end }) => [
      seconds(start),
      seconds(end),
    ]);

  it('cuts long speech at pauses into slices of at most 28 seconds', () => {
    const clip = build(
      ['words', 22_000],
      ['silence', 800],
      ['words', 22_000],
      ['silence', 800],
      ['words', 10_000],
    );
    const result = slices(clip);
    expect(result).toHaveLength(3);
    // Each cut falls in a pause, and together the slices cover the clip.
    expect(result[0][1]).toBeGreaterThan(22);
    expect(result[0][1]).toBeLessThan(22.8);
    expect(result[1][0]).toBe(result[0][1]);
    expect(result[2][1]).toBe(seconds(clip.length));
    for (const [start, end] of result)
      expect(end! - start!).toBeLessThanOrEqual(28);
  });

  it('forces a cut in speech with no pause', () => {
    // The gaps between these words are too short to count as pauses.
    const result = slices(build(['words', 60_000]));
    expect(result.length).toBeGreaterThanOrEqual(3);
    for (const [start, end] of result)
      expect(end! - start!).toBeLessThanOrEqual(28);
  });

  it('leaves out long stretches without speech', () => {
    const result = slices(
      build(['words', 5_000], ['silence', 60_000], ['words', 5_000]),
    );
    expect(result.length).toBeGreaterThanOrEqual(2);
    expect(result[0][0]).toBe(0);
    expect(result.at(-1)![1]).toBe(70);
    // Slices keep some of the silence around speech, but at least 20 s of it
    // never reaches the model.
    const covered = result.reduce(
      (sum, [start, end]) => sum + end! - start!,
      0,
    );
    expect(covered).toBeLessThanOrEqual(50);
  });

  it('finds nothing to transcribe in room noise', () => {
    expect(slices(build(['noise', 30_000]))).toEqual([]);
  });
});
