// Microphone capture for one recording: a playable MediaRecorder clip plus a
// live input level. Every exit path (Stop, Cancel, a failed start) releases
// the tracks and the AudioContext so the OS microphone indicator turns off.
import {
  AudioMimeType,
  WHISPER_SAMPLE_RATE,
  type AudioSegment,
} from '../shared/contracts';
// no-inline: Vite would otherwise inline this small file as a data: URL,
// which the packaged app's Content-Security-Policy blocks for scripts.
import pcmTapUrl from './pcm-tap.worklet.js?url&no-inline';
import {
  defaultSegmenterOptions,
  frameRms,
  NoiseFloor,
  speechThreshold,
} from './segmenter';

export type MicrophoneErrorCode =
  | 'permission-denied'
  | 'no-device'
  | 'device-busy'
  | 'device-lost'
  | 'interrupted'
  | 'unsupported'
  | 'failed';

const messages: Record<MicrophoneErrorCode, string> = {
  'permission-denied':
    'Catch does not have permission to use the microphone. Allow microphone access in your system settings, then try again.',
  'no-device': 'No microphone was found. Connect a microphone and try again.',
  'device-busy':
    'The microphone could not be started. Close other apps that may be using it and try again.',
  'device-lost':
    'The microphone was disconnected. The audio captured before that point was kept.',
  interrupted:
    'Sleep interrupted microphone setup. Start a new recording when ready.',
  unsupported: 'Audio recording is not supported on this device.',
  failed: 'The microphone could not be started. Please try again.',
};

export class MicrophoneError extends Error {
  constructor(readonly code: MicrophoneErrorCode) {
    super(messages[code]);
    this.name = 'MicrophoneError';
  }
}

export type MicrophoneClip = {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  // How much of the recording sounded like speech, so Stop can discard a
  // silent one (#3).
  speechMs: number;
};

export type MicrophoneCapture = {
  mimeType: string;
  // Finalizes the clip. Safe to call repeatedly, including after the device
  // was lost; every call resolves to the same clip.
  stop(): Promise<MicrophoneClip>;
  // Discards captured audio. Safe to call at any time, including after stop.
  cancel(): void;
};

export type StartMicrophoneOptions = {
  signal?: AbortSignal;
  // Sample-derived duration, including silence, independent of system clocks.
  onDuration?: (durationMs: number) => void;
  // Input level from 0 (silence, -60 dBFS or below) to 1 (full scale).
  onLevel?: (level: number) => void;
  // The input device went away; MediaRecorder stops on its own.
  onDeviceLost?: () => void;
  // Live captions: mono PCM at WHISPER_SAMPLE_RATE in 100 ms blocks, until
  // Stop (including its partial tail) or Cancel. Times use the shared segment
  // contract and are measured from captured samples, not callback arrival.
  // The tap runs even with captions off, to measure speech for validation.
  onPcm?: (
    samples: Float32Array,
    timing: Omit<AudioSegment, 'samples'>,
  ) => void;
  // Streams each encoded chunk (about one per second, in order) instead of
  // keeping the recording in memory; the clip returned by stop() is then
  // empty. Never called after Cancel.
  onChunk?: (chunk: Blob) => void;
};

export type StartMicrophone = (
  options?: StartMicrophoneOptions,
) => Promise<MicrophoneCapture>;

// Opus is small enough to hold a lecture in memory until #3 streams chunks to
// disk; the list is checked against what main will accept for storage.
const preferredMimeTypes = [
  'audio/webm;codecs=opus',
  'audio/ogg;codecs=opus',
  'audio/mp4',
  'audio/webm',
];
const audioBitsPerSecond = 64_000;
const chunkIntervalMs = 1_000;
const levelIntervalMs = 100;
const pcmBlockSize = WHISPER_SAMPLE_RATE / 10;
// Speech is judged like live captions, against the room's noise floor, but
// with a minimum of -60 dBFS (the level meter's zero) instead of the captions'
// 0.006, so a quiet, distant lecturer still counts and only a recording with
// no speech at all is discarded. 20 ms frames tile each 100 ms block exactly.
const speechOptions = {
  ...defaultSegmenterOptions,
  frameMs: 20,
  speechRms: 0.001,
};
const pcmFlushTimeoutMs = 1000;

type PcmMessage =
  | {
      type: 'pcm';
      seq: number;
      startSample: number;
      startFrame: number;
      samples: Float32Array;
    }
  | { type: 'flushed' };

export function pickMimeType(): string | undefined {
  return preferredMimeTypes.find(
    (type) =>
      MediaRecorder.isTypeSupported(type) &&
      AudioMimeType.safeParse(type).success,
  );
}

export function levelFromSamples(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  const rms = Math.sqrt(sum / samples.length);
  if (rms === 0) return 0;
  const decibels = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (decibels + 60) / 60));
}

function startError(error: unknown): MicrophoneError {
  if (error instanceof MicrophoneError) return error;
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return new MicrophoneError('permission-denied');
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return new MicrophoneError('no-device');
  if (name === 'NotReadableError' || name === 'AbortError')
    return new MicrophoneError('device-busy');
  return new MicrophoneError('failed');
}

export const startMicrophone: StartMicrophone = async ({
  signal,
  onDuration,
  onLevel,
  onDeviceLost,
  onPcm,
  onChunk,
} = {}) => {
  if (signal?.aborted) throw new MicrophoneError('interrupted');
  if (
    !navigator.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === 'undefined'
  )
    throw new MicrophoneError('unsupported');
  const mimeType = pickMimeType();
  if (!mimeType) throw new MicrophoneError('unsupported');

  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let tap: AudioWorkletNode | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let analyser: AnalyserNode | undefined;
  let stopFrame = Infinity;
  let recorder: MediaRecorder | undefined;
  let levelTimer: ReturnType<typeof setInterval> | undefined;
  let finishPcm: (() => void) | undefined;
  let released = false;
  let cancelled = false;
  let stopping = false;
  let tracksStopped = false;
  const chunks: Blob[] = [];
  // Stop drains the worklet's pre-stop tail. Cancel discards it immediately.
  let listening = false;
  const stopTracks = () => {
    if (tracksStopped) return;
    tracksStopped = true;
    for (const track of stream?.getTracks() ?? []) track.stop();
  };
  const release = () => {
    if (released) return;
    released = true;
    listening = false;
    clearInterval(levelTimer);
    finishPcm?.();
    if (tap) tap.port.onmessage = null;
    tap?.port.close();
    tap?.disconnect();
    source?.disconnect();
    analyser?.disconnect();
    stopTracks();
    void context?.close().catch(() => {});
    signal?.removeEventListener('abort', cancel);
  };
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    chunks.length = 0;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    release();
  };
  const checkAborted = () => {
    if (signal?.aborted) throw new MicrophoneError('interrupted');
  };
  const flushPcm = () => {
    if (!tap || released) return Promise.resolve();
    return new Promise<void>((resolve) => {
      // A stopped audio thread must not keep the microphone alive indefinitely.
      const timeout = setTimeout(done, pcmFlushTimeoutMs);
      function done() {
        clearTimeout(timeout);
        listening = false;
        finishPcm = undefined;
        resolve();
      }
      finishPcm = done;
      tap!.port.postMessage({ type: 'flush' });
    });
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      // Chromium's call processing is tuned for a headset. With a distant
      // lecturer, noise suppression gates the gaps between words, so live
      // captions cut mid-sentence, and Whisper (trained on unprocessed
      // audio) transcribes the processed clip worse.
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      video: false,
    });
    checkAborted();
    signal?.addEventListener('abort', cancel, { once: true });
    recorder = new MediaRecorder(stream, {
      mimeType,
      audioBitsPerSecond,
    });

    // At 16 kHz Chromium resamples the (typically 48 kHz) track for us.
    context = new AudioContext({ sampleRate: WHISPER_SAMPLE_RATE });
    analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source = context.createMediaStreamSource(stream);
    source.connect(analyser);
    // A worklet failure is ours, not the device's: report it generically.
    await context.audioWorklet.addModule(pcmTapUrl).catch(() => {
      throw new MicrophoneError('failed');
    });
    checkAborted();
    // No outputs: the tap only reads audio and never reaches the speakers.
    tap = new AudioWorkletNode(context, 'pcm-tap', {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      processorOptions: { blockSize: pcmBlockSize },
    });
    const noise = new NoiseFloor(speechOptions);
    let speechMs = 0;
    let capturedSamples = 0;
    tap.port.onmessage = ({ data }: MessageEvent<PcmMessage>) => {
      if (data.type === 'flushed') {
        finishPcm?.();
        return;
      }
      if (!listening) return;
      // Delayed messages retain the pre-Stop tail, never post-Stop speech.
      const samples = data.samples.subarray(
        0,
        Math.max(0, stopFrame - data.startFrame),
      );
      if (!samples.length) return;
      capturedSamples += samples.length;
      onDuration?.(Math.round((capturedSamples / WHISPER_SAMPLE_RATE) * 1000));
      noise.add(samples);
      const threshold = speechThreshold(noise.value, speechOptions);
      for (const rms of frameRms(samples, speechOptions))
        if (rms >= threshold) speechMs += speechOptions.frameMs;
      onPcm?.(samples, {
        seq: data.seq,
        startMs: Math.round((data.startSample / WHISPER_SAMPLE_RATE) * 1000),
        endMs: Math.round(
          ((data.startSample + samples.length) / WHISPER_SAMPLE_RATE) * 1000,
        ),
      });
    };
    source.connect(tap);
    const samples = new Float32Array(analyser.fftSize);
    if (onLevel)
      levelTimer = setInterval(() => {
        analyser!.getFloatTimeDomainData(samples);
        onLevel(levelFromSamples(samples));
      }, levelIntervalMs);

    recorder.addEventListener('dataavailable', (event) => {
      if (cancelled || event.data.size === 0) return;
      if (onChunk) onChunk(event.data);
      else chunks.push(event.data);
    });
    // Resolves once the recorder has flushed its last chunk, whether it was
    // stopped by us or by the track ending.
    const stopped = new Promise<void>((resolve) =>
      recorder!.addEventListener('stop', () => resolve(), { once: true }),
    );
    for (const track of stream.getAudioTracks())
      track.addEventListener(
        'ended',
        () => {
          if (!cancelled && !stopping) onDeviceLost?.();
        },
        { once: true },
      );

    listening = true;
    recorder.start(chunkIntervalMs);

    let clip: Promise<MicrophoneClip> | undefined;
    return {
      mimeType,
      stop() {
        clip ??= (async () => {
          stopFrame = Math.round(context!.currentTime * WHISPER_SAMPLE_RATE);
          stopping = true;
          if (recorder!.state !== 'inactive') recorder!.stop();
          // Release hardware before awaiting encoder/storage callbacks, which
          // may not run until after the system wakes.
          stopTracks();
          await Promise.all([stopped, flushPcm()]);
          release();
          return {
            blob: new Blob(chunks, { type: mimeType }),
            mimeType,
            durationMs: Math.round(
              (capturedSamples / WHISPER_SAMPLE_RATE) * 1000,
            ),
            speechMs,
          };
        })();
        return clip;
      },
      cancel,
    };
  } catch (error) {
    release();
    throw startError(error);
  }
};
