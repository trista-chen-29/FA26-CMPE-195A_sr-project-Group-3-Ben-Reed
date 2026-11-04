// Combines repeated mentions into one task without merging similar ones:
// "Quiz" and "Quiz on recursion" are the same; chapter 1 and chapter 10 aren't.
import { wordsOf, type Candidate } from './extract';

const ignored = new Set(
  'a an the on for of to in and your my due read reading review do complete finish submit turn hand study'.split(
    ' ',
  ),
);
const key = (title: string) =>
  new Set(wordsOf(title).filter((word) => !ignored.has(word)));

export function sameTask(a: string, b: string): boolean {
  const left = key(a);
  const right = key(b);
  const numbers = (set: Set<string>) =>
    [...set]
      .filter((word) => /^\d+$/.test(word))
      .sort()
      .join();
  if (numbers(left) !== numbers(right)) return false;
  const [small, large] =
    left.size <= right.size ? [left, right] : [right, left];
  return small.size > 0 && [...small].every((word) => large.has(word));
}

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
