import { Check, Plus, Sparkles, X } from 'lucide-react';
import { Button } from '../components/ui/button';
import type { Deadline, Task } from '../shared/contracts';
import type { Suggestion, SuggestionPhase } from '../tasks/suggestions';

const phaseText: Partial<Record<SuggestionPhase, string>> = {
  loading: 'Loading the task model (files download once)…',
  listening: 'Listening for assignments, exams and other tasks.',
  waiting: 'Task suggestions will appear after you stop on this device.',
  finding: 'Finding tasks in the transcript…',
  unavailable: 'Task suggestions are unavailable right now.',
};

function dueLabel(due: string | null, deadline: Deadline | null) {
  if (!deadline) return due ? `Due ${due}` : 'No date mentioned';
  const date = new Date(`${deadline.date}T00:00:00Z`).toLocaleDateString(
    undefined,
    { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' },
  );
  return `Due ${date}${deadline.time ? ` at ${deadline.time}` : ''}`;
}

type Props = {
  phase: SuggestionPhase;
  percent: number | null;
  items: Suggestion[];
  // Added, but waiting for the recording to finish before they can be saved.
  added: Task[];
  // Found but left out by the cap (MAX_SUGGESTIONS).
  overflow: number;
  disabled: boolean;
  onAdd: (id: string) => void;
  onDismiss: (id: string) => void;
};

export function TaskSuggestions({
  phase,
  percent,
  items,
  added,
  overflow,
  disabled,
  onAdd,
  onDismiss,
}: Props) {
  const text = phaseText[phase];
  if (!text && !items.length && !added.length) return null;
  return (
    <div className="mb-3">
      {text && (
        // Not updated with the percentage: that would flood screen readers.
        <p role="status" className="text-xs text-warning-foreground">
          {text}
          {phase === 'loading' && percent !== null && (
            <span className="tabular-nums" aria-hidden="true">
              {' '}
              {percent}%
            </span>
          )}
        </p>
      )}
      {added.length > 0 && (
        <>
          <h3 className="mt-2 flex items-center gap-1.5 text-xs font-medium text-warning-foreground">
            <Check className="size-3.5" aria-hidden="true" />
            Added, saved when the recording finishes
          </h3>
          <ul>
            {added.map(({ id, title, deadline }) => (
              <li
                key={id}
                className="border-b border-dashed border-warning-foreground/25 py-3"
              >
                <p className="text-sm leading-relaxed font-medium wrap-anywhere">
                  {title}
                </p>
                <p className="mt-1 text-[11px] text-warning-foreground">
                  {dueLabel(null, deadline)}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
      {items.length > 0 && (
        <>
          <h3 className="mt-2 flex items-center gap-1.5 text-xs font-medium text-warning-foreground">
            <Sparkles className="size-3.5" aria-hidden="true" />
            Suggested from the lecture
          </h3>
          <ul>
            {items.map(({ id, title, due, deadline }) => (
              <li
                key={id}
                className="flex items-start gap-2 border-b border-dashed border-warning-foreground/25 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-relaxed font-medium wrap-anywhere">
                    {title}
                  </p>
                  <p className="mt-1 text-[11px] text-warning-foreground">
                    {dueLabel(due, deadline)}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  aria-label={`Add ${title}`}
                  onClick={() => onAdd(id)}
                >
                  <Plus />
                  Add
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={disabled}
                  aria-label={`Dismiss ${title}`}
                  onClick={() => onDismiss(id)}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
          {overflow > 0 && (
            // Said out loud so a capped list isn't mistaken for everything
            // that was found.
            <p className="mt-2 text-[11px] text-warning-foreground">
              Showing {items.length} suggestions. {overflow} more{' '}
              {overflow === 1 ? 'was' : 'were'} found but not listed.
            </p>
          )}
        </>
      )}
    </div>
  );
}
