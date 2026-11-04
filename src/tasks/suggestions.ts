// What the student sees: detected tasks stay suggestions until they add one, so
// a wrong detection costs a click rather than a false entry in their list.
import type { Deadline, Task } from '../shared/contracts';
import { resolveDeadline } from './dates';
import type { Candidate } from './extract';
import { sameTask } from './merge';

export type Suggestion = {
  id: string;
  title: string;
  due: string | null; // as spoken
  deadline: Deadline | null;
};

export type SuggestionPhase =
  | 'idle'
  | 'loading'
  | 'listening'
  | 'waiting' // this device runs the model only after Stop
  | 'finding'
  | 'unavailable';

export type SuggestionSession = {
  phase: SuggestionPhase;
  items: Suggestion[];
  // Titles already answered, so a later pass doesn't bring them back.
  answered: string[];
  // Added before the recording could be saved.
  accepted: Task[];
};

export const emptySession = (phase: SuggestionPhase): SuggestionSession => ({
  phase,
  items: [],
  answered: [],
  accepted: [],
});

// The recording's calendar day, in the time zone it was recorded in.
export function recordingDay(startedAt: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(startedAt);
}

export function withFound(
  session: SuggestionSession,
  found: Candidate[],
  day: string,
  newId: () => string = () => crypto.randomUUID(),
): SuggestionSession {
  const items = found
    .filter(({ title }) => !session.answered.some((t) => sameTask(t, title)))
    .map(({ title, due }) => {
      const existing = session.items.find((item) =>
        sameTask(item.title, title),
      );
      return {
        id: existing?.id ?? newId(),
        title,
        due,
        deadline: resolveDeadline(due, day),
      };
    });
  return { ...session, items };
}

export const dismissed = (
  session: SuggestionSession,
  id: string,
): SuggestionSession => {
  const item = session.items.find((candidate) => candidate.id === id);
  if (!item) return session;
  return {
    ...session,
    items: session.items.filter((candidate) => candidate.id !== id),
    answered: [...session.answered, item.title],
  };
};

// A due phrase with no calendar date, like "next class", stays in the title so
// the student still sees it.
export function taskFrom(suggestion: Suggestion): Task {
  return {
    id: suggestion.id,
    title:
      suggestion.due && !suggestion.deadline
        ? `${suggestion.title} (${suggestion.due})`
        : suggestion.title,
    deadline: suggestion.deadline,
    completed: false,
    origin: 'extracted',
  };
}
