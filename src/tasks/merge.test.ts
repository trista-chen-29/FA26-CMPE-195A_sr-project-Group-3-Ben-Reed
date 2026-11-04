import { describe, expect, it } from 'vitest';
import { coveredBy, mergeCandidate, sameDeadline, sameTask } from './merge';

describe('sameTask', () => {
  it('collapses repeats and looser wordings', () => {
    expect(sameTask('Quiz', 'Quiz on recursion')).toBe(true);
    expect(sameTask('Problem set 2', 'problem set two')).toBe(true);
    expect(sameTask('Read chapter 3', 'Chapter 3')).toBe(true);
  });

  it('keeps different work apart', () => {
    expect(sameTask('Chapter 1', 'Chapter 10')).toBe(false);
    expect(sameTask('Problem set 5', 'Problem set 6')).toBe(false);
    expect(sameTask('Quiz', 'Essay')).toBe(false);
    expect(sameTask('Chapter 3', 'Chapter')).toBe(false);
  });

  it('keeps different actions on the same material apart', () => {
    expect(sameTask('Read chapter 3', 'Submit chapter 3 summary')).toBe(false);
    expect(sameTask('Read chapter 3', 'Review chapter 3')).toBe(false);
    expect(sameTask('Turn in lab 2', 'Read lab 2')).toBe(false);
  });

  it('treats synonyms of one action as the same task', () => {
    expect(sameTask('Study for the midterm', 'Review for the midterm')).toBe(
      true,
    );
    expect(sameTask('Submit homework 4', 'Turn in homework 4')).toBe(true);
    expect(sameTask('Study for the midterm', 'Midterm')).toBe(true);
  });
});

describe('coveredBy', () => {
  it('covers a repeat that is no more specific', () => {
    expect(coveredBy('Quiz', 'Quiz')).toBe(true);
    expect(coveredBy('Quiz', 'Quiz on recursion')).toBe(true);
  });

  it('does not cover a more specific or different task', () => {
    expect(coveredBy('Quiz on recursion', 'Quiz')).toBe(false);
    expect(coveredBy('Chapter 10', 'Chapter 1')).toBe(false);
  });
});

describe('sameDeadline', () => {
  const friday = { date: '2026-10-09', time: null };
  const nextFriday = { date: '2026-10-16', time: null };

  it('matches when either date is unknown', () => {
    expect(sameDeadline(friday, null)).toBe(true);
    expect(sameDeadline(null, null)).toBe(true);
  });

  it('compares the day and ignores the time', () => {
    expect(sameDeadline(friday, { date: '2026-10-09', time: '23:59' })).toBe(
      true,
    );
    expect(sameDeadline(friday, nextFriday)).toBe(false);
  });
});

describe('mergeCandidate', () => {
  it('adds new tasks', () => {
    expect(
      mergeCandidate([{ title: 'Quiz', due: 'Friday' }], {
        title: 'Essay',
        due: null,
      }),
    ).toHaveLength(2);
  });

  it('lets a later due date correct an earlier one', () => {
    expect(
      mergeCandidate([{ title: 'Quiz', due: 'Monday' }], {
        title: 'Quiz on recursion',
        due: 'Wednesday',
      }),
    ).toEqual([{ title: 'Quiz', due: 'Wednesday' }]);
  });

  it('keeps a known date when a repeat has none', () => {
    expect(
      mergeCandidate([{ title: 'Quiz', due: 'Monday' }], {
        title: 'Quiz',
        due: null,
      }),
    ).toEqual([{ title: 'Quiz', due: 'Monday' }]);
  });
});
