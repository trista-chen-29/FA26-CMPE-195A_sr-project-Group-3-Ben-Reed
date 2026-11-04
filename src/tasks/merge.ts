// Combines repeated mentions into one task without merging similar ones:
// "Quiz" and "Quiz on recursion" are the same; chapter 1 and chapter 10 aren't.
import type { Deadline } from '../shared/contracts';
import { wordsOf, type Candidate } from './extract';

const ignored = new Set(
  'a an the on for of to in and your my due read reading review do complete finish submit turn hand study'.split(
    ' ',
  ),
);
const key = (title: string) =>
  new Set(wordsOf(title).filter((word) => !ignored.has(word)));

// Verbs that name different work on the same material: reading chapter 3 and
// submitting a chapter 3 summary are two tasks (#8). Generic verbs such as
// "do", "complete" and "finish" are left out so they still match any of these.
const actions: Record<string, string> = {
  read: 'read',
  reading: 'read',
  skim: 'read',
  study: 'study',
  studying: 'study',
  review: 'study',
  submit: 'submit',
  turn: 'submit',
  hand: 'submit',
  upload: 'submit',
};
const actionsOf = (title: string) =>
  new Set(wordsOf(title).flatMap((word) => actions[word] ?? []));

export function sameTask(a: string, b: string): boolean {
  const left = key(a);
  const right = key(b);
  const numbers = (set: Set<string>) =>
    [...set]
      .filter((word) => /^\d+$/.test(word))
      .sort()
      .join();
  if (numbers(left) !== numbers(right)) return false;
  // A title without a specific verb ("Midterm") is a repeat of one that has
  // one ("Study for the midterm"); two different verbs are not.
  const leftActions = actionsOf(a);
  const rightActions = actionsOf(b);
  if (
    leftActions.size &&
    rightActions.size &&
    ![...leftActions].some((action) => rightActions.has(action))
  )
    return false;
  const [small, large] =
    left.size <= right.size ? [left, right] : [right, left];
  return small.size > 0 && [...small].every((word) => large.has(word));
}

// Whether `title` adds nothing to `earlier`: the same task, said no more
// specifically. Dismissing the vague "Quiz" must not hide a later "Quiz on
// recursion", which may be the real task.
export const coveredBy = (title: string, earlier: string) =>
  sameTask(title, earlier) && key(title).size <= key(earlier).size;

// Once dates are parsed, the same title due on different days is different
// work, like this week's and next week's homework. An unknown date matches
// anything, so a reminder that leaves out the date still collapses. The time
// is ignored: "Friday" and "Friday at 11:59" are one deadline said twice.
export const sameDeadline = (a: Deadline | null, b: Deadline | null) =>
  !a || !b || a.date === b.date;

// A later mention's due phrase wins, so spoken corrections update the task.
export function mergeCandidate(
  tasks: Candidate[],
  next: Candidate,
): Candidate[] {
  const index = tasks.findIndex((task) => sameTask(task.title, next.title));
  if (index < 0) return [...tasks, next];
  return tasks.map((task, i) =>
    i === index ? { ...task, due: next.due ?? task.due } : task,
  );
}
