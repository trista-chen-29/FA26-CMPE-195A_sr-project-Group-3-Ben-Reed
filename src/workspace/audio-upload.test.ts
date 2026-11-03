import { expect, it, vi } from 'vitest';
import { fail, ok } from '../shared/contracts';
import { createMockApi } from '../shared/mock-api';
import {
  AudioUpload,
  minimumRecording,
  readRecordingAudio,
  RecordingRejectedError,
} from './audio-upload';

const begin = {
  mimeType: 'audio/webm;codecs=opus',
  startedAt: 1_760_000_000_000,
  timeZone: 'America/Los_Angeles',
};
// 1000 bytes or more, so finish() keeps a recording of one chunk.
const chunk = (text: string) => new Blob([text.repeat(250)]);
const lecture = { durationMs: 1000, speechMs: 1000, title: 'Lecture' };

it('streams chunks in order and finalizes a stored recording', async () => {
  const api = createMockApi();
  const append = vi.spyOn(api, 'appendAudio');
  const upload = new AudioUpload(api, begin);
  upload.append(chunk('head'));
  upload.append(chunk('-middle'));
  upload.append(chunk('-tail'));
  const recording = await upload.finish({ ...lecture, durationMs: 3200.4 });

  expect(append.mock.calls.map(([input]) => input.seq)).toEqual([0, 1, 2]);
  expect(recording).toMatchObject({
    title: 'Lecture',
    durationMs: 3200,
    status: 'processing',
    revision: 0,
    audio: { mimeType: begin.mimeType, byteLength: 4000 },
  });
  const blob = await readRecordingAudio(api, recording);
  expect(await blob.text()).toBe(
    ['head', '-middle', '-tail'].map((text) => text.repeat(250)).join(''),
  );
  expect(blob.type).toBe(begin.mimeType);
});

it('waits for a slow begin before appending', async () => {
  const api = createMockApi();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const realBegin = api.beginAudio.bind(api);
  vi.spyOn(api, 'beginAudio').mockImplementation(async (input) => {
    await gate;
    return realBegin(input);
  });
  const append = vi.spyOn(api, 'appendAudio');
  const upload = new AudioUpload(api, begin);
  upload.append(chunk('head'));
  await Promise.resolve();
  expect(append).not.toHaveBeenCalled();
  release();
  await upload.finish(lecture);
  expect(append).toHaveBeenCalledOnce();
});

it('reports a rejected chunk once and refuses to finalize', async () => {
  const api = createMockApi();
  vi.spyOn(api, 'appendAudio')
    .mockResolvedValueOnce(ok(undefined))
    .mockResolvedValueOnce(fail('STORAGE_FAILED', 'Disk full'));
  const finalize = vi.spyOn(api, 'finalizeAudio');
  const onError = vi.fn();
  const upload = new AudioUpload(api, begin, onError);
  upload.append(chunk('a'));
  upload.append(chunk('b'));
  // Mid-recording, so the caller can stop capturing.
  await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
  upload.append(chunk('c'));
  await expect(upload.finish(lecture)).rejects.toMatchObject({
    retryable: false,
    error: { code: 'STORAGE_FAILED', message: 'Disk full' },
  });
  expect(onError).toHaveBeenCalledOnce();
  expect(finalize).not.toHaveBeenCalled();
});

it('can finalize again after only the final save failed', async () => {
  const api = createMockApi();
  const finalize = vi
    .spyOn(api, 'finalizeAudio')
    .mockResolvedValueOnce(fail('STORAGE_FAILED', 'Database locked'));
  const upload = new AudioUpload(api, begin);
  upload.append(chunk('head'));
  await expect(upload.finish(lecture)).rejects.toMatchObject({
    retryable: true,
    error: { code: 'STORAGE_FAILED' },
  });
  await expect(upload.finish(lecture)).resolves.toMatchObject({
    audio: { byteLength: 1000 },
  });
  expect(finalize).toHaveBeenCalledTimes(2);
});

it('reports a failed begin', async () => {
  const api = createMockApi();
  vi.spyOn(api, 'beginAudio').mockResolvedValue(
    fail('STORAGE_FAILED', 'Read-only disk'),
  );
  const onError = vi.fn();
  const upload = new AudioUpload(api, begin, onError);
  await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
  await expect(upload.finish(lecture)).rejects.toMatchObject({
    error: { code: 'STORAGE_FAILED' },
  });
  await expect(upload.cancel()).resolves.toBeUndefined();
});

it.each<[string, Blob[], typeof lecture, RegExp]>([
  ['no audio', [], lecture, /too short/],
  [
    'under 800 ms',
    [chunk('head')],
    { ...lecture, durationMs: 799 },
    /too short/,
  ],
  ['under 1000 bytes', [new Blob(['a'.repeat(999)])], lecture, /too short/],
  ['no speech', [chunk('head')], { ...lecture, speechMs: 299 }, /No speech/],
])(
  'discards a recording with %s instead of saving it',
  async (_, chunks, details, message) => {
    const api = createMockApi();
    const cancel = vi.spyOn(api, 'cancelAudio');
    const finalize = vi.spyOn(api, 'finalizeAudio');
    const upload = new AudioUpload(api, begin);
    for (const part of chunks) upload.append(part);
    const error = await upload.finish(details).catch((caught) => caught);
    expect(error).toBeInstanceOf(RecordingRejectedError);
    expect(error.message).toMatch(message);
    expect(cancel).toHaveBeenCalledOnce();
    expect(finalize).not.toHaveBeenCalled();
    expect(await api.listRecordings()).toEqual(ok([]));
  },
);

it('keeps a recording exactly at the minimums', async () => {
  const api = createMockApi();
  const upload = new AudioUpload(api, begin);
  upload.append(new Blob(['a'.repeat(minimumRecording.bytes)]));
  await expect(
    upload.finish({
      durationMs: minimumRecording.durationMs,
      speechMs: minimumRecording.speechMs,
      title: 'Lecture',
    }),
  ).resolves.toMatchObject({ status: 'processing' });
});

it('cancels the partial file and ignores later chunks', async () => {
  const api = createMockApi();
  const cancel = vi.spyOn(api, 'cancelAudio');
  const append = vi.spyOn(api, 'appendAudio');
  const upload = new AudioUpload(api, begin);
  upload.append(chunk('a'));
  await upload.cancel();
  upload.append(chunk('b'));
  await upload.cancel();
  expect(append).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(await api.listRecordings()).toEqual(ok([]));
});
