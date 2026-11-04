import { describe, expect, it } from 'vitest';
import { findDuePhrases, resolveDeadline } from './dates';

// A Tuesday.
const today = '2026-10-06';

describe('resolveDeadline', () => {
  it.each([
    ['October 23rd', '2026-10-23', null],
    ['October twenty third at eleven fifty nine PM', '2026-10-23', '23:59'],
    ['Nov 3', '2026-11-03', null],
    ['the 5th of December', '2026-12-05', null],
    ['December 14th at 8 AM', '2026-12-14', '08:00'],
    ['Friday at noon', '2026-10-09', '12:00'],
    ['Tuesday at five', '2026-10-13', '17:00'],
    ['Wednes day', '2026-10-07', null],
    ['this Friday', '2026-10-09', null],
    ['next Thursday', '2026-10-15', null],
    ['next Monday', '2026-10-12', null],
    ['the Friday after', '2026-10-16', null],
    ['a week from today', '2026-10-13', null],
    ['two weeks from Friday', '2026-10-23', null],
    ['tomorrow at four', '2026-10-07', '16:00'],
    ['midnight tonight', '2026-10-06', '23:59'],
  ])('reads %s', (spoken, date, time) => {
    expect(resolveDeadline(spoken, today)).toEqual({ date, time });
  });

  it('rolls a date that has passed into next year', () => {
    expect(resolveDeadline('March 2nd', today)?.date).toBe('2027-03-02');
  });

  it.each(['next class', 'next time', 'soon', ''])(
    'leaves %j without a date',
    (spoken) => expect(resolveDeadline(spoken, today)).toBeNull(),
  );

  it('accepts no phrase at all', () => {
    expect(resolveDeadline(null, today)).toBeNull();
  });
});

describe('findDuePhrases', () => {
  const phrases = (text: string) => findDuePhrases(text).map((p) => p.text);

  it('finds spoken date phrases in order', () => {
    expect(
      phrases(
        'The quiz is Wednesday, and homework is due next Friday at noon.',
      ),
    ).toEqual(['Wednesday', 'next Friday at noon']);
    expect(phrases('For next class, read this.')).toEqual(['next class']);
    expect(phrases('due October 23rd at 11:59 PM')).toEqual([
      'October 23rd at 11:59 PM',
    ]);
  });

  it('finds nothing in plain teaching', () => {
    expect(phrases('Binary search repeatedly halves a sorted list.')).toEqual(
      [],
    );
  });
});
