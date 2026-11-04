import { describe, expect, it, vi } from 'vitest';
import { TaskModelClient } from './task-model-client';
import {
  loadWithFallback,
  pickTaskBackend,
  type FromTaskWorker,
  type ToTaskWorker,
} from './task-model-protocol';

class FakeWorker {
  sent: ToTaskWorker[] = [];
  onmessage: ((event: MessageEvent<FromTaskWorker>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  terminate = vi.fn();
  postMessage(message: ToTaskWorker) {
    this.sent.push(message);
  }
  reply(data: FromTaskWorker) {
    this.onmessage?.({ data } as MessageEvent<FromTaskWorker>);
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const client = new TaskModelClient(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as never;
  });
  return { client, workers };
}

it('creates the worker lazily and shares one load', async () => {
  const { client, workers } = setup();
  expect(workers).toHaveLength(0);
  const first = client.load();
  const second = client.load();
  expect(workers[0].sent).toEqual([{ type: 'load' }]);
  workers[0].reply({ type: 'loaded', backend: 'webgpu' });
  expect(await first).toBe('webgpu');
  expect(await second).toBe('webgpu');
});

it('retries loading after a failure', async () => {
  const { client, workers } = setup();
  const failed = client.load();
  workers[0].reply({ type: 'load-failed' });
  await expect(failed).rejects.toThrow('could not be loaded');
  const retried = client.load();
  workers[0].reply({ type: 'loaded', backend: 'wasm' });
  expect(await retried).toBe('wasm');
});

it('rejects instead of throwing when the worker cannot be created', async () => {
  const client = new TaskModelClient(() => {
    throw new Error('No Worker here');
  });
  await expect(client.load()).rejects.toThrow('stopped unexpectedly');
  await expect(client.generate([])).rejects.toThrow('stopped unexpectedly');
});

it('returns generated text and generate failures to the right caller', async () => {
  const { client, workers } = setup();
  const first = client.generate([{ role: 'user', content: 'a' }]);
  const second = client.generate([{ role: 'user', content: 'b' }]);
  workers[0].reply({ type: 'generate-failed', id: 2 });
  workers[0].reply({ type: 'generated', id: 1, text: 'answer' });
  expect(await first).toBe('answer');
  await expect(second).rejects.toThrow('could not run');
});

it('forwards progress until unsubscribed', () => {
  const { client, workers } = setup();
  const listener = vi.fn();
  const unsubscribe = client.onProgress(listener);
  void client.load();
  workers[0].reply({ type: 'progress', loaded: 1, total: 2 });
  unsubscribe();
  workers[0].reply({ type: 'progress', loaded: 2, total: 2 });
  expect(listener).toHaveBeenCalledOnce();
});

it('rejects everything and starts fresh after a crash', async () => {
  const { client, workers } = setup();
  const load = client.load();
  const pending = client.generate([]);
  workers[0].onerror?.({} as ErrorEvent);
  await expect(load).rejects.toThrow('stopped unexpectedly');
  await expect(pending).rejects.toThrow('stopped unexpectedly');
  expect(workers[0].terminate).toHaveBeenCalled();
  void client.load();
  expect(workers).toHaveLength(2);
});

it('uses a GPU only when the model can run well on it', () => {
  const gpu = (
    vendor: string,
    features: string[],
    isFallbackAdapter = false,
  ) => ({ vendor, features: new Set(features), isFallbackAdapter });
  expect(pickTaskBackend(gpu('amd', ['shader-f16']))).toBe('webgpu');
  expect(pickTaskBackend(gpu('nvidia', ['shader-f16']))).toBe('webgpu');
  expect(pickTaskBackend(gpu('amd', []))).toBe('wasm');
  expect(pickTaskBackend(gpu('intel', ['shader-f16']))).toBe('wasm');
  expect(pickTaskBackend(gpu('google', ['shader-f16'], true))).toBe('wasm');
  expect(pickTaskBackend(null)).toBe('wasm');
});

describe('loadWithFallback', () => {
  it('uses the GPU when it starts', async () => {
    const create = vi.fn(async (backend: string) => `model on ${backend}`);
    expect(await loadWithFallback('webgpu', create)).toEqual({
      model: 'model on webgpu',
      backend: 'webgpu',
    });
    expect(create).toHaveBeenCalledOnce();
  });

  it('falls back to WASM when the GPU session cannot start', async () => {
    const create = vi.fn(async (backend: string) => {
      if (backend === 'webgpu') throw new Error('GPU device lost');
      return 'model on wasm';
    });
    expect(await loadWithFallback('webgpu', create)).toEqual({
      model: 'model on wasm',
      backend: 'wasm',
    });
  });

  it('does not retry a failed download on WASM', async () => {
    const create = vi.fn(async () => {
      throw new Error('Failed to fetch');
    });
    await expect(loadWithFallback('webgpu', create)).rejects.toThrow(
      'Failed to fetch',
    );
    expect(create).toHaveBeenCalledOnce();
  });

  it('reports a WASM failure as is', async () => {
    const create = vi.fn(async () => {
      throw new Error('init failed');
    });
    await expect(loadWithFallback('wasm', create)).rejects.toThrow(
      'init failed',
    );
    expect(create).toHaveBeenCalledOnce();
  });
});
