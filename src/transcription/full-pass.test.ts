import { expect, it, vi } from 'vitest';
import { defaultSegmenterOptions, speechMap } from '../audio/segmenter';
import type { TranscriptionResult } from '../shared/contracts';
import { transcribeSlices } from './full-pass';
import { filterSegments } from './hallucination';
import type { TranscribeOptions } from './whisper-client';

const rate = 16_000;

// Synthetic word bursts (240 ms on, 60 ms off) and silence.
function build(...parts: Array<['words' | 'silence', number]>) {
  const samples = new Float32Array(
    parts.reduce((sum, [, ms]) => sum + (ms * rate) / 1000, 0),
  );
  let offset = 0;
  for (const [kind, ms] of parts) {
    const length = (ms * rate) / 1000;
    for (let i = 0; kind === 'words' && i < length; i++)
      if (i % (0.3 * rate) < 0.24 * rate)
        samples[offset + i] = 0.1 * Math.sin((2 * Math.PI * 220 * i) / rate);
    offset += length;
  }
  return samples;
}

function fakeWhisper() {
  const sent: Float32Array[] = [];
  const transcribe = vi.fn(
    async (samples: Float32Array, _options?: TranscribeOptions) => {
      sent.push(samples);
      const seconds = samples.length / rate;
      return {
        model: 'onnx-community/whisper-base.en',
        backend: 'webgpu',
        segments: [
          { seq: 0, startMs: 0, endMs: 1000, text: `slice ${sent.length}` },
          // Whisper sometimes ends a segment past the audio it was given.
          { seq: 1, startMs: 1000, endMs: seconds * 1000 + 500, text: 'end' },
        ],
      } satisfies TranscriptionResult;
    },
  );
  return { transcribe, sent };
}

it('places each slice on the recording timeline', async () => {
  const samples = build(['words', 22_000], ['silence', 800], ['words', 10_000]);
  const whisper = fakeWhisper();
  const result = await transcribeSlices(whisper, samples, speechMap(samples));
  expect(whisper.transcribe).toHaveBeenCalledTimes(2);
  // Each slice is one segment; the slice gives it its place in time.
  expect(whisper.transcribe.mock.calls[0][1]).toEqual({ timestamps: false });
  const second = result!.segments.find(({ text }) => text === 'slice 2')!;
  const cutMs = (whisper.sent[0].length / rate) * 1000;
  expect(second.startMs).toBe(Math.round(cutMs));
  expect(result!.segments.map(({ seq }) => seq)).toEqual([0, 1, 2, 3]);
  // An end past the slice is clamped to the slice.
  expect(result!.segments[1].endMs).toBe(Math.round(cutMs));
  expect(result!.backend).toBe('webgpu');
});

it('drops text Whisper places past the end of its slice', async () => {
  const samples = build(['words', 60_000]);
  const map = speechMap(samples);
  const whisper = fakeWhisper();
  whisper.transcribe.mockImplementationOnce(async (slice: Float32Array) => {
    whisper.sent.push(slice);
    const sliceMs = Math.round((slice.length / rate) * 1000);
    return {
      model: 'onnx-community/whisper-base.en',
      backend: 'webgpu',
      segments: [
        { seq: 0, startMs: 0, endMs: sliceMs, text: 'inside' },
        {
          seq: 1,
          startMs: sliceMs + 5,
          endMs: sliceMs + 1005,
          text: 'outside',
        },
      ],
    } satisfies TranscriptionResult;
  });
  const result = await transcribeSlices(whisper, samples, map);
  for (const { startMs, endMs } of result!.segments)
    expect(startMs).toBeLessThan(endMs);
  // The filter alone keeps it: the next slice's speech is within its slack.
  const texts = filterSegments(
    result!.segments,
    map,
    defaultSegmenterOptions.minSpeechMs,
  ).map((s) => s.text);
  expect(texts).toContain('inside');
  expect(texts).not.toContain('outside');
});

it('sends copies, so the recording itself stays intact', async () => {
  const samples = build(['words', 3_000]);
  const whisper = fakeWhisper();
  await transcribeSlices(whisper, samples, speechMap(samples));
  expect(whisper.sent[0]).not.toBe(samples);
  expect(whisper.sent[0]).toEqual(samples);
});

it('has no result when nothing holds speech', async () => {
  const samples = build(['silence', 30_000]);
  const whisper = fakeWhisper();
  expect(
    await transcribeSlices(whisper, samples, speechMap(samples)),
  ).toBeNull();
  expect(whisper.transcribe).not.toHaveBeenCalled();
});

it('fails the pass when a slice fails', async () => {
  const samples = build(['words', 22_000], ['silence', 800], ['words', 10_000]);
  const whisper = fakeWhisper();
  whisper.transcribe
    .mockImplementationOnce(whisper.transcribe.getMockImplementation()!)
    .mockRejectedValueOnce(new Error('inference-failed'));
  await expect(
    transcribeSlices(whisper, samples, speechMap(samples)),
  ).rejects.toThrow('inference-failed');
});
