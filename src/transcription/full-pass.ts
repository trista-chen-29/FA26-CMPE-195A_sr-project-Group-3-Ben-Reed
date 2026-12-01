// The transcript after Stop, made a speech slice at a time (see speechSlices).
import { speechSlices, type SpeechMap } from '../audio/segmenter';
import {
  WHISPER_SAMPLE_RATE,
  type TranscriptSegment,
  type TranscriptionResult,
} from '../shared/contracts';
import type { WhisperModelClient } from './model-controller';

const msAt = (sample: number) =>
  Math.round((sample / WHISPER_SAMPLE_RATE) * 1000);

// Null when no slice holds enough speech to transcribe.
export async function transcribeSlices(
  whisper: Pick<WhisperModelClient, 'transcribe'>,
  samples: Float32Array,
  map: SpeechMap,
): Promise<TranscriptionResult | null> {
  let last: TranscriptionResult | null = null;
  const segments: TranscriptSegment[] = [];
  for (const { start, end } of speechSlices(samples, map)) {
    // A copy, since the client hands what it sends over to the worker. Each
    // slice comes back as one segment: the slice already places it in time.
    last = await whisper.transcribe(samples.slice(start, end), {
      timestamps: false,
    });
    for (const segment of last.segments) {
      const startMs = segment.startMs + msAt(start);
      const endMs = Math.min(segment.endMs + msAt(start), msAt(end));
      // Text Whisper places past the audio it was given didn't come from that
      // audio, and the speech filter would judge it by the next slice's speech.
      if (startMs >= endMs) continue;
      segments.push({ ...segment, seq: segments.length, startMs, endMs });
    }
  }
  return last && { ...last, segments };
}
