import { expect, it } from 'vitest';
import {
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
