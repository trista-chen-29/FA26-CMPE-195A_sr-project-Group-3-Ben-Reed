// Microphone capture for one recording: a playable MediaRecorder clip plus a
// live input level. Every exit path (Stop, Cancel, a failed start) releases
// the tracks and the AudioContext so the OS microphone indicator turns off.
import { AudioMimeType } from '../shared/contracts';

export type MicrophoneErrorCode =
  | 'permission-denied'
  | 'no-device'
  | 'device-busy'
  | 'device-lost'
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
  // Input level from 0 (silence, -60 dBFS or below) to 1 (full scale).
  onLevel?: (level: number) => void;
  // The input device went away; MediaRecorder stops on its own.
  onDeviceLost?: () => void;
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
  onLevel,
  onDeviceLost,
} = {}) => {
  if (
    !navigator.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === 'undefined'
  )
    throw new MicrophoneError('unsupported');
  const mimeType = pickMimeType();
  if (!mimeType) throw new MicrophoneError('unsupported');

  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let levelTimer: ReturnType<typeof setInterval> | undefined;
  const release = () => {
    clearInterval(levelTimer);
    for (const track of stream?.getTracks() ?? []) track.stop();
    void context?.close().catch(() => {});
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
    const recorder = new MediaRecorder(stream, {
      mimeType,
      audioBitsPerSecond,
    });

    context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    if (onLevel)
      levelTimer = setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        onLevel(levelFromSamples(samples));
      }, levelIntervalMs);

    const chunks: Blob[] = [];
    let cancelled = false;
    recorder.addEventListener('dataavailable', (event) => {
      if (!cancelled && event.data.size > 0) chunks.push(event.data);
    });
    // Resolves once the recorder has flushed its last chunk, whether it was
    // stopped by us or by the track ending.
    const stopped = new Promise<void>((resolve) =>
      recorder.addEventListener('stop', () => resolve(), { once: true }),
    );
    for (const track of stream.getAudioTracks())
      track.addEventListener(
        'ended',
        () => {
          if (!cancelled) onDeviceLost?.();
        },
        { once: true },
      );

    const startedAt = performance.now();
    let endedAt: number | undefined;
    recorder.start(chunkIntervalMs);

    let clip: Promise<MicrophoneClip> | undefined;
    return {
      mimeType,
      stop() {
        clip ??= (async () => {
          endedAt = performance.now();
          if (recorder.state !== 'inactive') recorder.stop();
          await stopped;
          release();
          return {
            blob: new Blob(chunks, { type: mimeType }),
            mimeType,
            durationMs: Math.round(endedAt - startedAt),
          };
        })();
        return clip;
      },
      cancel() {
        if (cancelled) return;
        cancelled = true;
        chunks.length = 0;
        if (recorder.state !== 'inactive') recorder.stop();
        release();
      },
    };
  } catch (error) {
    release();
    throw startError(error);
  }
};
