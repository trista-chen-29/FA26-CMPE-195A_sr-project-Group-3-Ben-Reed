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
  static last: FakeAudioContext;
  static amplitude = 0;
  close = vi.fn(async () => {});
  audioWorklet = { addModule: vi.fn(async () => {}) };
  source = { connect: vi.fn() };
  constructor(readonly options?: AudioContextOptions) {
    FakeAudioContext.last = this;
  }
  createAnalyser() {
    return {
      fftSize: 0,
      getFloatTimeDomainData: (samples: Float32Array) =>
        samples.fill(FakeAudioContext.amplitude),
    };
  }
  createMediaStreamSource() {
    return this.source;
  }
}

class FakeWorkletNode {
  static last: FakeWorkletNode | undefined;
  port = {
    onmessage: null as ((event: MessageEvent<Float32Array>) => void) | null,
    close: vi.fn(),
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
    this.port.onmessage?.({ data: samples } as MessageEvent<Float32Array>);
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

it('skips the PCM tap when live captions are off', async () => {
  await startMicrophone();
  expect(FakeAudioContext.last.options).toBeUndefined();
  expect(FakeAudioContext.last.audioWorklet.addModule).not.toHaveBeenCalled();
  expect(FakeWorkletNode.last).toBeUndefined();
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
  expect(onPcm).toHaveBeenCalledWith(block);
  await capture.stop();
  tap.emit(block);
  expect(onPcm).toHaveBeenCalledOnce();
  expect(tap.port.close).toHaveBeenCalled();
  expect(tap.disconnect).toHaveBeenCalled();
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
