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
  constructor() {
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
    return { connect: vi.fn() };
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
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function releasedEverything() {
  expect(track.stop).toHaveBeenCalled();
  expect(FakeAudioContext.last.close).toHaveBeenCalled();
}

it('requests audio only and records a playable opus clip', async () => {
  const capture = await startMicrophone();
  expect(getUserMedia).toHaveBeenCalledWith({ audio: true, video: false });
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
