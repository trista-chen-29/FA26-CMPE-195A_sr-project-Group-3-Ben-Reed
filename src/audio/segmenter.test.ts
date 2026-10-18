import { expect, it } from 'vitest';
import {
  defaultSegmenterOptions as options,
  findCut,
  frameRms,
  isSilent,
} from './segmenter';

const rate = options.sampleRate;

// Synthetic fixtures: "speech" is a 220 Hz tone, silence is a faint hiss.
function build(...parts: Array<['speech' | 'silence', number]>) {
  const total = parts.reduce((sum, [, ms]) => sum + (ms * rate) / 1000, 0);
  const samples = new Float32Array(total);
  let offset = 0;
  let seed = 1;
  for (const [kind, ms] of parts) {
    const length = (ms * rate) / 1000;
    for (let i = 0; i < length; i++) {
      seed = (seed * 16807) % 2147483647;
      const hiss = ((seed / 2147483647) * 2 - 1) * 0.0005;
      samples[offset + i] =
        kind === 'speech'
          ? 0.1 * Math.sin((2 * Math.PI * 220 * (offset + i)) / rate) + hiss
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

it('treats near-silence as silent and speech as speech', () => {
  expect(isSilent(build(['silence', 3000]))).toBe(true);
  expect(isSilent(new Float32Array(16_000))).toBe(true);
  expect(isSilent(build(['speech', 3000]))).toBe(false);
  // A short word in a long quiet window still counts as speech.
  expect(isSilent(build(['silence', 2000], ['speech', 200]))).toBe(false);
  // A click shorter than three frames does not.
  expect(isSilent(build(['silence', 2000], ['speech', 60]))).toBe(true);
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
