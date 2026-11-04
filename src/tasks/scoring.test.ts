import { expect, it } from 'vitest';
import type { LectureFixture } from './lecture-fixtures';
import { scoreFixture, summarize } from './scoring';

const withTask: LectureFixture = {
  id: 'task',
  split: 'dev',
  traits: ['relative-date'],
  segments: ['Homework 4 is due Friday.'],
  tasks: [
    {
      title: /homework/i,
      kind: 'assignment',
      spokenDue: /friday/i,
      dates: ['2026-10-09'],
      from: [0],
    },
    {
      title: /optional/i,
      kind: 'study',
      spokenDue: null,
      dates: [],
      from: [0],
      optional: true,
    },
  ],
};
const trap: LectureFixture = {
  id: 'trap',
  split: 'dev',
  traits: ['lecture-only'],
  segments: ['Trees are nice.'],
  tasks: [],
};

it('credits a found task with the right date and ignores optional ones', () => {
  const outcome = scoreFixture(withTask, [
    { title: 'Homework 4', due: 'Friday' },
  ]);
  expect(outcome).toMatchObject({
    required: 1,
    found: 1,
    dueRight: 1,
    dateRight: 1,
    falseTasks: [],
  });
});

it('reports misses, wrong dates and false tasks', () => {
  expect(scoreFixture(withTask, []).problems[0]).toContain('missed');
  expect(
    scoreFixture(withTask, [{ title: 'Homework', due: 'Monday' }]).dateRight,
  ).toBe(0);
  expect(
    scoreFixture(trap, [{ title: 'Trees', due: null }]).falseTasks,
  ).toEqual(['Trees']);
});

it('summarizes across fixtures', () => {
  const summary = summarize(
    [withTask, trap],
    [
      scoreFixture(withTask, [{ title: 'Homework 4', due: 'Friday' }]),
      scoreFixture(trap, [{ title: 'Trees', due: null }]),
    ],
  );
  expect(summary).toMatchObject({
    found: '1/1',
    dateRight: '1/1',
    falseTasks: 1,
    cleanNoTask: '0/1',
  });
});
