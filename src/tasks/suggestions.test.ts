import { describe, expect, it } from 'vitest';
import type { Task } from '../shared/contracts';
import {
  MAX_SUGGESTIONS,
  dismissed,
  emptySession,
  recordingDay,
  taskFrom,
  withFound,
} from './suggestions';

const day = '2026-10-06';
let next = 0;
const newId = () => `suggestion-${++next}`;

it('resolves deadlines on the recording day', () => {
  const session = withFound(
    emptySession('listening'),
    [{ title: 'Quiz', due: 'Friday at noon' }],
    day,
    newId,
  );
  expect(session.items[0].deadline).toEqual({
    date: '2026-10-09',
    time: '12:00',
  });
  expect(session.phase).toBe('listening');
});

it('keeps a suggestion stable as its date changes', () => {
  const first = withFound(
    emptySession('listening'),
    [{ title: 'Quiz', due: 'Monday' }],
    day,
    newId,
  );
  const second = withFound(
    first,
    [{ title: 'Quiz on recursion', due: 'Wednesday' }],
    day,
    newId,
  );
  expect(second.items).toHaveLength(1);
  expect(second.items[0].id).toBe(first.items[0].id);
  expect(second.items[0].deadline?.date).toBe('2026-10-07');
});

it('does not bring back an answered suggestion', () => {
  const session = withFound(
    emptySession('listening'),
    [{ title: 'Quiz', due: null }],
    day,
    newId,
  );
  const answered = dismissed(session, session.items[0].id);
  expect(answered.items).toEqual([]);
  expect(
    withFound(answered, [{ title: 'Quiz', due: 'Friday' }], day, newId).items,
  ).toEqual([]);
});

it('still suggests a more specific task after a generic one is dismissed', () => {
  const session = withFound(
    emptySession('listening'),
    [{ title: 'Quiz', due: null }],
    day,
    newId,
  );
  const answered = dismissed(session, session.items[0].id);
  const later = withFound(
    answered,
    [{ title: 'Quiz on recursion', due: 'Friday' }],
    day,
    newId,
  );
  expect(later.items.map(({ title }) => title)).toEqual(['Quiz on recursion']);
});

it('does not bring back a vaguer repeat of a dismissed task', () => {
  const session = withFound(
    emptySession('listening'),
    [{ title: 'Quiz on recursion', due: null }],
    day,
    newId,
  );
  const answered = dismissed(session, session.items[0].id);
  expect(
    withFound(answered, [{ title: 'Quiz', due: null }], day, newId).items,
  ).toEqual([]);
});

it('ignores dismissing something already gone', () => {
  const session = emptySession('idle');
  expect(dismissed(session, 'missing')).toBe(session);
});

it('makes a saved task, keeping an undated phrase in the title', () => {
  expect(
    taskFrom({
      id: 'task-id-0001',
      title: 'Read chapter 3',
      due: 'next class',
      deadline: null,
    }),
  ).toEqual({
    id: 'task-id-0001',
    title: 'Read chapter 3 (next class)',
    deadline: null,
    completed: false,
    origin: 'extracted',
  });
  expect(
    taskFrom({
      id: 'task-id-0002',
      title: 'Quiz',
      due: 'Friday',
      deadline: { date: '2026-10-09', time: null },
    }).title,
  ).toBe('Quiz');
});

it('uses the day in the recording time zone', () => {
  const lateEvening = Date.UTC(2026, 9, 7, 3); // 8 PM Oct 6 in Los Angeles
  expect(recordingDay(lateEvening, 'America/Los_Angeles')).toBe('2026-10-06');
  expect(recordingDay(lateEvening, 'UTC')).toBe('2026-10-07');
});

describe('the suggestion cap', () => {
  // Distinct numbered tasks, so nothing merges and only the cap applies.
  const homework = (count: number, due: (n: number) => string | null) =>
    Array.from({ length: count }, (_, i) => ({
      title: `Homework ${i + 1}`,
      due: due(i + 1),
    }));

  it('shows everything up to the cap', () => {
    const session = withFound(
      emptySession('idle'),
      homework(MAX_SUGGESTIONS, () => null),
      day,
      newId,
    );
    expect(session.items).toHaveLength(MAX_SUGGESTIONS);
    expect(session.overflow).toBe(0);
  });

  it('counts what it leaves out and prefers dated tasks', () => {
    // Homework 1-10 have no date; 11-30 are due Friday.
    const session = withFound(
      emptySession('idle'),
      homework(30, (n) => (n > 10 ? 'Friday' : null)),
      day,
      newId,
    );
    expect(session.items).toHaveLength(25);
    expect(session.overflow).toBe(5);
    const titles = session.items.map(({ title }) => title);
    // All 20 dated tasks, then the first 5 undated ones, in spoken order.
    expect(titles.slice(0, 5)).toEqual([
      'Homework 1',
      'Homework 2',
      'Homework 3',
      'Homework 4',
      'Homework 5',
    ]);
    expect(titles).toContain('Homework 30');
    expect(titles).not.toContain('Homework 6');
  });

  it('ranks an undated due phrase above no due phrase', () => {
    const found = [
      ...homework(MAX_SUGGESTIONS, () => null),
      { title: 'Lab 7', due: 'next class' },
    ];
    const session = withFound(emptySession('idle'), found, day, newId);
    expect(session.items.map(({ title }) => title)).toContain('Lab 7');
    expect(session.overflow).toBe(1);
  });

  it('never touches tasks already added or saved', () => {
    const accepted: Task = {
      id: 'task-added-0001',
      title: 'Essay outline',
      deadline: null,
      completed: false,
      origin: 'extracted',
    };
    const start = { ...emptySession('idle'), accepted: [accepted] };
    const session = withFound(
      start,
      homework(40, () => null),
      day,
      newId,
    );
    expect(session.accepted).toEqual([accepted]);
    expect(session.items).toHaveLength(MAX_SUGGESTIONS);
  });
});

describe('saved tasks', () => {
  const saved = (title: string, date: string | null): Task => ({
    id: 'task-saved-0001',
    title,
    deadline: date ? { date, time: null } : null,
    completed: false,
    origin: 'manual',
  });

  it('hides a suggestion that repeats a saved task', () => {
    const session = withFound(
      emptySession('idle'),
      [{ title: 'Quiz on recursion', due: 'Friday' }],
      day,
      newId,
      [saved('Quiz', '2026-10-09')],
    );
    expect(session.items).toEqual([]);
  });

  it('keeps the same title due on a different day', () => {
    const session = withFound(
      emptySession('idle'),
      [{ title: 'Homework', due: 'next Friday' }],
      day,
      newId,
      [saved('Homework', '2026-10-09')],
    );
    expect(session.items.map(({ title }) => title)).toEqual(['Homework']);
  });

  it('keeps different work on the same chapter', () => {
    const session = withFound(
      emptySession('idle'),
      [{ title: 'Submit chapter 3 summary', due: null }],
      day,
      newId,
      [saved('Read chapter 3', null)],
    );
    expect(session.items).toHaveLength(1);
  });
});
