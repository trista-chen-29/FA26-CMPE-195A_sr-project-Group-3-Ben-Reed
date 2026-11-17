import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  levelFromSamples,
  MicrophoneError,
  startMicrophone,
} from './microphone';

class FakeTrack extends EventTarget {
  stop = vi.fn();
}

class FakeRecorder extends EventTarget {
  static supported = new Set(['audio/webm;codecs=opus']);
  static isTypeSupported = (type: string) => FakeRecorder.supported.has(type);
  static last: FakeRecorder;
  state: 'inactive' | 'recording' = 'inactive';
  constructor(
    readonly stream: unknown,
    readonly options: MediaRecorderOptions,
  ) {
    super();
    FakeRecorder.last = this;
  }
  start = vi.fn(() => {
    this.state = 'recording';
  });
  emit(text: string) {
    this.dispatchEvent(
      Object.assign(new Event('dataavailable'), { data: new Blob([text]) }),
    );
  }
  stop = vi.fn(() => {
    this.state = 'inactive';
    this.emit('tail');
    this.dispatchEvent(new Event('stop'));
  });
}

class FakeAudioContext {
  currentTime = 1;
  static last: FakeAudioContext;
  static amplitude = 0;
  close = vi.fn(async () => {});
  audioWorklet = { addModule: vi.fn(async () => {}) };
  source = { connect: vi.fn(), disconnect: vi.fn() };
  analyser = {
    fftSize: 0,
    disconnect: vi.fn(),
    getFloatTimeDomainData: (samples: Float32Array) =>
      samples.fill(FakeAudioContext.amplitude),
  };
  constructor(readonly options?: AudioContextOptions) {
    FakeAudioContext.last = this;
  }
  createAnalyser() {
    return this.analyser;
  }
  createMediaStreamSource() {
    return this.source;
  }
}

class FakeWorkletNode {
  static last: FakeWorkletNode | undefined;
  autoFlush = true;
  seq = 0;
  startSample = 0;
  port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    close: vi.fn(),
    postMessage: vi.fn(() => {
      if (this.autoFlush) queueMicrotask(() => this.flush());
    }),
  };
  disconnect = vi.fn();
  constructor(
    readonly context: unknown,
    readonly name: string,
    readonly options: AudioWorkletNodeOptions,
  ) {
    FakeWorkletNode.last = this;
  }
  emit(samples: Float32Array) {
    this.port.onmessage?.({
      data: {
        type: 'pcm',
        seq: this.seq++,
        startSample: this.startSample,
        startFrame: this.startSample,
        samples,
      },
    });
    this.startSample += samples.length;
  }
  flush() {
    this.port.onmessage?.({ data: { type: 'flushed' } });
  }
}

let track: FakeTrack;
let getUserMedia: ReturnType<typeof vi.fn>;

beforeEach(() => {
  track = new FakeTrack();
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  getUserMedia = vi.fn(async () => stream);
  FakeRecorder.supported = new Set(['audio/webm;codecs=opus']);
  FakeAudioContext.amplitude = 0;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
  FakeWorkletNode.last = undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function releasedEverything() {
  expect(track.stop).toHaveBeenCalled();
  expect(FakeAudioContext.last.close).toHaveBeenCalled();
}

it('requests unprocessed audio only and records a playable opus clip', async () => {
  const capture = await startMicrophone();
  expect(getUserMedia).toHaveBeenCalledWith({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    video: false,
  });
  expect(capture.mimeType).toBe('audio/webm;codecs=opus');
  expect(FakeRecorder.last.options.mimeType).toBe('audio/webm;codecs=opus');
  expect(FakeRecorder.last.start).toHaveBeenCalledWith(1000);

  FakeRecorder.last.emit('head');
  const clip = await capture.stop();
  expect(clip.mimeType).toBe('audio/webm;codecs=opus');
  expect(await clip.blob.text()).toBe('headtail');
  releasedEverything();
  expect(FakeAudioContext.last.source.disconnect).toHaveBeenCalledOnce();
  expect(FakeAudioContext.last.analyser.disconnect).toHaveBeenCalledOnce();
});

it('returns the same clip for repeated stops and ignores a later cancel', async () => {
  const capture = await startMicrophone();
  const [first, second] = await Promise.all([capture.stop(), capture.stop()]);
  expect(first).toBe(second);
  capture.cancel();
  expect(FakeRecorder.last.stop).toHaveBeenCalledOnce();
});

it('discards audio and releases the microphone on cancel', async () => {
  const capture = await startMicrophone();
  FakeRecorder.last.emit('head');
  capture.cancel();
  capture.cancel();
  releasedEverything();
  expect(FakeRecorder.last.stop).toHaveBeenCalledOnce();
  expect((await capture.stop()).blob.size).toBe(0);
});

it('rejects unsupported environments before touching the microphone', async () => {
  FakeRecorder.supported = new Set();
  await expect(startMicrophone()).rejects.toMatchObject({
    code: 'unsupported',
  });
  vi.stubGlobal('navigator', {});
  await expect(startMicrophone()).rejects.toMatchObject({
    code: 'unsupported',
  });
  expect(getUserMedia).not.toHaveBeenCalled();
});

it.each([
  ['NotAllowedError', 'permission-denied'],
  ['SecurityError', 'permission-denied'],
  ['NotFoundError', 'no-device'],
  ['OverconstrainedError', 'no-device'],
  ['NotReadableError', 'device-busy'],
  ['TypeError', 'failed'],
])('maps a %s from getUserMedia to %s', async (name, code) => {
  getUserMedia.mockRejectedValueOnce(new DOMException('denied', name));
  const error = await startMicrophone().catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(MicrophoneError);
  expect(error).toMatchObject({ code });
});

it('releases the stream when setup fails after access was granted', async () => {
  vi.stubGlobal(
    'AudioContext',
    class extends FakeAudioContext {
      createAnalyser(): never {
        throw new Error('No audio output');
      }
    },
  );
  await expect(startMicrophone()).rejects.toMatchObject({ code: 'failed' });
  releasedEverything();
});

it('reports a lost device and still finalizes the captured clip', async () => {
  const onDeviceLost = vi.fn();
  const capture = await startMicrophone({ onDeviceLost });
  FakeRecorder.last.emit('head');
  // Chromium stops the recorder itself once its only track ends.
  FakeRecorder.last.stop();
  track.dispatchEvent(new Event('ended'));
  expect(onDeviceLost).toHaveBeenCalledOnce();
  expect(await (await capture.stop()).blob.text()).toBe('headtail');
});

it('does not report a lost device after cancel', async () => {
  const onDeviceLost = vi.fn();
  const capture = await startMicrophone({ onDeviceLost });
  capture.cancel();
  track.dispatchEvent(new Event('ended'));
  expect(onDeviceLost).not.toHaveBeenCalled();
});

it('reports the input level until the capture ends', async () => {
  vi.useFakeTimers();
  const onLevel = vi.fn();
  const capture = await startMicrophone({ onLevel });
  FakeAudioContext.amplitude = 0.1;
  vi.advanceTimersByTime(100);
  expect(onLevel.mock.lastCall?.[0]).toBeCloseTo(2 / 3);
  capture.cancel();
  onLevel.mockClear();
  vi.advanceTimersByTime(500);
  expect(onLevel).not.toHaveBeenCalled();
});

it('maps RMS to a 0-1 level over a 60 dB range', () => {
  expect(levelFromSamples(new Float32Array(8))).toBe(0);
  expect(levelFromSamples(new Float32Array(8).fill(1))).toBe(1);
  expect(levelFromSamples(new Float32Array(8).fill(0.001))).toBeCloseTo(0);
  expect(levelFromSamples(new Float32Array(8).fill(0.1))).toBeCloseTo(2 / 3);
});

it('taps PCM to measure speech even with live captions off', async () => {
  await startMicrophone();
  expect(FakeAudioContext.last.options).toEqual({ sampleRate: 16_000 });
  expect(FakeAudioContext.last.audioWorklet.addModule).toHaveBeenCalledOnce();
  expect(FakeWorkletNode.last?.name).toBe('pcm-tap');
});

// Synthetic 16 kHz fixtures. Noise is a fixed pseudo-random sequence; speech
// is word-like tone bursts (240 ms on, 60 ms off), whose gaps let the noise
// floor settle beneath it as it does between real words.
const noise = (i: number) => (Math.sin(i * 12.9898) * 43_758.5453) % 1;
const word = (i: number) =>
  i % 4800 < 3840 ? Math.sin((2 * Math.PI * 220 * i) / 16_000) : 0;

async function speechIn(seconds: number, sampleAt: (i: number) => number) {
  const capture = await startMicrophone();
  for (let block = 0; block < seconds * 10; block++)
    FakeWorkletNode.last!.emit(
      Float32Array.from({ length: 1600 }, (_, i) => sampleAt(block * 1600 + i)),
    );
  return (await capture.stop()).speechMs;
}

it.each([
  ['silence', () => 0],
  ['low hiss', (i: number) => 0.0005 * noise(i)],
  ['a steady fan', (i: number) => 0.02 * noise(i)],
])('hears no speech in %s', async (_, sampleAt) => {
  expect(await speechIn(5, sampleAt)).toBe(0);
});

it.each([
  // About 0.0035 RMS: too quiet for the live captions' 0.006 minimum.
  ['quiet, distant speech', (i: number) => 0.005 * word(i) + 0.0003 * noise(i)],
  ['speech over a fan', (i: number) => 0.05 * word(i) + 0.01 * noise(i)],
])('hears %s', async (_, sampleAt) => {
  // The bursts are on for 80% of the 5 seconds.
  expect(await speechIn(5, sampleAt)).toBeGreaterThan(3000);
});

it('taps 16 kHz PCM blocks for live captions until stop', async () => {
  const onPcm = vi.fn();
  const capture = await startMicrophone({ onPcm });
  const context = FakeAudioContext.last;
  const tap = FakeWorkletNode.last!;
  expect(context.options).toEqual({ sampleRate: 16_000 });
  expect(context.audioWorklet.addModule).toHaveBeenCalledOnce();
  expect(tap.name).toBe('pcm-tap');
  expect(tap.options).toMatchObject({
    numberOfInputs: 1,
    numberOfOutputs: 0,
    processorOptions: { blockSize: 1600 },
  });
  expect(context.source.connect).toHaveBeenCalledWith(tap);

  const block = new Float32Array(1600);
  tap.emit(block);
  expect(onPcm).toHaveBeenCalledWith(block, { seq: 0, startMs: 0, endMs: 100 });
  await capture.stop();
  tap.emit(block);
  expect(onPcm).toHaveBeenCalledOnce();
  expect(tap.port.close).toHaveBeenCalled();
  expect(tap.disconnect).toHaveBeenCalled();
});

it('flushes a partial PCM tail before Stop resolves, using sample-based timestamps', async () => {
  const onPcm = vi.fn();
  const capture = await startMicrophone({ onPcm });
  const tap = FakeWorkletNode.last!;
  tap.autoFlush = false;
  tap.emit(new Float32Array(1600));
  const stopping = capture.stop();
  expect(tap.port.postMessage).toHaveBeenCalledWith({ type: 'flush' });
  expect(tap.port.close).not.toHaveBeenCalled();
  // Delivery time is unrelated to the sample clock.
  const tail = new Float32Array(720);
  tap.emit(tail);
  tap.flush();
  await stopping;
  expect(onPcm).toHaveBeenLastCalledWith(tail, {
    seq: 1,
    startMs: 100,
    endMs: 145,
  });
  expect(tap.port.onmessage).toBeNull();
  releasedEverything();
});

it('counts speech in the flushed tail when live captions are off', async () => {
  const capture = await startMicrophone();
  const tap = FakeWorkletNode.last!;
  tap.autoFlush = false;
  tap.emit(new Float32Array(1600));
  const stopping = capture.stop();
  tap.emit(Float32Array.from({ length: 960 }, (_, i) => 0.05 * word(i)));
  tap.flush();
  expect((await stopping).speechMs).toBe(60);
  releasedEverything();
});

it('clips delayed PCM at the Stop audio-clock boundary, even without an acknowledgement', async () => {
  vi.useFakeTimers();
  const onPcm = vi.fn();
  const capture = await startMicrophone({ onPcm });
  const tap = FakeWorkletNode.last!;
  tap.autoFlush = false;
  tap.emit(new Float32Array(1600));
  FakeAudioContext.last.currentTime = 0.14;
  const stopping = capture.stop();
  // This queued block straddles Stop; the following one is entirely later.
  tap.emit(Float32Array.from({ length: 1600 }, (_, i) => 0.05 * word(i)));
  tap.emit(new Float32Array(1600).fill(0.1));
  await vi.advanceTimersByTimeAsync(1000);
  const clip = await stopping;
  expect(onPcm).toHaveBeenCalledTimes(2);
  expect(onPcm.mock.calls[1][0]).toHaveLength(640);
  expect(onPcm.mock.calls[1][1]).toEqual({ seq: 1, startMs: 100, endMs: 140 });
  expect(clip.speechMs).toBe(40);
  expect(clip.durationMs).toBe(140);
  releasedEverything();
});

it('releases resources after a flush timeout or a racing Cancel', async () => {
  vi.useFakeTimers();
  const capture = await startMicrophone({ onPcm: vi.fn() });
  FakeWorkletNode.last!.autoFlush = false;
  const stopping = capture.stop();
  await vi.advanceTimersByTimeAsync(1000);
  await stopping;
  releasedEverything();

  const next = await startMicrophone({ onPcm: vi.fn() });
  FakeWorkletNode.last!.autoFlush = false;
  const nextStop = next.stop();
  next.cancel();
  await nextStop;
  expect(FakeAudioContext.last.close).toHaveBeenCalledOnce();
  expect(FakeWorkletNode.last!.disconnect).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('stops forwarding PCM on cancel', async () => {
  const onPcm = vi.fn();
  const capture = await startMicrophone({ onPcm });
  capture.cancel();
  FakeWorkletNode.last!.emit(new Float32Array(1600));
  expect(onPcm).not.toHaveBeenCalled();
});

it('releases the microphone when the worklet cannot load', async () => {
  vi.stubGlobal(
    'AudioContext',
    class extends FakeAudioContext {
      audioWorklet = {
        addModule: vi.fn(async () => {
          throw new DOMException('blocked', 'AbortError');
        }),
      };
    },
  );
  await expect(startMicrophone({ onPcm: vi.fn() })).rejects.toMatchObject({
    code: 'failed',
  });
  releasedEverything();
});

it('streams chunks instead of keeping them when onChunk is given', async () => {
  const onChunk = vi.fn();
  const capture = await startMicrophone({ onChunk });
  FakeRecorder.last.emit('head');
  const clip = await capture.stop();
  expect(onChunk.mock.calls.map(([chunk]) => chunk.size)).toEqual([4, 4]);
  expect(clip.blob.size).toBe(0);
});

it('stops streaming chunks after cancel', async () => {
  const onChunk = vi.fn();
  const capture = await startMicrophone({ onChunk });
  capture.cancel();
  FakeRecorder.last.emit('late');
  expect(onChunk).toHaveBeenCalledTimes(0);
});

it('releases hardware before waiting for the encoder to finish', async () => {
  const capture = await startMicrophone();
  FakeRecorder.last.stop.mockImplementation(() => {
    FakeRecorder.last.state = 'inactive';
  });
  const stopped = capture.stop();
  expect(track.stop).toHaveBeenCalledOnce();
  FakeRecorder.last.emit('last audio');
  FakeRecorder.last.dispatchEvent(new Event('stop'));
  expect(await (await stopped).blob.text()).toBe('last audio');
});

it('measures duration from audio samples including silence and the flushed tail', async () => {
  const onDuration = vi.fn();
  const capture = await startMicrophone({ onDuration });
  const tap = FakeWorkletNode.last!;
  tap.emit(new Float32Array(16_000));
  expect(onDuration).toHaveBeenLastCalledWith(1000);
  vi.spyOn(Date, 'now').mockReturnValue(10_000_000);
  vi.spyOn(performance, 'now').mockReturnValue(10_000_000);
  expect(onDuration).toHaveBeenCalledOnce();
  FakeAudioContext.last.currentTime = 1.025;
  tap.port.postMessage.mockImplementation(() => {
    tap.emit(new Float32Array(400));
    tap.port.onmessage?.({ data: { type: 'flushed' } } as MessageEvent);
  });
  expect((await capture.stop()).durationMs).toBe(1025);
  expect(onDuration).toHaveBeenLastCalledWith(1025);
  vi.restoreAllMocks();
});

it('does not wait indefinitely for a frozen audio thread at suspend', async () => {
  vi.useFakeTimers();
  const capture = await startMicrophone();
  FakeWorkletNode.last!.emit(new Float32Array(16_000));
  FakeWorkletNode.last!.port.postMessage.mockImplementation(() => {});
  const stopped = capture.stop();
  expect(track.stop).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1000);
  expect((await stopped).durationMs).toBe(1000);
  expect(FakeAudioContext.last.close).toHaveBeenCalledOnce();
});

it('releases a stream whose permission resolves after setup was interrupted', async () => {
  const controller = new AbortController();
  let grant!: (stream: unknown) => void;
  getUserMedia.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  );
  const starting = startMicrophone({ signal: controller.signal });
  controller.abort();
  grant({ getTracks: () => [track], getAudioTracks: () => [track] });
  await expect(starting).rejects.toMatchObject({ code: 'interrupted' });
  expect(track.stop).toHaveBeenCalledOnce();
});

it('aborts setup during worklet loading and never starts the recorder', async () => {
  const controller = new AbortController();
  let loaded!: () => void;
  vi.stubGlobal(
    'AudioContext',
    class extends FakeAudioContext {
      audioWorklet = {
        addModule: vi.fn(
          () =>
            new Promise<void>((resolve) => {
              loaded = resolve;
            }),
        ),
      };
    },
  );
  const starting = startMicrophone({ signal: controller.signal });
  await vi.waitFor(() => expect(loaded).toBeTypeOf('function'));
  controller.abort();
  releasedEverything();
  loaded();
  await expect(starting).rejects.toMatchObject({ code: 'interrupted' });
  expect(FakeRecorder.last.start).not.toHaveBeenCalled();
});
