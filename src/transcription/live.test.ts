import { beforeEach, expect, it, vi } from 'vitest';
import type { TranscriptionResult } from '../shared/contracts';
import {
  LiveCaptioner,
  type CommitDiagnostic,
  type LiveOptions,
  type LiveState,
} from './live';
import type { TranscribeOptions } from './whisper-client';
import { TranscriptionError } from './protocol';

const rate = 16_000;
type Kind = 'speech' | 'silence' | 'noise';
// "speech" is word-like tone bursts (240 ms on, 60 ms off) on a running
// clock so bursts continue across blocks; "noise" is steady room noise at
// ~0.015 RMS, which a fixed silence threshold would treat as speech.
let clock = 0;
let seed = 1;
const block = (kind: Kind, ms = 100) => {
  const samples = new Float32Array((rate * ms) / 1000);
  for (let i = 0; i < samples.length; i++, clock++) {
    seed = (seed * 16807) % 2147483647;
    if (kind === 'noise') samples[i] = ((seed / 2147483647) * 2 - 1) * 0.026;
    else if (kind === 'speech' && clock % (0.3 * rate) < 0.24 * rate)
      samples[i] = 0.1 * Math.sin((2 * Math.PI * 220 * clock) / rate);
  }
  return samples;
};

// Plain text, or timed chunks like Whisper's timestamps.
type Reply = string | Array<{ startMs: number; text: string }>;
type Call = {
  samples: Float32Array;
  options?: TranscribeOptions;
  resolve: (reply: Reply) => void;
  reject: (error: unknown) => void;
};

let calls: Call[];
let now: number;
let states: LiveState[];
let diagnostics: CommitDiagnostic[];
const whisper = {
  transcribe: (samples: Float32Array, options?: TranscribeOptions) =>
    new Promise<TranscriptionResult>((resolve, reject) =>
      calls.push({
        samples,
        options,
        reject,
        resolve: (reply) =>
          resolve({
            model: 'onnx-community/whisper-base.en',
            backend: 'webgpu',
            segments: (typeof reply === 'string'
              ? reply
                ? [{ startMs: 0, text: reply }]
                : []
              : reply
            ).map((chunk, seq) => ({ seq, endMs: chunk.startMs, ...chunk })),
          }),
      }),
    ),
};
const last = () => states.at(-1)!;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

// These tests cover how commits work, so they keep the segmenter's 5 s
// threshold rather than the live default.
function captioner(options: Partial<LiveOptions> = {}) {
  return new LiveCaptioner(whisper, (state) => states.push(state), {
    preferCutAfterMs: 5_000,
    now: () => now,
    onCommit: (diagnostic) => diagnostics.push(diagnostic),
    ...options,
  });
}
const captureClocks = new WeakMap<
  LiveCaptioner,
  { seq: number; samples: number }
>();
function feed(live: LiveCaptioner, samples: Float32Array) {
  const clock = captureClocks.get(live) ?? { seq: 0, samples: 0 };
  live.push(samples, {
    seq: clock.seq++,
    startMs: Math.round(clock.samples / 16),
    endMs: Math.round((clock.samples + samples.length) / 16),
  });
  clock.samples += samples.length;
  captureClocks.set(live, clock);
}
function push(live: LiveCaptioner, kind: Kind, ms: number) {
  for (let t = 0; t < ms; t += 100) {
    now += 100;
    feed(live, block(kind));
  }
}

beforeEach(() => {
  calls = [];
  now = 0;
  states = [];
  diagnostics = [];
  clock = 0;
  seed = 1;
});

it('runs one replaceable pass at a time once enough new audio arrives', async () => {
  const live = captioner();
  push(live, 'speech', 200);
  expect(calls).toHaveLength(0);
  // 300 ms of audio holds only 240 ms of speech: below the 250 ms minimum.
  push(live, 'speech', 100);
  expect(calls).toHaveLength(0);
  push(live, 'speech', 100);
  expect(calls).toHaveLength(1);
  expect(calls[0].options).toMatchObject({ replaceable: true });
  expect(calls[0].samples).toHaveLength(0.4 * rate);
  push(live, 'speech', 1000);
  expect(calls).toHaveLength(1);

  now += 250;
  calls[0].resolve('Good morning');
  await flush();
  expect(last()).toEqual({
    committed: '',
    provisional: 'Good morning',
    lagMs: 1000 + 250 + 100,
  });
  // The next pass covers everything buffered so far.
  expect(calls).toHaveLength(2);
  expect(calls[1].samples).toHaveLength(1.4 * rate);
});

it('skips silent windows without running the model', () => {
  const live = captioner();
  push(live, 'silence', 3000);
  expect(calls).toHaveLength(0);
});

it('never sends steady room noise to the model', async () => {
  const live = captioner();
  push(live, 'noise', 8000);
  expect(calls).toHaveLength(0);
  expect(await live.finish()).toEqual([]);
  expect(calls).toHaveLength(0);
  expect(diagnostics).toEqual([
    expect.objectContaining({ outcome: 'gated', relaxed: false }),
  ]);
});

it('trims room noise around speech before transcribing', async () => {
  const live = captioner();
  push(live, 'noise', 3000);
  // Words over the same room noise.
  for (let t = 0; t < 1200; t += 100) {
    now += 100;
    const words = block('speech');
    const noise = block('noise');
    feed(
      live,
      words.map((sample, i) => sample + noise[i]),
    );
  }
  calls[0].resolve('Good');
  await flush();
  // The window now holds 4.2 s, but only the 1.2 s of words and the 200 ms
  // before them are sent (the window ends with the last word).
  const sent = calls.at(-1)!.samples;
  expect(calls).toHaveLength(2);
  expect(sent.length / rate).toBeCloseTo(1.4, 1);
});

it('commits at a pause, keeping the provisional text until the commit lands', async () => {
  const live = captioner();
  push(live, 'speech', 400);
  calls[0].resolve('Today we talk about sorting');
  await flush();
  push(live, 'speech', 4600);
  push(live, 'silence', 600);
  const commit = calls.find((call) => !call.options?.replaceable);
  expect(commit).toBeDefined();
  // Commits only use the text, so they skip Whisper's timestamps.
  expect(commit!.options).toMatchObject({ timestamps: false });
  expect(commit!.samples.length).toBeGreaterThan(5 * rate);
  expect(last().provisional).toContain('Today we talk about sorting');

  commit!.resolve('Today we talk about sorting algorithms.');
  await flush();
  expect(last().committed).toBe('Today we talk about sorting algorithms.');
});

it('waits for 8 seconds of audio before committing by default', () => {
  const live = new LiveCaptioner(whisper, () => {});
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  expect(calls.filter((call) => !call.options?.replaceable)).toHaveLength(0);
  push(live, 'speech', 2500);
  push(live, 'silence', 600);
  expect(calls.filter((call) => !call.options?.replaceable)).toHaveLength(1);
});

it('keeps the provisional text when a commit fails or comes back empty', async () => {
  const live = captioner();
  push(live, 'speech', 400);
  calls[0].resolve('Today we talk about sorting');
  await flush();
  push(live, 'speech', 4600);
  push(live, 'silence', 600);
  // Finish the pass made stale by the commit so the next one can start.
  calls
    .filter((call) => call.options?.replaceable)
    .at(-1)!
    .resolve('stale');
  await flush();
  push(live, 'speech', 400);
  calls.at(-1)!.resolve('Merge sort');
  await flush();
  expect(last().provisional).toContain('Merge sort');
  push(live, 'speech', 4600);
  push(live, 'silence', 600);
  const [first, second] = calls.filter((call) => !call.options?.replaceable);
  first.reject(new TranscriptionError('inference-failed'));
  second.resolve('[BLANK_AUDIO]');
  await flush();
  expect(last().committed).toBe('Today we talk about sorting Merge sort');
  expect(diagnostics).toEqual([
    expect.objectContaining({
      outcome: 'failed',
      backend: null,
      usedFallback: true,
    }),
    expect.objectContaining({
      outcome: 'filtered',
      backend: 'webgpu',
      usedFallback: true,
    }),
  ]);
});

it('commits quiet speech the provisional pass heard, without repeating later words', async () => {
  const live = captioner();
  // 240 ms of words: under the 250 ms gate on its own. After a pause, more
  // words bring the window over it, so the provisional pass runs.
  push(live, 'silence', 3900);
  push(live, 'speech', 300);
  push(live, 'silence', 600);
  push(live, 'speech', 100);
  expect(calls).toHaveLength(1);
  // The pass starts 200 ms before the first word (3.7 s); the second chunk
  // is the speech at 4.8 s, after the pause the commit will cut in.
  calls[0].resolve([
    { startMs: 0, text: 'Big O' },
    { startMs: 1100, text: 'notation' },
  ]);
  await flush();
  expect(last().provisional).toBe('Big O notation');

  push(live, 'speech', 100);
  const commit = calls.find((call) => !call.options?.replaceable);
  expect(commit).toBeDefined();
  // Trimmed to the words plus padding, not the 4.4 s slice.
  expect(commit!.samples.length / rate).toBeCloseTo(0.74, 1);
  expect(last().provisional).toBe('Big O');

  commit!.resolve('');
  await flush();
  expect(last().committed).toBe('Big O');
  expect(diagnostics).toEqual([
    expect.objectContaining({
      outcome: 'empty',
      backend: 'webgpu',
      relaxed: true,
      usedFallback: true,
      textLength: 5,
    }),
  ]);
});

it('keeps committed text in order when segments finish out of order', async () => {
  const live = captioner();
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  const commits = calls.filter((call) => !call.options?.replaceable);
  expect(commits).toHaveLength(2);

  commits[1].resolve('Second.');
  await flush();
  expect(last().committed).toBe('');
  expect(last().provisional).toContain('Second.');
  commits[0].resolve('First.');
  await flush();
  expect(last().committed).toBe('First. Second.');
});

it('ignores a provisional result made stale by a commit', async () => {
  const live = captioner();
  push(live, 'speech', 400);
  push(live, 'speech', 4600);
  push(live, 'silence', 600);
  calls[0].resolve('stale words');
  await flush();
  expect(states.some((state) => state.provisional === 'stale words')).toBe(
    false,
  );
});

it('drops a failed segment and keeps the rest', async () => {
  const live = captioner();
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  const [first, second] = calls.filter((call) => !call.options?.replaceable);
  first.reject(new TranscriptionError('inference-failed'));
  second.resolve('Still here.');
  await flush();
  expect(last().committed).toBe('Still here.');
});

it('tolerates superseded provisional passes', async () => {
  const live = captioner();
  push(live, 'speech', 400);
  calls[0].reject(new TranscriptionError('superseded'));
  await flush();
  push(live, 'speech', 300);
  expect(calls).toHaveLength(2);
});

it('surfaces an unexpected provisional callback error', async () => {
  const error = new Error('Synthetic callback failure');
  const live = new LiveCaptioner(whisper, () => {
    throw error;
  });
  push(live, 'speech', 400);
  const failed = expect(live['pass']).rejects.toBe(error);
  calls[0].resolve('Words.');
  await failed;
  live.cancel();
});

it.each(['onCommit', 'onSegment'] as const)(
  'cleans up a throwing %s callback and reports it through finish',
  async (callback) => {
    const error = new Error('Synthetic commit failure');
    const live = captioner({
      [callback]: () => {
        throw error;
      },
    });
    push(live, 'speech', 5000);
    push(live, 'silence', 600);
    calls
      .find((call) => !call.options?.replaceable)!
      .resolve('Committed words.');
    await flush();
    expect(live['commits'].size).toBe(0);
    await expect(live.finish()).rejects.toBe(error);
    live.cancel();
  },
);

it('checks production PCM sequence and timing before accepting a block', () => {
  const live = captioner();
  live.push(block('speech'), { seq: 0, startMs: 0, endMs: 100 });
  expect(() =>
    live.push(block('speech'), { seq: 0, startMs: 100, endMs: 200 }),
  ).toThrow('Non-contiguous live audio.');
  expect(() =>
    live.push(block('speech'), { seq: 1, startMs: 150, endMs: 250 }),
  ).toThrow('Non-contiguous live audio.');
  expect(() =>
    live.push(block('speech'), { seq: 1, startMs: 100, endMs: 150 }),
  ).toThrow('Non-contiguous live audio.');
  live.push(block('speech'), { seq: 1, startMs: 100, endMs: 200 });
});

it('commits the tail on finish and returns timed segments', async () => {
  const live = captioner();
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  push(live, 'speech', 1000);
  const finished = live.finish();
  const commits = calls.filter((call) => !call.options?.replaceable);
  expect(commits).toHaveLength(2);
  commits[0].resolve('First part.');
  commits[1].resolve('[BLANK_AUDIO] Tail.');
  const segments = await finished;
  expect(segments.map((segment) => segment.text)).toEqual([
    'First part.',
    'Tail.',
  ]);
  // Timestamps follow the trimmed speech: the second segment starts 200 ms
  // before its first word, after the pause the first one was cut in.
  expect(segments[0].startMs).toBe(0);
  expect(segments[0].endMs).toBeLessThanOrEqual(segments[1].startMs);
  expect(segments[1].startMs).toBeCloseTo(5400, -2);
  expect(segments[1].endMs).toBe(6600);
  expect(last().provisional).toBe('');

  // Audio after finish is ignored.
  const before = calls.length;
  push(live, 'speech', 1000);
  expect(calls).toHaveLength(before);
});

it('emits nothing after cancel', async () => {
  const live = captioner();
  push(live, 'speech', 400);
  live.cancel();
  const count = states.length;
  calls[0].resolve('late');
  await flush();
  push(live, 'speech', 1000);
  expect(states).toHaveLength(count);
});

it('honors a longer configured window before forcing a commit', () => {
  const live = new LiveCaptioner(whisper, () => {}, {
    now: () => now,
    forceCutAtMs: 60_000,
  });
  const spy = vi.spyOn(whisper, 'transcribe');
  push(live, 'speech', 66_000);
  expect(spy.mock.calls.some(([, options]) => !options?.replaceable)).toBe(
    true,
  );
});

it('shares completion across racing finishes and skips a silent trailing window', async () => {
  const live = captioner();
  push(live, 'speech', 1000);
  const first = live.finish();
  expect(live.finish()).toBe(first);
  calls.find((call) => !call.options?.replaceable)!.resolve('Tail.');
  expect(await first).toEqual([
    expect.objectContaining({ seq: 0, startMs: 0, endMs: 1000, text: 'Tail.' }),
  ]);

  const quiet = captioner();
  push(quiet, 'silence', 800);
  const count = calls.length;
  expect(await quiet.finish()).toEqual([]);
  expect(calls).toHaveLength(count);
});

it('aborts every live request and discards late commits after cancellation', async () => {
  const live = captioner();
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  live.cancel();
  expect(calls.every((call) => call.options?.signal?.aborted)).toBe(true);
  for (const call of calls) call.resolve('Cancelled words');
  await flush();
  expect(diagnostics).toEqual([]);
  expect(await live.finish()).toEqual([]);
});

it('accepts a batched block longer than the forced-cut limit without losing its tail', async () => {
  const live = captioner();
  feed(live, block('speech', 31_000));
  const finished = live.finish();
  const commits = calls.filter((call) => !call.options?.replaceable);
  expect(commits.length).toBeGreaterThanOrEqual(3);
  for (const [index, call] of commits.entries()) {
    expect(call.samples.length).toBeLessThanOrEqual(15 * rate);
    call.resolve(`Part ${index}.`);
  }
  const segments = await finished;
  expect(segments.map(({ seq }) => seq)).toEqual(commits.map((_, i) => i));
  expect(segments.at(-1)!.endMs).toBe(31_000);
  for (let i = 1; i < segments.length; i++)
    expect(segments[i].startMs).toBeGreaterThanOrEqual(segments[i - 1].endMs);
});

it('delivers each committed segment once, in spoken order', async () => {
  const segments: string[] = [];
  const live = captioner({ onSegment: (text) => segments.push(text) });
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  const [first, second] = calls.filter((call) => !call.options?.replaceable);

  second.resolve('Second.');
  await flush();
  expect(segments).toEqual([]);
  first.resolve('First.');
  await flush();
  expect(segments).toEqual(['First.', 'Second.']);
  live.cancel();
});
