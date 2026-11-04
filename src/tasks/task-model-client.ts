// Renderer-side handle on the task model worker, created on first use and kept
// so the model stays loaded between recordings.
import type { ChatMessage, Generate } from './extract';
import type {
  FromTaskWorker,
  TaskBackend,
  TaskModelProgress,
  ToTaskWorker,
} from './task-model-protocol';

type WorkerLike = Pick<
  Worker,
  'postMessage' | 'terminate' | 'onmessage' | 'onerror'
>;

const createWorker = (): WorkerLike =>
  new Worker(new URL('./task-model.worker.ts', import.meta.url), {
    type: 'module',
  });

export class TaskModelClient {
  private worker: WorkerLike | undefined;
  private loading:
    | {
        promise: Promise<TaskBackend>;
        resolve: (backend: TaskBackend) => void;
        reject: (error: Error) => void;
      }
    | undefined;
  private pending = new Map<
    number,
    { resolve: (text: string) => void; reject: (error: Error) => void }
  >();
  private nextId = 1;
  private listeners = new Set<(progress: TaskModelProgress) => void>();

  constructor(private readonly spawn: () => WorkerLike = createWorker) {}

  onProgress(listener: (progress: TaskModelProgress) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // Downloads (first run) and starts the model. Concurrent calls share one
  // attempt; after a failure the next call retries.
  load(): Promise<TaskBackend> {
    if (this.loading) return this.loading.promise;
    let resolve!: (backend: TaskBackend) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<TaskBackend>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    this.loading = { promise, resolve, reject };
    try {
      this.send({ type: 'load' });
    } catch {
      // Task suggestions must never get in the way of recording.
      this.crash();
    }
    return promise;
  }

  generate: Generate = (messages: ChatMessage[]) =>
    new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      try {
        this.send({ type: 'generate', id, messages });
      } catch {
        this.crash();
      }
    });

  private send(message: ToTaskWorker) {
    if (!this.worker) {
      const worker = this.spawn();
      worker.onmessage = (event: MessageEvent<FromTaskWorker>) =>
        this.receive(event.data);
      // A crashed worker (e.g. out of memory) cannot be trusted again.
      worker.onerror = () => this.crash();
      this.worker = worker;
    }
    this.worker.postMessage(message);
  }

  private receive(message: FromTaskWorker) {
    switch (message.type) {
      case 'progress':
        for (const listener of this.listeners) listener(message);
        return;
      case 'loaded':
        this.loading?.resolve(message.backend);
        return;
      case 'load-failed':
        this.loading?.reject(new Error('The task model could not be loaded.'));
        this.loading = undefined;
        return;
      case 'generated':
      case 'generate-failed': {
        const request = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.type === 'generated') request?.resolve(message.text);
        else request?.reject(new Error('The task model could not run.'));
      }
    }
  }

  private crash() {
    const error = new Error('The task model stopped unexpectedly.');
    this.worker?.terminate();
    this.worker = undefined;
    this.loading?.reject(error);
    this.loading = undefined;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }
}

let shared: TaskModelClient | undefined;
export const getTaskModelClient = () => (shared ??= new TaskModelClient());
