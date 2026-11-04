// Feeds committed segments through the model one window at a time. A window is
// the newest segment plus the one before it, so a task and a due date said in
// consecutive segments stay together and a correction sees what it corrects.
import {
  buildMessages,
  focusWindow,
  groundCandidate,
  mayMentionTask,
  parseCandidates,
  type Candidate,
  type Generate,
} from './extract';
import { mergeCandidate } from './merge';

export class TaskExtractor {
  private previous = '';
  private previousMayMatter = false;
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;
  private tasks: Candidate[] = [];
  failures = 0;

  constructor(
    private readonly generate: Generate,
    private readonly onTasks: (tasks: Candidate[]) => void = () => {},
  ) {}

  push(segment: string) {
    const text = segment.trim();
    if (!text || this.stopped) return;
    const mayMatter = mayMentionTask(text);
    const window = this.previous ? `${this.previous} ${text}` : text;
    const run = mayMatter || this.previousMayMatter;
    this.previous = text;
    this.previousMayMatter = mayMatter;
    if (run) this.queue = this.queue.then(() => this.extract(window));
  }

  // Waits for queued windows and returns everything found.
  async finish(): Promise<Candidate[]> {
    await this.queue;
    this.stopped = true;
    return this.tasks;
  }

  cancel() {
    this.stopped = true;
  }

  private async extract(transcript: string) {
    if (this.stopped) return;
    const window = focusWindow(transcript);
    if (!window) return;
    try {
      const proposed = parseCandidates(
        await this.generate(buildMessages(window)),
      );
      for (const candidate of proposed) {
        if (this.stopped) return;
        const grounded = groundCandidate(candidate, window);
        if (!grounded) continue;
        this.tasks = mergeCandidate(this.tasks, grounded);
        this.onTasks(this.tasks);
      }
    } catch {
      // One failed window shouldn't stop the rest; the pass after Stop retries.
      this.failures++;
    }
  }
}
