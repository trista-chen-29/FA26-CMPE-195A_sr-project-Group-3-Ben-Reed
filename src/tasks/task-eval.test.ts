// Real-model accuracy on the labelled fixtures. Skipped unless
// CATCH_TASK_EVAL=1, because it downloads the ~570 MB task model and takes
// minutes. Runs on the CPU through onnxruntime-node, so scores are for
// comparing prompt or filter changes on one machine, not for the GPU app.
//   CATCH_TASK_EVAL=1 npx vitest run src/tasks/task-eval.test.ts
// Results go to CATCH_TASK_EVAL_OUT (default task-eval.json in the OS temp
// folder): Vitest hides console output from passing tests.
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { ChatMessage } from './extract';
import { lectureFixtures } from './lecture-fixtures';
import { scoreFixture, summarize } from './scoring';
import { TaskExtractor } from './task-extractor';
import { TASK_MODEL } from './task-model-protocol';

it.skipIf(!process.env.CATCH_TASK_EVAL)(
  'scores the task model on the lecture fixtures',
  async () => {
    const { pipeline } = await import('@huggingface/transformers');
    const model = (await pipeline('text-generation', TASK_MODEL, {
      device: 'cpu',
      dtype: 'q4f16',
    })) as unknown as (
      messages: ChatMessage[],
      options: Record<string, unknown>,
    ) => Promise<{ generated_text: { content: string }[] }[]>;
    const generate = async (messages: ChatMessage[]) => {
      const [output] = await model(messages, {
        max_new_tokens: 120,
        do_sample: false,
        return_full_text: false,
      });
      return output.generated_text.at(-1)?.content ?? '';
    };
    const report: Record<string, unknown> = {};
    for (const split of ['dev', 'holdout'] as const) {
      const fixtures = lectureFixtures.filter((f) => f.split === split);
      const outcomes = [];
      for (const fixture of fixtures) {
        const extractor = new TaskExtractor(generate);
        for (const segment of fixture.segments) extractor.push(segment);
        outcomes.push(scoreFixture(fixture, await extractor.finish()));
      }
      // Fixture text is synthetic, so writing problems out is safe here.
      report[split] = summarize(fixtures, outcomes);
      expect(outcomes).toHaveLength(fixtures.length);
    }
    writeFileSync(
      process.env.CATCH_TASK_EVAL_OUT ??
        path.join(os.tmpdir(), 'task-eval.json'),
      JSON.stringify(report, null, 2),
    );
  },
  60 * 60 * 1000,
);
