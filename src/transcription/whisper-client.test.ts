import { expect, it, vi } from 'vitest';
import type { TranscriptionResult } from '../shared/contracts';
import type { TranscriptionModelId } from './model-catalog';
import type { FromWorker, ToWorker } from './protocol';
import { WhisperClient } from './whisper-client';

const base = 'onnx-community/whisper-base.en' as const;
const tiny = 'onnx-community/whisper-tiny.en' as const;

class FakeWorker {
  static all: FakeWorker[] = [];
  sent: ToWorker[] = [];
  transfers: Transferable[][] = [];
  onmessage: ((event: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  terminate = vi.fn();
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(message: ToWorker, transfer: Transferable[] = []) {
    this.sent.push(message);
    this.transfers.push(transfer);
  }
  reply(message: FromWorker) {
    this.onmessage?.({ data: message } as MessageEvent<FromWorker>);
  }
  transcribeIds() {
    return this.sent.flatMap((m) => (m.type === 'transcribe' ? [m.id] : []));
  }
}

function setup(model: TranscriptionModelId = base) {
  FakeWorker.all = [];
  const client = new WhisperClient(model, () => new FakeWorker() as never);
  const worker = () => FakeWorker.all.at(-1)!;
  return { client, worker };
}

const result = (text: string): TranscriptionResult => ({
  model: 'onnx-community/whisper-base.en',
  backend: 'webgpu',
  segments: [{ seq: 0, startMs: 0, endMs: 1000, text }],
});

it('creates the worker lazily and shares one load', async () => {
  const { client, worker } = setup();
  expect(FakeWorker.all).toHaveLength(0);
  const first = client.load();
  const second = client.load();
  expect(worker().sent).toEqual([{ type: 'load', model: base }]);
  worker().reply({
    type: 'loaded',
    backend: 'webgpu',
    encoder: 'fp16',
    decoder: 'webgpu',
  });
  expect(await first).toEqual({
    backend: 'webgpu',
    encoder: 'fp16',
    decoder: 'webgpu',
  });
  expect(await second).toEqual({
    backend: 'webgpu',
    encoder: 'fp16',
    decoder: 'webgpu',
  });
});

it('retries loading after a failure', async () => {
  const { client, worker } = setup();
  const failed = client.load();
  worker().reply({ type: 'load-failed', code: 'download-failed' });
  await expect(failed).rejects.toMatchObject({ code: 'download-failed' });
  const retried = client.load();
  expect(worker().sent).toEqual([
    { type: 'load', model: base },
    { type: 'load', model: base },
  ]);
  worker().reply({
    type: 'loaded',
    backend: 'wasm',
    encoder: 'q8',
    decoder: 'wasm',
  });
  expect(await retried).toMatchObject({ backend: 'wasm' });
});

it('forwards download progress to listeners until they unsubscribe', () => {
  const { client, worker } = setup();
  const listener = vi.fn();
  const unsubscribe = client.onProgress(listener);
  void client.load();
  worker().reply({ type: 'progress', loaded: 5, total: 10 });
  unsubscribe();
  worker().reply({ type: 'progress', loaded: 10, total: 10 });
  expect(listener.mock.calls).toEqual([
    [{ type: 'progress', loaded: 5, total: 10 }],
  ]);
});

it('asks for timestamps unless told not to', () => {
  const { client, worker } = setup();
  void client.transcribe(new Float32Array(1));
  void client.transcribe(new Float32Array(1), { timestamps: false });
  worker().reply({ type: 'result', id: 1, result: result('one') });
  const sent = () =>
    worker().sent.flatMap((m) =>
      m.type === 'transcribe' ? [m.timestamps] : [],
    );
  expect(sent()[0]).toBe(true);
  return Promise.resolve().then(() => expect(sent()).toEqual([true, false]));
});

it('sends one request at a time, in order, transferring the audio', async () => {
  const { client, worker } = setup();
  const a = new Float32Array(4);
  const first = client.transcribe(a);
  const second = client.transcribe(new Float32Array(4));
  expect(worker().transcribeIds()).toEqual([1]);
  expect(worker().transfers[0]).toEqual([a.buffer]);
  worker().reply({ type: 'result', id: 1, result: result('one') });
  expect(await first).toEqual(result('one'));
  expect(worker().transcribeIds()).toEqual([1, 2]);
  worker().reply({ type: 'failed', id: 2, code: 'inference-failed' });
  await expect(second).rejects.toMatchObject({ code: 'inference-failed' });
});

it('lets a newer replaceable request supersede waiting ones', async () => {
  const { client, worker } = setup();
  const running = client.transcribe(new Float32Array(1), { replaceable: true });
  const stale = client.transcribe(new Float32Array(1), { replaceable: true });
  const kept = client.transcribe(new Float32Array(1));
  const latest = client.transcribe(new Float32Array(1), { replaceable: true });
  await expect(stale).rejects.toMatchObject({ code: 'superseded' });

  worker().reply({ type: 'result', id: 1, result: result('running') });
  expect(await running).toEqual(result('running'));
  worker().reply({ type: 'result', id: 3, result: result('kept') });
  expect(await kept).toEqual(result('kept'));
  worker().reply({ type: 'result', id: 4, result: result('latest') });
  expect(await latest).toEqual(result('latest'));
  expect(worker().transcribeIds()).toEqual([1, 3, 4]);
});

it('ignores responses for requests that are not running', async () => {
  const { client, worker } = setup();
  const pending = client.transcribe(new Float32Array(1));
  worker().reply({ type: 'result', id: 99, result: result('stale') });
  worker().reply({ type: 'result', id: 1, result: result('fresh') });
  expect(await pending).toEqual(result('fresh'));
});

it('inspects the exact selected model without loading it', async () => {
  const { client, worker } = setup(tiny);
  const inspection = client.inspect();
  expect(worker().sent).toEqual([{ type: 'inspect', id: 1, model: tiny }]);
  worker().reply({
    type: 'inspected',
    id: 1,
    cached: false,
    downloadBytes: 41_000_000,
  });
  await expect(inspection).resolves.toEqual({
    cached: false,
    downloadBytes: 41_000_000,
  });
});

it('waits for pipeline cleanup before terminating the worker', async () => {
  const { client, worker } = setup();
  const loaded = client.load();
  worker().reply({
    type: 'loaded',
    backend: 'wasm',
    encoder: 'q8',
    decoder: 'wasm',
  });
  await loaded;
  const active = worker();
  const disposed = client.dispose();
  expect(active.sent.at(-1)).toEqual({ type: 'dispose' });
  expect(active.terminate).not.toHaveBeenCalled();
  active.reply({ type: 'disposed' });
  await disposed;
  expect(active.terminate).toHaveBeenCalledOnce();
  await expect(client.load()).rejects.toMatchObject({ code: 'init-failed' });
});

it('refuses disposal while transcription is running', async () => {
  const { client } = setup();
  void client.transcribe(new Float32Array(1));
  await expect(client.dispose()).rejects.toMatchObject({ code: 'model-busy' });
});

it('rejects everything and starts a fresh worker after a crash', async () => {
  const { client, worker } = setup();
  const load = client.load();
  const running = client.transcribe(new Float32Array(1));
  const waiting = client.transcribe(new Float32Array(1));
  const crashed = worker();
  crashed.onerror?.({} as ErrorEvent);
  await expect(load).rejects.toMatchObject({ code: 'init-failed' });
  await expect(running).rejects.toMatchObject({ code: 'init-failed' });
  await expect(waiting).rejects.toMatchObject({ code: 'init-failed' });
  expect(crashed.terminate).toHaveBeenCalled();

  const retried = client.transcribe(new Float32Array(1));
  expect(worker()).not.toBe(crashed);
  crashed.reply({ type: 'result', id: 3, result: result('stale') });
  worker().reply({ type: 'result', id: 3, result: result('again') });
  expect(await retried).toEqual(result('again'));
});

it('cancels a recording backlog without overlapping the running inference', async () => {
  const { client, worker } = setup();
  const recording = new AbortController();
  const running = client.transcribe(new Float32Array(1), {
    signal: recording.signal,
  });
  const waiting = client.transcribe(new Float32Array(1), {
    signal: recording.signal,
  });
  const cancelled = Promise.allSettled([running, waiting]);
  recording.abort();
  // Model switching must still wait for the cancelled inference's worker slot.
  expect(client.isIdle).toBe(false);
  for (const outcome of await cancelled) {
    expect(outcome.status).toBe('rejected');
    if (outcome.status === 'rejected')
      expect(outcome.reason.code).toBe('superseded');
  }
  const next = client.transcribe(new Float32Array(1));
  expect(worker().transcribeIds()).toEqual([1]);
  worker().reply({ type: 'result', id: 1, result: result('cancelled') });
  // Cancelled queued audio (id 2) is never sent to the worker.
  expect(worker().transcribeIds()).toEqual([1, 3]);
  worker().reply({ type: 'result', id: 1, result: result('duplicate') });
  worker().reply({ type: 'result', id: 3, result: result('next recording') });
  expect(await next).toEqual(result('next recording'));
  expect(client.isIdle).toBe(true);
});

it('rejects already-aborted work and detaches cancellation listeners on completion', async () => {
  const { client, worker } = setup();
  const aborted = new AbortController();
  aborted.abort();
  await expect(
    client.transcribe(new Float32Array(1), { signal: aborted.signal }),
  ).rejects.toMatchObject({ code: 'superseded' });
  expect(FakeWorker.all).toHaveLength(0);

  const controller = new AbortController();
  const remove = vi.spyOn(controller.signal, 'removeEventListener');
  const pending = client.transcribe(new Float32Array(1), {
    signal: controller.signal,
  });
  worker().reply({ type: 'result', id: 1, result: result('done') });
  await pending;
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
});

it('cancels a large recording backlog through one shared abort listener', async () => {
  const { client, worker } = setup();
  const controller = new AbortController();
  const add = vi.spyOn(controller.signal, 'addEventListener');
  const remove = vi.spyOn(controller.signal, 'removeEventListener');
  const backlog = Array.from({ length: 3000 }, () =>
    client
      .transcribe(new Float32Array(1), { signal: controller.signal })
      .catch((error: unknown) => error),
  );
  const next = client.transcribe(new Float32Array(1));
  expect(add).toHaveBeenCalledTimes(1);
  controller.abort();
  for (const error of await Promise.all(backlog))
    expect(error).toMatchObject({ code: 'superseded' });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(client.isIdle).toBe(false);
  worker().reply({ type: 'result', id: 1, result: result('cancelled') });
  expect(worker().transcribeIds()).toEqual([1, 3001]);
  worker().reply({ type: 'result', id: 3001, result: result('next') });
  expect(await next).toEqual(result('next'));
});

it('ignores progress, load failure, and crashes from a previous worker generation', async () => {
  const { client, worker } = setup();
  const first = client.transcribe(new Float32Array(1));
  const stale = worker();
  stale.onerror?.({} as ErrorEvent);
  await expect(first).rejects.toMatchObject({ code: 'init-failed' });
  const pending = client.load();
  const progress = vi.fn();
  client.onProgress(progress);
  stale.reply({ type: 'progress', loaded: 5, total: 10 });
  stale.reply({ type: 'load-failed', code: 'download-failed' });
  stale.onerror?.({} as ErrorEvent);
  expect(progress).not.toHaveBeenCalled();
  expect(worker().terminate).not.toHaveBeenCalled();
  worker().reply({
    type: 'loaded',
    backend: 'wasm',
    encoder: 'q8',
    decoder: 'wasm',
  });
  expect(await pending).toMatchObject({ backend: 'wasm' });
});
