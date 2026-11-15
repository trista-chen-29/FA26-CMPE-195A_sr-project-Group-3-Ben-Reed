// What the student sees: detected tasks stay suggestions until they add one, so
// a wrong detection costs a click rather than a false entry in their list.
import {
  TaskSuggestion,
  TaskSuggestions,
  type Task,
} from '../shared/contracts';
import { resolveDeadline } from './dates';
import type { Candidate } from './extract';
import { coveredBy, sameDeadline, sameTask } from './merge';

// Upper bound on suggestions shown at once (#8), so a task-heavy or noisy
// lecture can't bury the list. Anything past it is counted, not shown.
export const MAX_SUGGESTIONS = 25;

export type Suggestion = TaskSuggestion;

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
  // Everything found and not yet answered, in spoken order. `items` is the
  // part of it that fits under MAX_SUGGESTIONS, so a Dismiss can make room.
  found: Suggestion[];
  // Titles already answered, so a later pass doesn't bring them back.
  answered: string[];
  // Added before the recording could be saved.
  accepted: Task[];
  // Found but not shown because of MAX_SUGGESTIONS.
  overflow: number;
};

export const emptySession = (phase: SuggestionPhase): SuggestionSession => ({
  phase,
  items: [],
  found: [],
  answered: [],
  accepted: [],
  overflow: 0,
});

// What is saved with the recording. Phase and pending adds are not: a pass
// interrupted by quitting isn't resumed, and unsaved adds stay unsaved.
// Kept within the contract: suggestions are saved with the transcript, and
// one odd model answer or an oversized list must not make that save fail.
export const MAX_SAVED_SUGGESTIONS = 500;
const answeredTitle = TaskSuggestions.shape.answered.element;
export const savedForm = (session: SuggestionSession): TaskSuggestions => ({
  pending: session.found
    .filter((item) => TaskSuggestion.safeParse(item).success)
    .slice(0, MAX_SAVED_SUGGESTIONS),
  answered: session.answered
    .filter((title) => answeredTitle.safeParse(title).success)
    .slice(-MAX_SAVED_SUGGESTIONS),
});

export const restoredSession = (saved: TaskSuggestions): SuggestionSession =>
  shownFrom(
    { ...emptySession('idle'), answered: saved.answered },
    saved.pending,
  );

// The recording's calendar day, in the time zone it was recorded in.
export function recordingDay(startedAt: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(startedAt);
}

const shownFrom = (
  session: SuggestionSession,
  found: Suggestion[],
): SuggestionSession => {
  const items = capped(found);
  return { ...session, found, items, overflow: found.length - items.length };
};

// Which suggestions survive the cap. A date makes a task easier to act on, so
// resolved deadlines rank first, then tasks with an unresolved due phrase
// ("next class"), then the rest; ties go to whichever was said first. Kept
// items stay in spoken order so the list still reads like the lecture.
function capped(items: Suggestion[]): Suggestion[] {
  if (items.length <= MAX_SUGGESTIONS) return items;
  const rank = ({ due, deadline }: Suggestion) => (deadline ? 0 : due ? 1 : 2);
  const kept = new Set(
    items
      .map((item, index) => ({ item, index }))
      .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
      .slice(0, MAX_SUGGESTIONS)
      .map(({ item }) => item),
  );
  return items.filter((item) => kept.has(item));
}

// `saved` are the recording's tasks, manual ones included. They are never
// changed here and never count toward the cap; they only stop a suggestion
// that repeats one of them. Their parsed deadlines take part, so a saved
// "Homework due Friday" doesn't hide "Homework due next Friday".
export function withFound(
  session: SuggestionSession,
  found: Candidate[],
  day: string,
  newId: () => string = () => crypto.randomUUID(),
  saved: readonly Task[] = [],
): SuggestionSession {
  // sameTask isn't transitive, so two new tasks can both match one old
  // suggestion. Only the first keeps its id: ids are keys in storage and UI.
  const used = new Set<string>();
  const items = found
    .filter(({ title }) => !session.answered.some((t) => coveredBy(title, t)))
    .map(({ title, due }) => {
      const existing = session.found.find(
        (item) => !used.has(item.id) && sameTask(item.title, title),
      );
      if (existing) used.add(existing.id);
      return {
        id: existing?.id ?? newId(),
        title,
        due,
        deadline: resolveDeadline(due, day),
      };
    })
    .filter(
      (item) =>
        !saved.some(
          (task) =>
            sameTask(task.title, item.title) &&
            sameDeadline(task.deadline, item.deadline),
        ),
    );
  return shownFrom(session, items);
}

export const dismissed = (
  session: SuggestionSession,
  id: string,
): SuggestionSession => {
  const item = session.items.find((candidate) => candidate.id === id);
  if (!item) return session;
  return shownFrom(
    { ...session, answered: [...session.answered, item.title] },
    session.found.filter((candidate) => candidate.id !== id),
  );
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
