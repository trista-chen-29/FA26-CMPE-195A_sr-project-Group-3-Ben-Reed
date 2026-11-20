// Renderer-side handle on one model-specific Whisper worker. A client never
// changes models: switching disposes this worker before creating another one.
import type { TranscriptionResult } from '../shared/contracts';
import {
  defaultTranscriptionModelId,
  type TranscriptionModelId,
} from './model-catalog';
import {
  TranscriptionError,
  type FromWorker,
  type LoadInfo,
  type LoadProgress,
  type ModelInspection,
  type ToWorker,
} from './protocol';

type WorkerLike = Pick<
  Worker,
  'postMessage' | 'terminate' | 'onmessage' | 'onerror'
>;

type Request = {
  id: number;
  signal?: AbortSignal;
  samples: Float32Array;
  replaceable: boolean;
  timestamps: boolean;
  resolve: (result: TranscriptionResult) => void;
  reject: (error: TranscriptionError) => void;
};

export type TranscribeOptions = {
  // Live mode: a newer replaceable request rejects any replaceable request
  // still waiting (with 'superseded'), so only the latest audio is processed.
  replaceable?: boolean;
  // Remove queued audio when its recording is cancelled. An inference already
  // running keeps its slot until the worker replies, but its result is ignored.
  signal?: AbortSignal;
  // Off, the result is one segment for the whole clip. Whisper then skips its
  // timestamp tokens and seek loop, which made the full pass 24% faster.
  timestamps?: boolean;
};

const createWorker = (): WorkerLike =>
  new Worker(new URL('./whisper.worker.ts', import.meta.url), {
    type: 'module',
  });

export class WhisperClient {
  private worker: WorkerLike | undefined;
  private loading:
    | {
        promise: Promise<LoadInfo>;
        resolve: (info: LoadInfo) => void;
        reject: (error: TranscriptionError) => void;
      }
    | undefined;
  private loaded: LoadInfo | undefined;
  private inspection:
    | {
        id: number;
        promise: Promise<ModelInspection>;
        resolve: (inspection: ModelInspection) => void;
        reject: (error: TranscriptionError) => void;
      }
    | undefined;
  private disposing:
    | { promise: Promise<void>; resolve: () => void }
    | undefined;
  private waiting: Request[] = [];
  private running: Request | undefined;
  private nextId = 1;
  private progressListeners = new Set<(progress: LoadProgress) => void>();
  private disposed = false;
  private cancellations = new Map<
    AbortSignal,
    { requests: Set<Request>; cancel: () => void }
  >();

  constructor(
    readonly model: TranscriptionModelId = defaultTranscriptionModelId,
    private readonly spawn: () => WorkerLike = createWorker,
  ) {}

  get isIdle() {
    return (
      !this.loading &&
      !this.inspection &&
      !this.running &&
      this.waiting.length === 0 &&
      !this.disposing
    );
  }

  onProgress(listener: (progress: LoadProgress) => void): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  inspect(): Promise<ModelInspection> {
    if (this.disposed)
      return Promise.reject(new TranscriptionError('init-failed'));
    if (!this.inspection) {
      const id = this.nextId++;
      let resolve!: (inspection: ModelInspection) => void;
      let reject!: (error: TranscriptionError) => void;
      const promise = new Promise<ModelInspection>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      this.inspection = { id, promise, resolve, reject };
      this.send({ type: 'inspect', id, model: this.model });
    }
    return this.inspection.promise;
  }

  // Downloads (first run) and initializes the model. Concurrent calls share
  // one attempt; after a failure the next call retries.
  load(): Promise<LoadInfo> {
    if (this.disposed)
      return Promise.reject(new TranscriptionError('init-failed'));
    if (this.loaded) return Promise.resolve(this.loaded);
    if (!this.loading) {
      let resolve!: (info: LoadInfo) => void;
      let reject!: (error: TranscriptionError) => void;
      const promise = new Promise<LoadInfo>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      this.loading = { promise, resolve, reject };
      this.send({ type: 'load', model: this.model });
    }
    return this.loading.promise;
  }

  transcribe(
    samples: Float32Array,
    { replaceable = false, signal, timestamps = true }: TranscribeOptions = {},
  ): Promise<TranscriptionResult> {
    if (this.disposed)
      return Promise.reject(new TranscriptionError('init-failed'));
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new TranscriptionError('superseded'));
        return;
      }
      if (replaceable) {
        const stale = this.waiting.filter((request) => request.replaceable);
        this.waiting = this.waiting.filter((request) => !request.replaceable);
        for (const request of stale)
          request.reject(new TranscriptionError('superseded'));
      }
      const cleanup = () => {
        if (!signal) return;
        const group = this.cancellations.get(signal);
        group?.requests.delete(request);
        if (group && group.requests.size === 0) {
          signal.removeEventListener('abort', group.cancel);
          this.cancellations.delete(signal);
        }
      };
      const request: Request = {
        id: this.nextId++,
        signal,
        samples,
        replaceable,
        timestamps,
        resolve: (result) => {
          cleanup();
          resolve(result);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      };
      if (signal) {
        let group = this.cancellations.get(signal);
        if (!group) {
          const requests = new Set<Request>();
          const cancel = () => {
            // One scan per recording, rather than one per queued segment.
            this.waiting = this.waiting.filter(
              (pending) => pending.signal !== signal,
            );
            for (const pending of requests)
              pending.reject(new TranscriptionError('superseded'));
          };
          group = { requests, cancel };
          this.cancellations.set(signal, group);
          signal.addEventListener('abort', cancel, { once: true });
        }
        group.requests.add(request);
      }
      this.waiting.push(request);
      this.pump();
    });
  }

  async dispose(): Promise<void> {
    if (this.disposing) return this.disposing.promise;
    if (this.disposed) return;
    if (!this.isIdle) throw new TranscriptionError('model-busy');
    this.disposed = true;
    const worker = this.worker;
    if (!worker) return;
    let resolve!: () => void;
    const promise = new Promise<void>((res) => {
      resolve = res;
    });
    this.disposing = { promise, resolve };
    worker.postMessage({ type: 'dispose' } satisfies ToWorker);
    return promise;
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    const worker = this.spawn();
    worker.onmessage = (event: MessageEvent<FromWorker>) => {
      // A terminated worker may still have queued events. Never let an old
      // generation resolve requests owned by its replacement.
      if (this.worker === worker) this.receive(worker, event.data);
    };
    worker.onerror = () => {
      if (this.worker === worker) this.fail(worker, 'init-failed');
    };
    this.worker = worker;
    return worker;
  }

  private send(message: ToWorker, transfer: Transferable[] = []) {
    if (this.disposed) throw new TranscriptionError('init-failed');
    this.ensureWorker().postMessage(message, transfer);
  }

  private pump() {
    if (this.running) return;
    const next = this.waiting.shift();
    if (!next) return;
    this.running = next;
    // The worker serializes too; one in flight here keeps replacement simple.
    this.send(
      {
        type: 'transcribe',
        id: next.id,
        model: this.model,
        samples: next.samples,
        timestamps: next.timestamps,
      },
      [next.samples.buffer],
    );
  }

  private receive(worker: WorkerLike, message: FromWorker) {
    switch (message.type) {
      case 'progress':
        for (const listener of this.progressListeners) listener(message);
        return;
      case 'inspected': {
        const inspection = this.inspection;
        if (!inspection || inspection.id !== message.id) return;
        this.inspection = undefined;
        inspection.resolve({
          cached: message.cached,
          downloadBytes: message.downloadBytes,
        });
        return;
      }
      case 'inspect-failed': {
        const inspection = this.inspection;
        if (!inspection || inspection.id !== message.id) return;
        this.inspection = undefined;
        inspection.reject(new TranscriptionError(message.code));
        return;
      }
      case 'loaded': {
        const loading = this.loading;
        if (!loading) return;
        const { type: _type, ...info } = message;
        this.loaded = info;
        this.loading = undefined;
        loading.resolve(info);
        return;
      }
      case 'load-failed': {
        const loading = this.loading;
        this.loading = undefined;
        loading?.reject(new TranscriptionError(message.code));
        return;
      }
      case 'result':
      case 'failed': {
        const request = this.running;
        if (!request || request.id !== message.id) return;
        this.running = undefined;
        if (message.type === 'result') request.resolve(message.result);
        else request.reject(new TranscriptionError(message.code));
        this.pump();
        return;
      }
      case 'disposed':
        this.finishDispose(worker);
    }
  }

  private finishDispose(worker: WorkerLike) {
    if (this.worker !== worker) return;
    worker.terminate();
    this.worker = undefined;
    this.loaded = undefined;
    const disposing = this.disposing;
    this.disposing = undefined;
    disposing?.resolve();
  }

  private fail(worker: WorkerLike, code: 'init-failed') {
    if (this.worker !== worker) return;
    const error = new TranscriptionError(code);
    worker.terminate();
    this.worker = undefined;
    this.loaded = undefined;
    const loading = this.loading;
    this.loading = undefined;
    loading?.reject(error);
    const inspection = this.inspection;
    this.inspection = undefined;
    inspection?.reject(error);
    for (const request of [
      ...(this.running ? [this.running] : []),
      ...this.waiting,
    ])
      request.reject(error);
    this.running = undefined;
    this.waiting = [];
    const disposing = this.disposing;
    this.disposing = undefined;
    disposing?.resolve();
  }
}
