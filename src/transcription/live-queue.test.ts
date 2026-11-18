import { expect, it } from 'vitest';
import type {
  TranscriptSegment,
  TranscriptionResult,
} from '../shared/contracts';
import { LiveCaptioner, type LiveState } from './live';
import { defaultTranscriptionModelId } from './model-catalog';
import type { FromWorker, ToWorker } from './protocol';
import { WhisperClient } from './whisper-client';

function setup() {
  const sent: ToWorker[] = [];
  const worker = {
    onmessage: null as ((event: MessageEvent<FromWorker>) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    terminate: () => {},
    postMessage: (message: ToWorker) => {
      sent.push(message);
    },
  };
  const client = new WhisperClient(defaultTranscriptionModelId, () => worker);
  const states: LiveState[] = [];
  const delivered: string[] = [];
  // The pushes below pause every 5 s, the segmenter's threshold rather than
  // the live default.
  const live = new LiveCaptioner(client, (state) => states.push(state), {
    preferCutAfterMs: 5_000,
    onSegment: (text) => delivered.push(text),
  });
  const requests = () => sent.filter((m) => m.type === 'transcribe');
  const reply = (id: number, text: string) => {
    const result: TranscriptionResult = {
      model: 'onnx-community/whisper-base.en',
      backend: 'wasm',
      segments: [{ seq: 0, startMs: 0, endMs: 100, text }],
    };
    worker.onmessage?.({
      data: { type: 'result', id, result },
    } as MessageEvent<FromWorker>);
  };
  let sample = 0;
  let seq = 0;
  const push = (ms: number, speech = true) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 100)
      live.push(
        Float32Array.from({ length: 1600 }, () => {
          const i = sample++;
          return speech && i % 4800 < 3840
            ? 0.1 * Math.sin((2 * Math.PI * 220 * i) / 16_000)
            : 0;
        }),
        { seq: seq++, startMs: sample / 16 - 100, endMs: sample / 16 },
      );
  };
  return { client, live, states, delivered, requests, reply, push };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

it('keeps capturing while inference is slow, then drains speech and its tail in order', async () => {
  const { live, states, delivered, requests, reply, push } = setup();
  for (let i = 0; i < 4; i++) {
    push(5000);
    push(600, false);
  }
  push(1000);
  // The real client has sent only one provisional request, while capture has
  // continued through several pause boundaries and queued their commits.
  expect(requests()).toHaveLength(1);
  const finished = live.finish();
  reply(2, 'early out-of-order result');
  expect(requests()).toHaveLength(1);
  reply(1, 'stale provisional');
  await flush();
  let settled = false;
  let segments: TranscriptSegment[] = [];
  void finished.then((value) => {
    settled = true;
    segments = value;
  });
  let index = 1;
  while (!settled && index < 10) {
    expect(requests()).toHaveLength(index + 1);
    const request = requests()[index];
    reply(request.id + 1, 'future result');
    expect(requests()).toHaveLength(index + 1);
    reply(request.id, `Part ${index}.`);
    await flush();
    index++;
  }
  expect(settled).toBe(true);
  expect(segments).toHaveLength(5);
  expect(segments.map(({ seq }) => seq)).toEqual([0, 1, 2, 3, 4]);
  expect(delivered).toEqual(segments.map(({ text }) => text));
  expect(segments.at(-1)!.endMs).toBe(23_400);
  expect(states.at(-1)!.committed).toBe(
    'Part 1. Part 2. Part 3. Part 4. Part 5.',
  );
  expect(
    states.some((state) =>
      /stale|future|out-of-order/.test(state.committed + state.provisional),
    ),
  ).toBe(false);
});

it('cancels a live backlog before the next recording uses the same worker', async () => {
  const { client, live, states, delivered, requests, reply, push } = setup();
  for (let i = 0; i < 3; i++) {
    push(5000);
    push(600, false);
  }
  live.cancel();
  const count = states.length;
  const next = client.transcribe(new Float32Array(1600));
  reply(requests()[0].id, 'old recording');
  await flush();
  expect(requests()).toHaveLength(2);
  reply(requests()[1].id, 'new recording');
  expect((await next).segments[0].text).toBe('new recording');
  expect(states).toHaveLength(count);
  expect(delivered).toEqual([]);
  expect(await live.finish()).toEqual([]);
});
