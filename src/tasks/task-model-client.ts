// Renderer-side handle on the task model worker. The model holds gigabytes while
// it is loaded, so the worker lives only as long as the workspace needs it.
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

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export class TaskModelClient {
  private worker: WorkerLike | undefined;
  private preparing: Deferred<boolean> | undefined;
  private loading: Deferred<TaskBackend> | undefined;
  private pending = new Map<
    number,
    { resolve: (text: string) => void; reject: (error: Error) => void }
  >();
  private nextId = 1;
  private holds = 0;
  private listeners = new Set<(progress: TaskModelProgress) => void>();

  constructor(private readonly spawn: () => WorkerLike = createWorker) {}

  onProgress(listener: (progress: TaskModelProgress) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // Downloads the model files (first run) without starting the model, and says
  // whether this device may run it during a recording. After a failure the next
  // call retries.
  prepare(): Promise<boolean> {
    if (this.preparing) return this.preparing.promise;
    this.preparing = deferred();
    const { promise } = this.preparing;
    try {
      this.send({ type: 'prepare' });
    } catch {
      // Task suggestions must never get in the way of recording.
      this.crash();
    }
    return promise;
  }

  // Starts the model. Concurrent calls share one attempt; after a failure the
  // next call retries.
  load(): Promise<TaskBackend> {
    if (this.loading) return this.loading.promise;
    this.loading = deferred();
    const { promise } = this.loading;
    try {
      this.send({ type: 'load' });
    } catch {
      this.crash();
    }
    return promise;
  }

  // Each use of the model holds it, and the worker closes when the last one lets
  // go. Counted here rather than per workspace, since this client is shared: a
  // closed workspace finishing its pass must not close a model a new one uses.
  hold(): () => void {
    this.holds++;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      if (--this.holds === 0) this.release();
    };
  }

  // Frees everything the model holds. The next call starts a new worker.
  release() {
    this.stop(new Error('The task model was closed.'));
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
      case 'prepared':
        this.preparing?.resolve(message.live);
        return;
      case 'prepare-failed':
        this.preparing?.reject(
          new Error('The task model could not be loaded.'),
        );
        this.preparing = undefined;
        return;
      case 'loaded':
        this.loading?.resolve(message.backend);
        // Also sent when the worker moves to WASM after loading. Later calls
        // must see that backend, not the one first resolved.
        if (this.loading)
          this.loading = {
            ...this.loading,
            promise: Promise.resolve(message.backend),
          };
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
    this.stop(new Error('The task model stopped unexpectedly.'));
  }

  private stop(error: Error) {
    this.worker?.terminate();
    this.worker = undefined;
    this.preparing?.reject(error);
    this.preparing = undefined;
    this.loading?.reject(error);
    this.loading = undefined;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }
}

let shared: TaskModelClient | undefined;
export const getTaskModelClient = () => (shared ??= new TaskModelClient());
