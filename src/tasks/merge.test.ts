import { describe, expect, it } from 'vitest';
import { mergeCandidate, sameTask } from './merge';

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
