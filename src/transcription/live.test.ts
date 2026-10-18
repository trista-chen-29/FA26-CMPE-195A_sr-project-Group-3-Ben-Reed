import { beforeEach, expect, it, vi } from 'vitest';
import type { TranscriptionResult } from '../shared/contracts';
import { cleanCaption, LiveCaptioner, type LiveState } from './live';
import type { TranscribeOptions } from './whisper-client';
import { TranscriptionError } from './protocol';

const rate = 16_000;
const block = (kind: 'speech' | 'silence', ms = 100) => {
  const samples = new Float32Array((rate * ms) / 1000);
  if (kind === 'speech')
    for (let i = 0; i < samples.length; i++)
      samples[i] = 0.1 * Math.sin((2 * Math.PI * 220 * i) / rate);
  return samples;
};

type Call = {
  samples: Float32Array;
  options?: TranscribeOptions;
  resolve: (text: string) => void;
  reject: (error: unknown) => void;
};

let calls: Call[];
let now: number;
let states: LiveState[];
const whisper = {
  transcribe: (samples: Float32Array, options?: TranscribeOptions) =>
    new Promise<TranscriptionResult>((resolve, reject) =>
      calls.push({
        samples,
        options,
        reject,
        resolve: (text) =>
          resolve({
            model: 'onnx-community/whisper-base.en',
            backend: 'webgpu',
            segments: text ? [{ seq: 0, startMs: 0, endMs: 0, text }] : [],
          }),
      }),
    ),
};
const last = () => states.at(-1)!;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function captioner() {
  return new LiveCaptioner(whisper, (state) => states.push(state), {
    now: () => now,
  });
}
function push(live: LiveCaptioner, kind: 'speech' | 'silence', ms: number) {
  for (let t = 0; t < ms; t += 100) {
    now += 100;
    live.push(block(kind));
  }
}

beforeEach(() => {
  calls = [];
  now = 0;
  states = [];
});

it('cleans Whisper non-speech markers out of captions', () => {
  expect(cleanCaption(' [BLANK_AUDIO] ')).toBe('');
  expect(cleanCaption('(music) Hello  *coughs* there.')).toBe('Hello there.');
  expect(cleanCaption(' . ')).toBe('');
});

it('runs one replaceable pass at a time once enough new audio arrives', async () => {
  const live = captioner();
  push(live, 'speech', 200);
  expect(calls).toHaveLength(0);
  push(live, 'speech', 100);
  expect(calls).toHaveLength(1);
  expect(calls[0].options).toEqual({ replaceable: true });
  expect(calls[0].samples).toHaveLength(0.3 * rate);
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
  expect(calls[1].samples).toHaveLength(1.3 * rate);
});

it('skips silent windows without running the model', () => {
  const live = captioner();
  push(live, 'silence', 3000);
  expect(calls).toHaveLength(0);
});

it('commits at a pause, keeping the provisional text until the commit lands', async () => {
  const live = captioner();
  push(live, 'speech', 300);
  calls[0].resolve('Today we talk about sorting');
  await flush();
  push(live, 'speech', 4700);
  push(live, 'silence', 600);
  const commit = calls.find((call) => !call.options);
  expect(commit).toBeDefined();
  expect(commit!.samples.length).toBeGreaterThan(5 * rate);
  expect(last().provisional).toContain('Today we talk about sorting');

  commit!.resolve('Today we talk about sorting algorithms.');
  await flush();
  expect(last().committed).toBe('Today we talk about sorting algorithms.');
});

it('keeps committed text in order when segments finish out of order', async () => {
  const live = captioner();
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  const commits = calls.filter((call) => !call.options);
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
  push(live, 'speech', 300);
  push(live, 'speech', 4700);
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
  const [first, second] = calls.filter((call) => !call.options);
  first.reject(new TranscriptionError('inference-failed'));
  second.resolve('Still here.');
  await flush();
  expect(last().committed).toBe('Still here.');
});

it('tolerates superseded provisional passes', async () => {
  const live = captioner();
  push(live, 'speech', 300);
  calls[0].reject(new TranscriptionError('superseded'));
  await flush();
  push(live, 'speech', 300);
  expect(calls).toHaveLength(2);
});

it('commits the tail on finish and returns timed segments', async () => {
  const live = captioner();
  push(live, 'speech', 5000);
  push(live, 'silence', 600);
  push(live, 'speech', 1000);
  const finished = live.finish();
  const commits = calls.filter((call) => !call.options);
  expect(commits).toHaveLength(2);
  commits[0].resolve('First part.');
  commits[1].resolve('[BLANK_AUDIO] Tail.');
  const segments = await finished;
  expect(segments.map((segment) => segment.text)).toEqual([
    'First part.',
    'Tail.',
  ]);
  expect(segments[0].startMs).toBe(0);
  expect(segments[0].endMs).toBe(segments[1].startMs);
  expect(segments[1].endMs).toBe(6600);
  expect(last().provisional).toBe('');

  // Audio after finish is ignored.
  const before = calls.length;
  push(live, 'speech', 1000);
  expect(calls).toHaveLength(before);
});

it('emits nothing after cancel', async () => {
  const live = captioner();
  push(live, 'speech', 300);
  live.cancel();
  const count = states.length;
  calls[0].resolve('late');
  await flush();
  push(live, 'speech', 1000);
  expect(states).toHaveLength(count);
});

it('commits rather than overflowing if the segmenter never cuts', () => {
  const live = new LiveCaptioner(whisper, () => {}, {
    now: () => now,
    forceCutAtMs: 60_000,
  });
  const spy = vi.spyOn(whisper, 'transcribe');
  push(live, 'speech', 66_000);
  expect(spy.mock.calls.some(([, options]) => !options)).toBe(true);
});
