import type { TranscriptionModelId } from './model-catalog';
import {
  TranscriptionError,
  type LoadInfo,
  type LoadProgress,
  type ModelInspection,
} from './protocol';
import { WhisperClient } from './whisper-client';

export type WhisperModelClient = Pick<
  WhisperClient,
  | 'dispose'
  | 'inspect'
  | 'isIdle'
  | 'load'
  | 'model'
  | 'onProgress'
  | 'transcribe'
>;

export type ActivateModelOptions = {
  load?: boolean;
  onProgress?: (progress: LoadProgress) => void;
};

export class WhisperModelController {
  private active: WhisperModelClient | undefined;
  private transition: Promise<void> = Promise.resolve();

  constructor(
    private readonly createClient: (
      model: TranscriptionModelId,
    ) => WhisperModelClient = (model) => new WhisperClient(model),
  ) {}

  get activeModel() {
    return this.active?.model;
  }

  async inspect(model: TranscriptionModelId): Promise<ModelInspection> {
    const probe = this.createClient(model);
    try {
      return await probe.inspect();
    } finally {
      await probe.dispose();
    }
  }

  activate(
    model: TranscriptionModelId,
    options: ActivateModelOptions = {},
  ): Promise<WhisperModelClient> {
    return this.exclusive(async () => {
      if (this.active?.model === model) {
        if (options.load) await this.load(this.active, options.onProgress);
        return this.active;
      }
      if (this.active && !this.active.isIdle)
        throw new TranscriptionError('model-busy');

      const previousModel = this.active?.model;
      await this.active?.dispose();
      const candidate = this.createClient(model);
      this.active = candidate;
      try {
        if (options.load) await this.load(candidate, options.onProgress);
        return candidate;
      } catch (error) {
        await candidate.dispose();
        this.active = previousModel
          ? this.createClient(previousModel)
          : undefined;
        throw error;
      }
    });
  }

  // Frees an idle model's memory. The next activate() starts a fresh client,
  // which reloads from the cache.
  release(): Promise<void> {
    return this.exclusive(async () => {
      const idle = this.active;
      if (!idle?.isIdle) return;
      this.active = undefined;
      await idle.dispose();
    });
  }

  private async load(
    client: WhisperModelClient,
    onProgress: ((progress: LoadProgress) => void) | undefined,
  ): Promise<LoadInfo> {
    const unsubscribe = onProgress ? client.onProgress(onProgress) : undefined;
    try {
      return await client.load();
    } finally {
      unsubscribe?.();
    }
  }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.transition.then(operation, operation);
    this.transition = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

const shared = new WhisperModelController();

export const inspectWhisperModel = (model: TranscriptionModelId) =>
  shared.inspect(model);

export const activateWhisperModel = (
  model: TranscriptionModelId,
  options?: ActivateModelOptions,
) => shared.activate(model, options);

export const releaseWhisperModel = () => shared.release();
