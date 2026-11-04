import { expect, it, vi } from 'vitest';
import type { Generate } from './extract';
import { TaskExtractor } from './task-extractor';

const reply = (...tasks: { title: string; due?: string | null }[]) =>
  JSON.stringify({ tasks });

it('runs the model only for segments that may hold a task', async () => {
  const generate = vi.fn<Generate>(async () => reply());
  const extractor = new TaskExtractor(generate);
  extractor.push('Rotations are constant time.');
  extractor.push('Trees stay balanced this way.');
  await extractor.finish();
  expect(generate).not.toHaveBeenCalled();
});

it('gives the model the previous segment too, and reports new tasks', async () => {
  const generate = vi.fn<Generate>(async () => reply({ title: 'Lab report' }));
  const onTasks = vi.fn();
  const extractor = new TaskExtractor(generate, onTasks);
  extractor.push('Next comes the lab report.');
  extractor.push('And that is due October 19th.');
  const tasks = await extractor.finish();

  const last = generate.mock.lastCall?.[0].at(-1)?.content;
  expect(last).toContain('lab report');
  expect(last).toContain('October 19th');
  expect(tasks).toEqual([{ title: 'Lab report', due: 'October 19th' }]);
  expect(onTasks).toHaveBeenCalled();
});

it('merges a repeated mention across windows', async () => {
  const generate = vi.fn<Generate>(async () =>
    reply({ title: 'Problem set 2' }),
  );
  const extractor = new TaskExtractor(generate);
  extractor.push('Problem set 2 is due Tuesday.');
  extractor.push('Hash tables are fast.');
  extractor.push('Again, problem set 2 is due Tuesday.');
  expect(await extractor.finish()).toEqual([
    { title: 'Problem set 2', due: 'Tuesday' },
  ]);
});

it('drops proposals the text does not support', async () => {
  const generate = vi.fn<Generate>(async () =>
    reply({ title: 'Unit test', due: 'Monday' }),
  );
  const extractor = new TaskExtractor(generate);
  extractor.push('The quiz is Friday.');
  expect(await extractor.finish()).toEqual([]);
});

it('runs windows one at a time, in order', async () => {
  const calls: string[] = [];
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const generate: Generate = async (messages) => {
    calls.push(messages.at(-1)!.content);
    if (calls.length === 1) await gate;
    return reply();
  };
  const extractor = new TaskExtractor(generate);
  extractor.push('The quiz is Friday.');
  extractor.push('The essay is due Monday.');
  const finished = extractor.finish();
  await Promise.resolve();
  expect(calls).toHaveLength(1);
  release();
  await finished;
  expect(calls).toHaveLength(2);
});

it('keeps going after a failed window', async () => {
  const generate = vi
    .fn<Generate>()
    .mockRejectedValueOnce(new Error('GPU lost'))
    .mockResolvedValue(reply({ title: 'Essay' }));
  const extractor = new TaskExtractor(generate);
  extractor.push('The quiz is Friday.');
  extractor.push('The essay is due Monday.');
  const tasks = await extractor.finish();
  expect(tasks.map((task) => task.title)).toEqual(['Essay']);
  expect(extractor.failures).toBe(1);
});

it('stops on cancel and ignores later segments', async () => {
  const generate = vi.fn<Generate>(async () => reply({ title: 'Quiz' }));
  const onTasks = vi.fn();
  const extractor = new TaskExtractor(generate, onTasks);
  extractor.cancel();
  extractor.push('The quiz is Friday.');
  await extractor.finish();
  expect(generate).not.toHaveBeenCalled();
  expect(onTasks).not.toHaveBeenCalled();
});

// Synthetic lecture: similar wording, but four different pieces of work (#8).
it('keeps similar but distinct tasks apart across a lecture', async () => {
  const proposals = [
    reply({ title: 'Read chapter 1' }),
    reply({ title: 'Read chapter 10' }),
    reply({ title: 'Submit chapter 1 summary' }),
    reply({ title: 'Read chapter 1' }),
  ];
  const generate = vi.fn<Generate>(async () => proposals.shift() ?? reply());
  const extractor = new TaskExtractor(generate);
  extractor.push('Read chapter 1 before Thursday.');
  extractor.push('Then read chapter 10 for next week.');
  extractor.push('Submit a chapter 1 summary on Friday.');
  extractor.push('Again, read chapter 1 before Thursday.');
  expect((await extractor.finish()).map(({ title }) => title)).toEqual([
    'Read chapter 1',
    'Read chapter 10',
    'Submit chapter 1 summary',
  ]);
});
