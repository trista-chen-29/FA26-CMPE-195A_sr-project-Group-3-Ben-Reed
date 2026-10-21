// Renderer-side handle on the Whisper worker. The worker is created on first
// use and kept, so the model stays loaded between recordings.
import type { TranscriptionResult } from '../shared/contracts';
import {
  TranscriptionError,
  type FromWorker,
  type LoadInfo,
  type LoadProgress,
  type ToWorker,
} from './protocol';

type WorkerLike = Pick<
  Worker,
  'postMessage' | 'terminate' | 'onmessage' | 'onerror'
>;

type Request = {
  id: number;
  samples: Float32Array;
  replaceable: boolean;
  resolve: (result: TranscriptionResult) => void;
  reject: (error: TranscriptionError) => void;
};

export type TranscribeOptions = {
  // Live mode: a newer replaceable request rejects any replaceable request
  // still waiting (with 'superseded'), so only the latest audio is processed.
  replaceable?: boolean;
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
  private waiting: Request[] = [];
  private running: Request | undefined;
  private nextId = 1;
  private progressListeners = new Set<(progress: LoadProgress) => void>();

  constructor(private readonly spawn: () => WorkerLike = createWorker) {}

  onProgress(listener: (progress: LoadProgress) => void): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  // Downloads (first run) and initializes the model. Concurrent calls share
  // one attempt; after a failure the next call retries.
  load(): Promise<LoadInfo> {
    if (!this.loading) {
      let resolve!: (info: LoadInfo) => void;
      let reject!: (error: TranscriptionError) => void;
      const promise = new Promise<LoadInfo>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      this.loading = { promise, resolve, reject };
      this.send({ type: 'load' });
    }
    return this.loading.promise;
  }

  transcribe(
    samples: Float32Array,
    { replaceable = false }: TranscribeOptions = {},
  ): Promise<TranscriptionResult> {
    return new Promise((resolve, reject) => {
      if (replaceable) {
        const stale = this.waiting.filter((request) => request.replaceable);
        this.waiting = this.waiting.filter((request) => !request.replaceable);
        for (const request of stale)
          request.reject(new TranscriptionError('superseded'));
      }
      this.waiting.push({
        id: this.nextId++,
        samples,
        replaceable,
        resolve,
        reject,
      });
      this.pump();
    });
  }

  dispose() {
    this.fail('init-failed');
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    const worker = this.spawn();
    worker.onmessage = (event: MessageEvent<FromWorker>) =>
      this.receive(event.data);
    // A crashed worker (e.g. out of memory) cannot be trusted again.
    worker.onerror = () => this.fail('init-failed');
    this.worker = worker;
    return worker;
  }

  private send(message: ToWorker, transfer: Transferable[] = []) {
    this.ensureWorker().postMessage(message, transfer);
  }

  private pump() {
    if (this.running) return;
    const next = this.waiting.shift();
    if (!next) return;
    this.running = next;
    // The worker serializes too; one in flight here keeps replacement simple.
    this.send({ type: 'transcribe', id: next.id, samples: next.samples }, [
      next.samples.buffer,
    ]);
  }

  private receive(message: FromWorker) {
    switch (message.type) {
      case 'progress':
        for (const listener of this.progressListeners) listener(message);
        return;
      case 'loaded': {
        const { type: _type, ...info } = message;
        this.loading?.resolve(info);
        return;
      }
      case 'load-failed':
        this.loading?.reject(new TranscriptionError(message.code));
        this.loading = undefined;
        return;
      case 'result':
      case 'failed': {
        const request = this.running;
        if (!request || request.id !== message.id) return;
        this.running = undefined;
        if (message.type === 'result') request.resolve(message.result);
        else request.reject(new TranscriptionError(message.code));
        this.pump();
      }
    }
  }

  private fail(code: 'init-failed') {
    const error = new TranscriptionError(code);
    this.worker?.terminate();
    this.worker = undefined;
    this.loading?.reject(error);
    this.loading = undefined;
    for (const request of [
      ...(this.running ? [this.running] : []),
      ...this.waiting,
    ])
      request.reject(error);
    this.running = undefined;
    this.waiting = [];
  }
}

let shared: WhisperClient | undefined;
export const getWhisperClient = () => (shared ??= new WhisperClient());
