import { expect, it, vi } from 'vitest';
import { fail, ok } from '../shared/contracts';
import { createMockApi } from '../shared/mock-api';
import { AudioUpload, readRecordingAudio } from './audio-upload';

const begin = {
  mimeType: 'audio/webm;codecs=opus',
  startedAt: 1_760_000_000_000,
  timeZone: 'America/Los_Angeles',
};
const chunk = (text: string) => new Blob([text]);

it('streams chunks in order and finalizes a stored recording', async () => {
  const api = createMockApi();
  const append = vi.spyOn(api, 'appendAudio');
  const upload = new AudioUpload(api, begin);
  upload.append(chunk('head'));
  upload.append(chunk('-middle'));
  upload.append(chunk('-tail'));
  const recording = await upload.finish({
    durationMs: 3200.4,
    title: 'Lecture',
  });

  expect(append.mock.calls.map(([input]) => input.seq)).toEqual([0, 1, 2]);
  expect(recording).toMatchObject({
    title: 'Lecture',
    durationMs: 3200,
    status: 'processing',
    revision: 0,
    audio: { mimeType: begin.mimeType, byteLength: 16 },
  });
  const blob = await readRecordingAudio(api, recording);
  expect(await blob.text()).toBe('head-middle-tail');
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
  upload.append(chunk('a'));
  await Promise.resolve();
  expect(append).not.toHaveBeenCalled();
  release();
  await upload.finish({ durationMs: 1000, title: 'Lecture' });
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
  await expect(
    upload.finish({ durationMs: 1000, title: 'Lecture' }),
  ).rejects.toMatchObject({
    error: { code: 'STORAGE_FAILED', message: 'Disk full' },
  });
  expect(onError).toHaveBeenCalledOnce();
  expect(finalize).not.toHaveBeenCalled();
});

it('reports a failed begin', async () => {
  const api = createMockApi();
  vi.spyOn(api, 'beginAudio').mockResolvedValue(
    fail('STORAGE_FAILED', 'Read-only disk'),
  );
  const onError = vi.fn();
  const upload = new AudioUpload(api, begin, onError);
  await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
  await expect(
    upload.finish({ durationMs: 1000, title: 'Lecture' }),
  ).rejects.toMatchObject({ error: { code: 'STORAGE_FAILED' } });
  await expect(upload.cancel()).resolves.toBeUndefined();
});

it('discards a recording with no audio instead of finalizing it', async () => {
  const api = createMockApi();
  const cancel = vi.spyOn(api, 'cancelAudio');
  const upload = new AudioUpload(api, begin);
  await expect(
    upload.finish({ durationMs: 200, title: 'Lecture' }),
  ).rejects.toMatchObject({ error: { code: 'INVALID_INPUT' } });
  expect(cancel).toHaveBeenCalledOnce();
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
