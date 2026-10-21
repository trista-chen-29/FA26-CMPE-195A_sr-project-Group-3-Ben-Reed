// Turns a recorded clip into Whisper input: mono Float32 PCM at 16 kHz.
//
// decodeAudioData on a 16 kHz OfflineAudioContext decodes and resamples (with
// the browser's band-limited resampler, not linear interpolation). Rendering
// into a one-channel context then down-mixes using the Web Audio "speakers"
// rules: stereo becomes (L + R) / 2. An offline context never opens an audio
// output device.
import { WHISPER_SAMPLE_RATE } from '../shared/contracts';
import { TranscriptionError } from '../transcription/protocol';

export async function decodeForWhisper(blob: Blob): Promise<Float32Array> {
  const bytes = await blob.arrayBuffer();
  if (!bytes.byteLength) throw new TranscriptionError('invalid-audio');

  let decoded: AudioBuffer;
  try {
    decoded = await new OfflineAudioContext(
      1,
      1,
      WHISPER_SAMPLE_RATE,
    ).decodeAudioData(bytes);
  } catch {
    throw new TranscriptionError('invalid-audio');
  }
  if (!decoded.length) throw new TranscriptionError('invalid-audio');
  if (decoded.numberOfChannels === 1) return decoded.getChannelData(0);

  const mono = new OfflineAudioContext(1, decoded.length, WHISPER_SAMPLE_RATE);
  const source = mono.createBufferSource();
  source.buffer = decoded;
  source.connect(mono.destination);
  source.start();
  return (await mono.startRendering()).getChannelData(0);
}
