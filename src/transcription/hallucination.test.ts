import { expect, it } from 'vitest';
import type { SpeechMap } from '../audio/segmenter';
import {
  cleanCaption,
  filterCaption,
  filterSegments,
  isRepetitive,
  isStockPhrase,
} from './hallucination';

it('cleans Whisper non-speech markers out of captions', () => {
  expect(cleanCaption(' [BLANK_AUDIO] ')).toBe('');
  expect(cleanCaption('(music) Hello  *coughs* there.')).toBe('Hello there.');
  expect(cleanCaption(' . ')).toBe('');
});

it('detects decoding loops but not ordinary sentences', () => {
  expect(
    isRepetitive(
      "I'm not sure if I'm going to go to the water. ".repeat(6).trim(),
    ),
  ).toBe(true);
  expect(
    isRepetitive("So, that's it. That's it. That's it. That's it. That's it."),
  ).toBe(true);
  expect(
    isRepetitive(
      'A linear search checks every element one at a time, while binary search halves a sorted list.',
    ),
  ).toBe(false);
  // Too short to judge.
  expect(isRepetitive('Yes yes yes.')).toBe(false);
});

it('recognizes the phrases Whisper invents for noise', () => {
  for (const text of [
    'Thank you.',
    'You',
    ' the',
    'Thank you. Bye.',
    'Thanks for watching!',
  ])
    expect(isStockPhrase(text)).toBe(true);
  expect(isStockPhrase('Thank you for coming to class today.')).toBe(false);
  expect(isStockPhrase('Read chapter three.')).toBe(false);
  expect(isStockPhrase('')).toBe(false);
});

it('drops stock phrases only when the audio held little speech', () => {
  expect(filterCaption('Thank you.', 400)).toBe('');
  // A professor clearly saying it is kept.
  expect(filterCaption('Thank you.', 1500)).toBe('Thank you.');
  expect(filterCaption('Please read chapter three.', 400)).toBe(
    'Please read chapter three.',
  );
});

it('drops loops regardless of how much speech there was', () => {
  expect(filterCaption("That's it. ".repeat(8), 5000)).toBe('');
  expect(filterCaption('[BLANK_AUDIO] Due Monday.', 2000)).toBe('Due Monday.');
});

it('drops full-pass chunks with no speech under them', () => {
  // 30 ms frames: speech from 1.5 s to 3.0 s only.
  const frames = new Float32Array(200).map((_, frame) =>
    frame >= 50 && frame < 100 ? 0.1 : 0.01,
  );
  const map: SpeechMap = { frames, threshold: 0.03, frameMs: 30 };
  const segment = (startMs: number, endMs: number, text: string) => ({
    seq: 0,
    startMs,
    endMs,
    text,
  });
  expect(
    filterSegments(
      [
        segment(0, 1200, 'Thank you.'),
        segment(1500, 3000, ' Hello class. '),
        segment(3500, 6000, 'So, we are going to be in the water.'),
      ],
      map,
      250,
    ),
  ).toEqual([segment(1500, 3000, 'Hello class.')]);
});
