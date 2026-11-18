/// <reference lib="webworker" />
// Runs the task model off the UI thread, one request at a time.
import {
  AutoConfig,
  AutoTokenizer,
  env,
  pipeline,
  StoppingCriteria,
  StoppingCriteriaList,
  Tensor,
} from '@huggingface/transformers';
import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { wasmThreads } from '../transcription/whisper-engine';
import type { ChatMessage } from './extract';
import { splitOnnx } from './split-onnx';
import {
  loadWithFallback,
  pickTaskDevice,
  runWithFallback,
  TASK_MODEL,
  type FromTaskWorker,
  type TaskBackend,
  type TaskDevice,
  type ToTaskWorker,
} from './task-model-protocol';

env.allowLocalModels = false;
const onnx = env.backends.onnx as {
  wasm?: { wasmPaths?: unknown; numThreads?: number };
};
// As for Whisper. On an i7-1165G7, 4 threads made a CPU-only check 2.2x faster
// than one, and 8 were no faster.
if (onnx.wasm) {
  onnx.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm };
  onnx.wasm.numThreads = wasmThreads(
    navigator.hardwareConcurrency,
    self.crossOriginIsolated,
  );
}

const post = (message: FromTaskWorker) => self.postMessage(message);

type Tokens = { input_ids: { dims: number[] } };
type CachedTensor = {
  location: string;
  type: string;
  dims: number[];
  ort_tensor: { getData(release: boolean): Promise<unknown> };
};
type PastKeyValues = Record<string, CachedTensor> & {
  dispose(): Promise<void>;
};
type Generator = {
  tokenizer: {
    (text: string, options: { add_special_tokens: boolean }): Tokens;
    apply_chat_template(messages: ChatMessage[], options: object): string;
    decode(ids: unknown, options: { skip_special_tokens: boolean }): string;
  };
  model: {
    generate(options: object): Promise<{
      sequences: { tolist(): unknown[][] };
      past_key_values: PastKeyValues;
    }>;
  };
  dispose(): Promise<void>;
};

const MODEL_FILE = 'model_q4f16.onnx';
const WEIGHTS_FILE = `${MODEL_FILE}_data`;
// Every reply starts this way, and each token the model doesn't have to produce
// saves about 200 ms. It stops before the choice between `":[]` and `":["`, since
// prefilling further changed what the model decided.
const REPLY_START = '<think>\n\n</think>\n\n{"tasks';
// Transformers.js caches under this same URL, so a copy it already downloaded
// is reused.
const fileUrl = (path: string) =>
  `${env.remoteHost}${TASK_MODEL}/resolve/main/${path}`;
const MODEL_URL = fileUrl(`onnx/${MODEL_FILE}`);
// Optional to Transformers.js, but it still fetches this when the model starts,
// and that fails offline unless the file is cached.
const GENERATION_CONFIG_URL = fileUrl('generation_config.json');

let preparing: Promise<TaskDevice> | undefined;
let loading: Promise<{ model: Generator; backend: TaskBackend }> | undefined;

async function detectDevice(): Promise<TaskDevice> {
  type MaybeFallback = { isFallbackAdapter?: boolean };
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  return pickTaskDevice(
    adapter
      ? {
          isFallbackAdapter: Boolean(
            (adapter.info as MaybeFallback).isFallbackAdapter ??
            (adapter as MaybeFallback).isFallbackAdapter,
          ),
          features: adapter.features,
          vendor: adapter.info.vendor,
        }
      : null,
  );
}

async function cacheFile(cache: Cache, url: string) {
  if (await cache.match(url)) return;
  const response = await fetch(url);
  if (!response.ok) throw new Error('Download failed.');
  await cache.put(url, response);
}

async function downloadModel(cache: Cache) {
  if (await cache.match(MODEL_URL)) return;
  const response = await fetch(MODEL_URL);
  if (!response.ok || !response.body) throw new Error('Download failed.');
  const total = Number(response.headers.get('content-length')) || 0;
  let loaded = 0;
  let lastPost = 0;
  const counted = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        loaded += chunk.length;
        if (Date.now() - lastPost > 250) {
          lastPost = Date.now();
          post({ type: 'progress', loaded, total });
        }
        controller.enqueue(chunk);
      },
    }),
  );
  await cache.put(MODEL_URL, new Response(counted, response));
}

// Fetches every file the model needs without starting it, so a lecture recorded
// offline can still be processed later.
function prepare() {
  preparing ??= (async () => {
    const device = await detectDevice();
    await AutoConfig.from_pretrained(TASK_MODEL);
    await AutoTokenizer.from_pretrained(TASK_MODEL);
    const cache = await caches.open(env.cacheKey);
    await cacheFile(cache, GENERATION_CONFIG_URL);
    await downloadModel(cache);
    return device;
  })().catch((error: unknown) => {
    // A failed download must not poison later retries.
    preparing = undefined;
    throw error;
  });
  return preparing;
}

async function createModel(backend: TaskBackend, cpuSigmoid: boolean) {
  const cache = await caches.open(env.cacheKey);
  const cached = await cache.match(MODEL_URL);
  if (!cached) throw new Error('Model file missing.');
  const bytes = new Uint8Array(await cached.arrayBuffer());
  const { graph, sigmoidNodes } = splitOnnx(bytes, WEIGHTS_FILE);
  const externalData = [{ path: WEIGHTS_FILE, data: bytes }];
  env.useCustomCache = true;
  env.customCache = {
    match: async (request) =>
      request === MODEL_URL ? new Response(graph) : cache.match(request),
    put: (request, response) => cache.put(request, response),
  };
  try {
    return await pipeline('text-generation', TASK_MODEL, {
      device: backend,
      dtype: 'q4f16',
      session_options: {
        // The default 'all' level grows the WASM heap by about 550 MB at load,
        // and that memory never comes back.
        graphOptimizationLevel: 'basic',
        externalData,
        ...(cpuSigmoid && backend === 'webgpu'
          ? {
              executionProviders: [
                { name: 'webgpu', forceCpuNodeNames: sigmoidNodes },
              ],
            }
          : {}),
      },
    });
  } finally {
    // Transformers.js keeps the session options; without this the whole model
    // file stays in memory.
    externalData.length = 0;
    env.useCustomCache = false;
    env.customCache = null;
  }
}

async function startModel() {
  const device = await prepare();
  const { model, backend } = await loadWithFallback(device.backend, (backend) =>
    createModel(backend, device.cpuSigmoid),
  );
  return { model: model as unknown as Generator, backend };
}

function load() {
  loading ??= startModel().catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

// Ends the reply when its JSON closes instead of waiting for the end token.
class ReplyClosed extends StoppingCriteria {
  constructor(
    private readonly model: Generator,
    private readonly start: number,
  ) {
    super();
  }

  _call(ids: unknown[][]) {
    return ids.map((row) =>
      /\]\s*\}\s*$/.test(
        this.model.tokenizer.decode(row.slice(this.start), {
          skip_special_tokens: true,
        }),
      ),
    );
  }
}

const render = (model: Generator, messages: ChatMessage[]) =>
  model.tokenizer.apply_chat_template(messages, {
    tokenize: false,
    add_generation_prompt: true,
  });

let promptCache: { text: string; values: PastKeyValues } | undefined;

// The system prompt and examples are the same every time, so the model works
// through them once. generate() frees any GPU tensor it replaces, so this copy
// stays on the CPU and each call gets its own view of it.
async function cachedPrompt(model: Generator, messages: ChatMessage[]) {
  const fixed = render(model, [
    ...messages.slice(0, -1),
    { role: 'user', content: '' },
  ]);
  const text = fixed.slice(0, fixed.lastIndexOf('<|im_start|>user'));
  if (promptCache?.text !== text) {
    const { past_key_values: values } = await model.model.generate({
      ...model.tokenizer(text, { add_special_tokens: false }),
      max_new_tokens: 1,
      do_sample: false,
      return_dict_in_generate: true,
    });
    for (const [name, tensor] of Object.entries(values) as [
      string,
      CachedTensor,
    ][]) {
      if (tensor.location !== 'gpu-buffer') continue;
      const data = await tensor.ort_tensor.getData(true);
      Object.assign(values, {
        [name]: new Tensor(tensor.type as never, data as never, tensor.dims),
      });
    }
    promptCache = { text, values };
  }
  return Object.assign(
    Object.create(Object.getPrototypeOf(promptCache.values)) as PastKeyValues,
    promptCache.values,
  );
}

async function reply(model: Generator, messages: ChatMessage[]) {
  const tokens = model.tokenizer(render(model, messages) + REPLY_START, {
    add_special_tokens: false,
  });
  const start = tokens.input_ids.dims[1];
  const stopping_criteria = new StoppingCriteriaList();
  stopping_criteria.push(new ReplyClosed(model, start) as never);
  const { sequences, past_key_values } = await model.model.generate({
    ...tokens,
    past_key_values: await cachedPrompt(model, messages),
    stopping_criteria,
    max_new_tokens: 120,
    do_sample: false,
    return_dict_in_generate: true,
  });
  await past_key_values.dispose();
  return (
    REPLY_START +
    model.tokenizer.decode(sequences.tolist()[0].slice(start), {
      skip_special_tokens: true,
    })
  );
}

// After a GPU failure mid-run, every later request uses WASM too. The cached
// prompt came from the GPU session, so the WASM one builds its own. The client
// is told, so later recordings stop running the model beside captions.
async function moveToWasm(gpu: Generator) {
  await gpu.dispose().catch(() => {});
  promptCache = undefined;
  loading = createModel('wasm', false).then((model) => {
    post({ type: 'loaded', backend: 'wasm' });
    return { model: model as unknown as Generator, backend: 'wasm' as const };
  });
  loading.catch(() => {
    loading = undefined;
  });
  return loading;
}

let queue = Promise.resolve();
self.onmessage = (event: MessageEvent<ToTaskWorker>) => {
  const message = event.data;
  queue = queue.then(async () => {
    if (message.type === 'prepare') {
      try {
        post({ type: 'prepared', live: (await prepare()).live });
      } catch {
        post({ type: 'prepare-failed' });
      }
      return;
    }
    if (message.type === 'load') {
      try {
        post({ type: 'loaded', backend: (await load()).backend });
      } catch {
        post({ type: 'load-failed' });
      }
      return;
    }
    try {
      const current = await load();
      const text = await runWithFallback(
        current,
        (model) => reply(model, message.messages),
        () => moveToWasm(current.model),
      );
      post({ type: 'generated', id: message.id, text });
    } catch {
      post({ type: 'generate-failed', id: message.id });
    }
  });
};
