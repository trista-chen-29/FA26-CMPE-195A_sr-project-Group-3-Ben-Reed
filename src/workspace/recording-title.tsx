import { useId, useState } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

type Props = {
  title: string;
  suggestion: string | null;
  disabled: boolean;
  onSave: (title: string) => void;
  onDismiss: () => void;
};

// Keyed by recording id and saved title: background task updates must not
// reset an unfinished title edit. A successful rename starts a fresh draft.
export function RecordingTitle({
  title,
  suggestion,
  disabled,
  onSave,
  onDismiss,
}: Props) {
  const id = useId();
  const [draft, setDraft] = useState(title);
  return (
    <div className="min-w-44 flex-1 space-y-3">
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled && draft.trim() && draft.trim() !== title)
            onSave(draft.trim());
        }}
      >
        <div className="min-w-0 flex-1">
          <Label
            htmlFor={id}
            className="text-xs font-normal text-muted-foreground"
          >
            Lecture title
          </Label>
          <Input
            id={id}
            className="mt-1.5 h-10 bg-card"
            maxLength={200}
            value={draft}
            disabled={disabled}
            onChange={(event) => setDraft(event.target.value)}
          />
        </div>
        {draft !== title && (
          <Button
            type="submit"
            variant="outline"
            className="h-10"
            disabled={disabled || !draft.trim() || draft.trim() === title}
          >
            Save title
          </Button>
        )}
      </form>
      {suggestion && (
        <TitleSuggestion
          key={suggestion}
          suggestion={suggestion}
          disabled={disabled}
          onSave={onSave}
          onDismiss={onDismiss}
        />
      )}
    </div>
  );
}

function TitleSuggestion({
  suggestion,
  disabled,
  onSave,
  onDismiss,
}: Omit<Props, 'title'> & { suggestion: string }) {
  const id = useId();
  const [draft, setDraft] = useState(suggestion);
  return (
    <form
      className="space-y-2 rounded-lg border border-sage/30 bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && draft.trim()) onSave(draft.trim());
      }}
    >
      <p role="status" className="text-xs text-muted-foreground">
        A title from your transcript is ready. Edit it or keep your current
        title.
      </p>
      <Label htmlFor={id} className="text-xs">
        Suggested lecture title
      </Label>
      <Input
        id={id}
        maxLength={200}
        value={draft}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={disabled || !draft.trim()}>
          Use title
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={onDismiss}
        >
          Dismiss title suggestion
        </Button>
      </div>
    </form>
  );
}
