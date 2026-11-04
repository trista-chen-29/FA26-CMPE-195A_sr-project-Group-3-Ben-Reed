// Scores extracted tasks against labelled fixtures (see lecture-fixtures.ts).
import type { Deadline } from '../shared/contracts';
import { resolveDeadline } from './dates';
import type { Candidate } from './extract';
import type { LectureFixture } from './lecture-fixtures';

export type FixtureOutcome = {
  id: string;
  required: number;
  found: number;
  dueRight: number;
  dateRight: number;
  dated: number;
  falseTasks: string[];
  problems: string[];
};

export const FIXTURE_DAY = '2026-10-06';

const dateMatches = (expected: string[], deadline: Deadline | null) =>
  expected.length
    ? Boolean(deadline && expected.includes(deadline.date))
    : true;

export function scoreFixture(
  fixture: LectureFixture,
  tasks: Candidate[],
): FixtureOutcome {
  const outcome: FixtureOutcome = {
    id: fixture.id,
    required: 0,
    found: 0,
    dueRight: 0,
    dateRight: 0,
    dated: 0,
    falseTasks: [],
    problems: [],
  };
  for (const expected of fixture.tasks) {
    if (expected.optional) continue;
    outcome.required++;
    const hit = tasks.find((task) => expected.title.test(task.title));
    if (!hit) {
      outcome.problems.push(`missed ${expected.title.source}`);
      continue;
    }
    outcome.found++;
    if (!expected.spokenDue || expected.spokenDue.test(hit.due ?? ''))
      outcome.dueRight++;
    else
      outcome.problems.push(`due ${JSON.stringify(hit.due)} for ${hit.title}`);
    if (expected.dates.length) {
      outcome.dated++;
      const deadline = resolveDeadline(hit.due, FIXTURE_DAY);
      if (dateMatches(expected.dates, deadline)) outcome.dateRight++;
      else
        outcome.problems.push(
          `date ${deadline?.date ?? 'none'} from ${JSON.stringify(hit.due)}`,
        );
    }
  }
  outcome.falseTasks = tasks
    .filter((task) => !fixture.tasks.some((t) => t.title.test(task.title)))
    .map((task) => task.title);
  return outcome;
}

export type EvalSummary = {
  found: string;
  foundRate: number;
  dateRight: string;
  dateRate: number;
  dueRight: string;
  falseTasks: number;
  cleanNoTask: string;
  cleanRate: number;
  problems: string[];
};

export function summarize(
  fixtures: LectureFixture[],
  outcomes: FixtureOutcome[],
): EvalSummary {
  const sum = (pick: (outcome: FixtureOutcome) => number) =>
    outcomes.reduce((total, outcome) => total + pick(outcome), 0);
  const noTask = outcomes.filter(
    (_outcome, i) => fixtures[i].tasks.length === 0,
  );
  const clean = noTask.filter((outcome) => !outcome.falseTasks.length).length;
  const rate = (a: number, b: number) => (b ? a / b : 1);
  return {
    found: `${sum((o) => o.found)}/${sum((o) => o.required)}`,
    foundRate: rate(
      sum((o) => o.found),
      sum((o) => o.required),
    ),
    dateRight: `${sum((o) => o.dateRight)}/${sum((o) => o.dated)}`,
    dateRate: rate(
      sum((o) => o.dateRight),
      sum((o) => o.dated),
    ),
    dueRight: `${sum((o) => o.dueRight)}/${sum((o) => o.found)}`,
    falseTasks: sum((o) => o.falseTasks.length),
    cleanNoTask: `${clean}/${noTask.length}`,
    cleanRate: rate(clean, noTask.length),
    problems: outcomes.flatMap((o) => [
      ...o.problems.map((p) => `${o.id}: ${p}`),
      ...o.falseTasks.map((t) => `${o.id}: FALSE ${t}`),
    ]),
  };
}
