import { describe, expect, it } from 'vitest';
import { suggestRecordingTitle } from './title-suggestion';

describe('recording title suggestions', () => {
  it('uses an announced topic after a greeting', () => {
    expect(
      suggestRecordingTitle(
        'Good morning, class. Today we will discuss binary search and sorted arrays. Read chapter three.',
      ),
    ).toBe('Binary search and sorted arrays');
  });

  it('uses a substantive opening when no topic is announced', () => {
    expect(
      suggestRecordingTitle(
        'Welcome back! A stack stores values in last in first out order.',
      ),
    ).toBe('A stack stores values in last in first out order');
  });

  it.each(['Binary search', 'Photosynthesis'])(
    'retains a short announced topic: %s',
    (topic) => {
      expect(suggestRecordingTitle(`Today we will discuss ${topic}.`)).toBe(
        topic,
      );
    },
  );

  it('does not strip a greeting from the beginning of a technical word', () => {
    expect(
      suggestRecordingTitle(
        'Higher order functions take functions as arguments.',
      ),
    ).toBe('Higher order functions take functions as arguments');
  });

  it.each([
    '',
    '   ',
    '[Music] (silence) *coughs*',
    'Hello class.',
    'Thank you for watching.',
    '123 ... !!!',
  ])('keeps the fallback for unusable text: %s', (text) => {
    expect(suggestRecordingTitle(text)).toBeNull();
  });

  it('bounds titles at a word boundary and retains technical terms', () => {
    const title = suggestRecordingTitle(
      'We will discuss HTTP/2 connections and TCP/IP packet routing with congestion control algorithms and server-side queues.',
    );
    expect(title).toBe(
      'HTTP/2 connections and TCP/IP packet routing with congestion control algorithms',
    );
    expect(title?.length).toBeLessThanOrEqual(80);
  });

  it('does not let a topic late in a long lecture dominate the opening', () => {
    expect(
      suggestRecordingTitle(
        'Linear search checks each value. ' +
          'An example follows. '.repeat(1000) +
          'Today we will discuss another topic.',
      ),
    ).toBe('Linear search checks each value');
  });
});
