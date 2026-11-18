import { describe, expect, it, vi } from 'vitest';
import { TaskModelClient } from './task-model-client';
import {
  loadWithFallback,
  pickTaskDevice,
  runWithFallback,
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

it('closes the worker only when the last hold lets go', async () => {
  const { client, workers } = setup();
  const first = client.hold();
  const second = client.hold();
  const prepared = client.prepare();
  first();
  first();
  expect(workers[0].terminate).not.toHaveBeenCalled();
  second();
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  await expect(prepared).rejects.toThrow('closed');
});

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

it('prepares without loading, and shares one attempt', async () => {
  const { client, workers } = setup();
  const first = client.prepare();
  const second = client.prepare();
  expect(workers[0].sent).toEqual([{ type: 'prepare' }]);
  workers[0].reply({ type: 'prepared', live: false });
  expect(await first).toBe(false);
  expect(await second).toBe(false);
});

it('retries preparing after a failure', async () => {
  const { client, workers } = setup();
  const failed = client.prepare();
  workers[0].reply({ type: 'prepare-failed' });
  await expect(failed).rejects.toThrow('could not be loaded');
  const retried = client.prepare();
  workers[0].reply({ type: 'prepared', live: true });
  expect(await retried).toBe(true);
});

it('frees the worker on release and starts a new one when needed', async () => {
  const { client, workers } = setup();
  const pending = client.generate([]);
  client.release();
  await expect(pending).rejects.toThrow('closed');
  expect(workers[0].terminate).toHaveBeenCalled();
  void client.load();
  expect(workers).toHaveLength(2);
  expect(workers[1].sent).toEqual([{ type: 'load' }]);
});

it('does nothing when released with no worker', () => {
  const { client, workers } = setup();
  client.release();
  expect(workers).toHaveLength(0);
});

it('reports WASM to later loads after the worker falls back mid-run', async () => {
  const { client, workers } = setup();
  const first = client.load();
  workers[0].reply({ type: 'loaded', backend: 'webgpu' });
  expect(await first).toBe('webgpu');
  workers[0].reply({ type: 'loaded', backend: 'wasm' });
  expect(await client.load()).toBe('wasm');
  expect(workers[0].sent).toEqual([{ type: 'load' }]);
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

it('picks where the model runs from the GPU', () => {
  const gpu = (
    vendor: string,
    features: string[],
    isFallbackAdapter = false,
  ) => ({ vendor, features: new Set(features), isFallbackAdapter });
  const cpu = { backend: 'wasm', live: false, cpuSigmoid: false };
  expect(pickTaskDevice(gpu('amd', ['shader-f16']))).toEqual({
    backend: 'webgpu',
    live: true,
    cpuSigmoid: false,
  });
  expect(pickTaskDevice(gpu('Intel', ['shader-f16']))).toEqual({
    backend: 'webgpu',
    live: false,
    cpuSigmoid: true,
  });
  expect(pickTaskDevice(gpu('amd', []))).toEqual(cpu);
  expect(pickTaskDevice(gpu('intel', []))).toEqual(cpu);
  expect(pickTaskDevice(gpu('google', ['shader-f16'], true))).toEqual(cpu);
  expect(pickTaskDevice(null)).toEqual(cpu);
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

describe('runWithFallback', () => {
  const run = vi.fn(async (model: string) => {
    if (model === 'gpu') throw new Error('GPU device lost');
    return `ran on ${model}`;
  });

  it('retries a failed GPU run once on WASM', async () => {
    const toWasm = vi.fn(async () => ({ model: 'wasm' }));
    expect(
      await runWithFallback({ model: 'gpu', backend: 'webgpu' }, run, toWasm),
    ).toBe('ran on wasm');
    expect(toWasm).toHaveBeenCalledOnce();
  });

  it('does not switch when the GPU run succeeds', async () => {
    const toWasm = vi.fn(async () => ({ model: 'wasm' }));
    expect(
      await runWithFallback({ model: 'ok', backend: 'webgpu' }, run, toWasm),
    ).toBe('ran on ok');
    expect(toWasm).not.toHaveBeenCalled();
  });

  it('reports a failed WASM run as is', async () => {
    const toWasm = vi.fn(async () => ({ model: 'wasm' }));
    const fails = vi.fn(async () => {
      throw new Error('out of memory');
    });
    await expect(
      runWithFallback({ model: 'wasm', backend: 'wasm' }, fails, toWasm),
    ).rejects.toThrow('out of memory');
    expect(toWasm).not.toHaveBeenCalled();
  });
});
