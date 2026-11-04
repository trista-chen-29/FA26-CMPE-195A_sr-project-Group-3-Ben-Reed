import { describe, expect, it } from 'vitest';
import { lectureFixtures, type Trait } from './lecture-fixtures';

const text = (segments: string[]) => segments.join(' ');
const splits = ['dev', 'holdout'] as const;

describe('lecture fixtures', () => {
  it('have unique ids and non-empty segments', () => {
    const ids = lectureFixtures.map((fixture) => fixture.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const fixture of lectureFixtures) {
      expect(fixture.segments.length).toBeGreaterThan(0);
      expect(fixture.traits.length).toBeGreaterThan(0);
    }
  });

  it.each(lectureFixtures.flatMap((f) => f.tasks.map((t) => [f, t] as const)))(
    '%o labels a task the transcript supports',
    (fixture, task) => {
      const spoken = task.from.map((i) => fixture.segments[i]);
      expect(spoken.every(Boolean)).toBe(true);
      // Labels come from the words actually spoken in the cited segments.
      expect(text(spoken)).toMatch(task.title);
      if (task.spokenDue)
        expect(text(fixture.segments)).toMatch(task.spokenDue);
      for (const date of task.dates)
        expect(new Date(`${date}T00:00:00Z`).toISOString()).toContain(date);
      if (task.time) expect(task.time).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
    },
  );

  it('mark traps as having no tasks', () => {
    for (const fixture of lectureFixtures) {
      const isTrap = fixture.traits.some(
        (trait) => trait.startsWith('trap-') || trait === 'lecture-only',
      );
      if (isTrap) expect(fixture.tasks, fixture.id).toEqual([]);
      else expect(fixture.tasks.length, fixture.id).toBeGreaterThan(0);
    }
  });

  it.each(splits)('%s covers the cases issue #8 asks for', (split) => {
    const fixtures = lectureFixtures.filter((f) => f.split === split);
    const kinds = new Set(fixtures.flatMap((f) => f.tasks.map((t) => t.kind)));
    for (const kind of ['assignment', 'reading', 'exam'] as const)
      expect(kinds).toContain(kind);

    const traits = new Set<Trait>(fixtures.flatMap((f) => f.traits));
    for (const trait of [
      'relative-date',
      'absolute-date',
      'time',
      'correction',
      'similar-tasks',
      'asr-error',
      'buried-in-lecture',
      'trap-topic-word',
      'trap-hypothetical',
      'trap-past-event',
      'trap-no-work',
      'lecture-only',
    ] as const)
      expect(traits, trait).toContain(trait);

    // Enough of each so neither recall nor false positives dominate the score.
    const withTasks = fixtures.filter((f) => f.tasks.length > 0).length;
    expect(withTasks).toBeGreaterThanOrEqual(fixtures.length * 0.4);
    expect(withTasks).toBeLessThanOrEqual(fixtures.length * 0.65);
  });
});
