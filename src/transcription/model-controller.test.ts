import { expect, it, vi } from 'vitest';
import type { TranscriptionResult } from '../shared/contracts';
import type { TranscriptionModelId } from './model-catalog';
import {
  WhisperModelController,
  type WhisperModelClient,
} from './model-controller';
import { TranscriptionError, type LoadProgress } from './protocol';

const base = 'onnx-community/whisper-base.en' as const;
const tiny = 'onnx-community/whisper-tiny.en' as const;

class FakeClient implements WhisperModelClient {
  isIdle = true;
  listeners = new Set<(progress: LoadProgress) => void>();
  inspect = vi.fn(async () => ({ cached: true, downloadBytes: 0 }));
  load = vi.fn(async () => ({
    backend: 'wasm' as const,
    encoder: 'q8' as const,
    decoder: 'wasm' as const,
  }));
  dispose = vi.fn(async () => {});
  transcribe = vi.fn(
    async (): Promise<TranscriptionResult> => ({
      model: this.model,
      backend: 'wasm',
      segments: [],
    }),
  );

  constructor(
    readonly model: TranscriptionModelId,
    private readonly events: string[],
  ) {
    this.load.mockImplementation(async () => {
      this.events.push(`load:${this.model}`);
      return { backend: 'wasm', encoder: 'q8', decoder: 'wasm' };
    });
    this.dispose.mockImplementation(async () => {
      this.events.push(`dispose:${this.model}`);
    });
  }

  onProgress(listener: (progress: LoadProgress) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

function setup() {
  const events: string[] = [];
  const clients: FakeClient[] = [];
  const loadFailures = new Map<TranscriptionModelId, Error>();
  const controller = new WhisperModelController((model) => {
    const client = new FakeClient(model, events);
    const failure = loadFailures.get(model);
    if (failure) client.load.mockRejectedValue(failure);
    clients.push(client);
    return client;
  });
  return { clients, controller, events, loadFailures };
}

it('uses a short-lived client to inspect cache state', async () => {
  const { clients, controller } = setup();
  await expect(controller.inspect(tiny)).resolves.toEqual({
    cached: true,
    downloadBytes: 0,
  });
  expect(clients[0].model).toBe(tiny);
  expect(clients[0].inspect).toHaveBeenCalledOnce();
  expect(clients[0].dispose).toHaveBeenCalledOnce();
  expect(controller.activeModel).toBeUndefined();
});

it('disposes the previous model before loading its replacement', async () => {
  const { controller, events } = setup();
  await controller.activate(base, { load: true });
  events.length = 0;
  await controller.activate(tiny, { load: true });
  expect(events).toEqual([`dispose:${base}`, `load:${tiny}`]);
  expect(controller.activeModel).toBe(tiny);
});

it('blocks switching while the active model has work in flight', async () => {
  const { clients, controller } = setup();
  await controller.activate(base);
  clients[0].isIdle = false;
  await expect(controller.activate(tiny)).rejects.toMatchObject({
    code: 'model-busy',
  });
  expect(controller.activeModel).toBe(base);
});

it('restores the previous selection when the replacement cannot load', async () => {
  const { clients, controller, loadFailures } = setup();
  await controller.activate(base);
  const failed = new TranscriptionError('download-failed');
  loadFailures.set(tiny, failed);
  await expect(controller.activate(tiny, { load: true })).rejects.toBe(failed);
  expect(clients[1].dispose).toHaveBeenCalledOnce();
  expect(controller.activeModel).toBe(base);
  expect(clients.at(-1)?.model).toBe(base);
});

it('forwards loading progress only for the duration of activation', async () => {
  const events: string[] = [];
  const clients: FakeClient[] = [];
  let finishLoad!: () => void;
  const controller = new WhisperModelController((model) => {
    const client = new FakeClient(model, events);
    client.load.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishLoad = () =>
            resolve({ backend: 'wasm', encoder: 'q8', decoder: 'wasm' });
        }),
    );
    clients.push(client);
    return client;
  });
  const progress = vi.fn();
  const activation = controller.activate(tiny, {
    load: true,
    onProgress: progress,
  });
  await vi.waitFor(() => expect(clients).toHaveLength(1));
  const client = clients[0];
  for (const listener of client.listeners) listener({ loaded: 5, total: 10 });
  finishLoad();
  await activation;
  expect(progress).toHaveBeenCalledWith({ loaded: 5, total: 10 });
  expect(client.listeners.size).toBe(0);
});

it('frees an idle model and starts a fresh client for the same model', async () => {
  const { clients, controller } = setup();
  await controller.activate(base, { load: true });
  await controller.release();
  expect(clients[0].dispose).toHaveBeenCalledOnce();
  expect(controller.activeModel).toBeUndefined();
  const next = await controller.activate(base, { load: true });
  expect(next).toBe(clients[1]);
  expect(clients[1].load).toHaveBeenCalledOnce();
});

it('keeps a model that is still working when asked to free it', async () => {
  const { clients, controller } = setup();
  await controller.activate(base);
  clients[0].isIdle = false;
  await controller.release();
  expect(clients[0].dispose).not.toHaveBeenCalled();
  expect(controller.activeModel).toBe(base);
});
