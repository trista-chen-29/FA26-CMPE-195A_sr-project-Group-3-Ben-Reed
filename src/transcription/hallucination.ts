// Text-side guards against Whisper inventing words. They back up the
// audio-side speech gate (src/audio/segmenter.ts), which catches most noise
// before it reaches the model.
import { speechMsBetween, type SpeechMap } from '../audio/segmenter';
import type { TranscriptSegment } from '../shared/contracts';

// Whisper marks non-speech as "[BLANK_AUDIO]", "(music)", "*coughs*" and
// similar; those are never part of a transcript.
export function cleanCaption(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s.,!?;:-]+$/, '');
}

// Decoding loops ("That's it. That's it. That's it. …") repeat a few words
// many times. Few distinct word trigrams relative to their count means a
// loop, the same idea as Whisper's compression-ratio check.
export function isRepetitive(text: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  if (words.length < 8) return false;
  const trigrams = new Set<string>();
  for (let i = 0; i + 2 < words.length; i++)
    trigrams.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  return trigrams.size / (words.length - 2) < 0.5;
}

// What Whisper says about noise. Real speakers say these too, so they are
// dropped only when the audio held little speech.
const stockPhrases = new Set([
  'you',
  'the',
  'a',
  'i',
  'so',
  'and',
  'oh',
  'um',
  'uh',
  'okay',
  'bye',
  'thank you',
  'thank you very much',
  'thank you so much',
  'thanks',
  'thanks for watching',
  'thank you for watching',
  'please subscribe',
]);
const weakSpeechMs = 1_000;

export function isStockPhrase(text: string): boolean {
  const phrases = text
    .toLowerCase()
    .split(/[.!?,]+/)
    .map((part) => part.replace(/[^\p{L}\p{N}' ]/gu, '').trim())
    .filter(Boolean);
  return (
    phrases.length > 0 && phrases.every((phrase) => stockPhrases.has(phrase))
  );
}

// Returns the text to show for audio that contained `speechMs` of speech, or
// '' when it is almost certainly invented.
export function filterCaption(text: string, speechMs: number): string {
  const cleaned = cleanCaption(text);
  if (!cleaned || isRepetitive(cleaned)) return '';
  if (speechMs < weakSpeechMs && isStockPhrase(cleaned)) return '';
  return cleaned;
}

// Whisper's chunk timestamps are approximate; look slightly beyond them.
const timestampSlackMs = 200;

// Drops full-pass chunks whose time range held too little speech (invented
// from noise), then applies the text guards to the rest.
export function filterSegments(
  segments: TranscriptSegment[],
  map: SpeechMap,
  minSpeechMs: number,
): TranscriptSegment[] {
  return segments.flatMap((segment) => {
    const speechMs = speechMsBetween(
      map,
      segment.startMs - timestampSlackMs,
      segment.endMs + timestampSlackMs,
    );
    if (speechMs < minSpeechMs) return [];
    const text = filterCaption(segment.text, speechMs);
    return text ? [{ ...segment, text }] : [];
  });
}
