import { describe, expect, it } from 'vitest';
import {
  buildMessages,
  focusWindow,
  groundCandidate,
  mayMentionTask,
  parseCandidates,
} from './extract';

describe('mayMentionTask', () => {
  it('ignores everyday words unless they could be a date', () => {
    expect(mayMentionTask('What do you think happens next?')).toBe(false);
    expect(mayMentionTask('It may help to draw this.')).toBe(false);
    expect(mayMentionTask('The armies march north.')).toBe(false);
    expect(mayMentionTask('Quiz results come out May 3.')).toBe(true);
    expect(mayMentionTask('Results come out May 23.')).toBe(true);
    expect(mayMentionTask('Sorry, make that March 10th.')).toBe(true);
    expect(mayMentionTask('It is on March fifth.')).toBe(true);
    expect(mayMentionTask('The essay is do next Friday.')).toBe(true);
  });

  it('passes likely task language', () => {
    expect(mayMentionTask('The mid term is on Wednes day.')).toBe(true);
    expect(mayMentionTask('Please read chapter 3.')).toBe(true);
  });

  it('passes meetings (#8)', () => {
    expect(mayMentionTask('Come meet with me about your topic.')).toBe(true);
    expect(mayMentionTask("I'm in office hours after class.")).toBe(true);
    expect(mayMentionTask('Book an appointment with your advisor.')).toBe(true);
  });

  it('skips plain teaching so the model does not run', () => {
    expect(mayMentionTask('Rotations are constant time operations.')).toBe(
      false,
    );
  });
});

describe('focusWindow', () => {
  it('keeps likely sentences and the one before each', () => {
    expect(
      focusWindow(
        'Trees have roots. Rotations help balance. The quiz is Wednesday. Now an example.',
      ),
    ).toBe('Rotations help balance. The quiz is Wednesday.');
  });

  it('keeps a correction that gives a two-digit date', () => {
    expect(
      focusWindow(
        'The poster is due March 3rd. Sorry, make that March 10th. Now, enzymes.',
      ),
    ).toBe('The poster is due March 3rd. Sorry, make that March 10th.');
  });

  it('is empty when nothing looks like a task', () => {
    expect(focusWindow('Trees have roots. Rotations help balance.')).toBe('');
  });
});

describe('buildMessages', () => {
  it('ends with the transcript and turns thinking off', () => {
    const messages = buildMessages('Read chapter 3.');
    expect(messages[0].role).toBe('system');
    expect(messages.at(-1)).toEqual({
      role: 'user',
      content: 'Read chapter 3. /no_think',
    });
  });
});

describe('parseCandidates', () => {
  it('reads titles and leaves the due phrase to the text', () => {
    expect(parseCandidates('{"tasks":["Quiz"," ","Essay 2"]}')).toEqual([
      { title: 'Quiz', due: null },
      { title: 'Essay 2', due: null },
    ]);
  });

  it('keeps good items beside a stray one', () => {
    expect(
      parseCandidates(
        '{"tasks":[{"title":"Read chapter 12"},{"due":"Friday"}]}',
      ),
    ).toEqual([{ title: 'Read chapter 12', due: null }]);
  });

  it('reads tasks and normalizes an empty due', () => {
    expect(
      parseCandidates(
        '<think>\n</think>\n{"tasks":[{"title":"Quiz","due":"Friday"},{"title":"Essay","due":"null"},{"title":"Lab"}]}',
      ),
    ).toEqual([
      { title: 'Quiz', due: 'Friday' },
      { title: 'Essay', due: null },
      { title: 'Lab', due: null },
    ]);
  });

  it.each([
    ['prose', 'There are no tasks here.'],
    ['broken JSON', '{"tasks":[{"title":'],
    ['an empty title', '{"tasks":[{"title":" ","due":null}]}'],
  ])('returns nothing for %s', (_label, raw) => {
    expect(parseCandidates(raw)).toEqual([]);
  });
});

describe('groundCandidate', () => {
  const ground = (title: string, source: string, due: string | null = null) =>
    groundCandidate({ title, due }, source);

  it('rejects titles the speaker never said', () => {
    expect(ground('Unit test', 'The quiz is Friday.')).toBeNull();
    expect(ground('Worksheet 7', 'Worksheet 8 is due Friday.')).toBeNull();
  });

  it('accepts spoken numbers and split words', () => {
    expect(ground('Homework 4', 'Homework four is due Friday.')?.due).toBe(
      'Friday',
    );
    expect(ground('Midterm', 'The mid term is on Monday.')?.due).toBe('Monday');
  });

  it('takes the due phrase from the text, not the model', () => {
    expect(
      ground('Quiz', 'The quiz is Wednesday.', 'Monday at four')?.due,
    ).toBe('Wednesday');
    expect(ground('Lab', 'Finish the lab.', 'Monday')?.due).toBeNull();
  });

  it('picks the phrase nearest the task', () => {
    const source = 'The exam is on Monday, and a homework is due Friday.';
    expect(ground('Exam', source)?.due).toBe('Monday');
    expect(ground('Homework', source)?.due).toBe('Friday');
  });

  it('matches numbered tasks with the sentence that says the number', () => {
    const source =
      'Read chapter 2 of Beloved for Wednesday. Chapter 12 is for Monday.';
    expect(ground('Read chapter 12 of Beloved', source)?.due).toBe('Monday');
    expect(ground('Read chapter 2 of Beloved', source)?.due).toBe('Wednesday');
  });

  it('follows a date stated in the next sentence', () => {
    expect(
      ground(
        'Lab report',
        'One more thing about the lab report. That needs to be in by November 3rd.',
      )?.due,
    ).toBe('November 3rd');
  });

  it('uses the corrected date', () => {
    expect(
      ground(
        'Quiz',
        'There is a quiz on Monday. Actually, let us move that quiz to Wednesday instead.',
      )?.due,
    ).toBe('Wednesday');
  });

  it('rejects a title with no real words', () => {
    expect(ground('The', 'The quiz is Friday.')).toBeNull();
  });
});
