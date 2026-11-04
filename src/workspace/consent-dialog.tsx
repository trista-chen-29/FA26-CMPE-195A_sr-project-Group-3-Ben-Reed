import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import {
  Clock,
  Download,
  HardDrive,
  Mic,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Alert } from '../components/ui/alert';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../components/ui/dialog';
import { Label } from '../components/ui/label';

type Props = {
  open: boolean;
  onDismiss: () => void;
  onAccept: () => Promise<void>;
  returnFocus: RefObject<HTMLButtonElement | null>;
  preview: boolean;
};

const details = [
  {
    icon: Mic,
    title: 'Microphone access',
    body: 'Catch uses your microphone only when you start a recording. Opening or accepting this dialog does not request microphone access.',
  },
  {
    icon: HardDrive,
    title: 'Stored on this device',
    body: 'Recordings, transcripts and tasks are saved in Catch’s app-data folder and transcribed on this device. Lecture audio and content are never uploaded. Catch does not encrypt them, so anyone who can sign in to this computer account can open them.',
  },
  {
    icon: Clock,
    title: 'Kept until you delete it',
    body: 'Catch never deletes a recording on its own. Uninstalling Catch may leave recordings on this device.',
  },
  {
    icon: Trash2,
    title: 'Planned deletion control',
    body: 'Catch will provide a History control that removes a lecture’s saved audio, transcript and tasks from this device. It is not available in this workspace yet. Copies you export must be deleted separately.',
  },
  {
    icon: Download,
    title: 'One initial model download',
    body: 'Local transcription and task suggestions need a speech model and a task model, about 700 MB together, downloaded to this device before first use. Downloading them receives model files; it does not upload your audio or transcripts. Cached models can be reused offline.',
  },
];

export function ConsentDialog({
  open,
  onDismiss,
  onAccept,
  returnFocus,
  preview,
}: Props) {
  const checkboxId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const previousFocus = useRef<Element | null>(null);
  const wasOpen = useRef(false);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Capture the opener during render, before Base UI moves focus into the
  // popup, so focus can return there instead of the body on close.
  if (open && !wasOpen.current) previousFocus.current = document.activeElement;
  wasOpen.current = open;

  useEffect(() => {
    if (!open) return;
    setChecked(false);
    setError('');
  }, [open]);

  const accept = async () => {
    if (!checked || saving) return;
    setSaving(true);
    setError('');
    try {
      await onAccept();
    } catch {
      setError('Consent could not be saved. Please retry before recording.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !saving) onDismiss();
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocus={heading}
        finalFocus={() => {
          const target = previousFocus.current;
          return target instanceof HTMLElement &&
            target !== document.body &&
            target.isConnected
            ? target
            : (returnFocus.current ?? true);
        }}
        className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-6 sm:max-w-[610px]"
      >
        <ShieldCheck className="size-7 text-sage" aria-hidden="true" />
        <DialogTitle
          ref={heading}
          tabIndex={-1}
          className="mt-3 font-serif text-2xl font-normal outline-none"
        >
          Before you record
        </DialogTitle>
        <DialogDescription className="mt-3 leading-relaxed">
          Your lecture belongs on your device. Here is how Catch handles it.
          Before each recording, Catch asks you to confirm your professor’s
          permission.
        </DialogDescription>
        <ul className="my-2">
          {details.map(({ icon: Icon, title, body }) => (
            <li key={title} className="my-4 flex gap-3.5">
              <Icon className="size-5 shrink-0 text-sage" aria-hidden="true" />
              <div>
                <strong className="font-medium">{title}</strong>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {body}
                </p>
              </div>
            </li>
          ))}
        </ul>
        {preview && (
          <p className="mb-4 rounded-md border border-lavender/30 bg-lavender/10 p-3 text-xs leading-relaxed">
            In this workspace, recordings stay in memory and are discarded when
            you reload. They are transcribed on this device; tasks are not
            extracted yet. Only your consent choice is saved.
          </p>
        )}
        <div className="flex items-start gap-3">
          <Checkbox
            id={checkboxId}
            className="mt-1"
            checked={checked}
            disabled={saving}
            onCheckedChange={setChecked}
          />
          <Label htmlFor={checkboxId} className="leading-relaxed font-normal">
            I understand how Catch uses and stores recordings on this device.
          </Label>
        </div>
        {error && (
          <Alert variant="destructive" className="mt-4">
            {error}
          </Alert>
        )}
        <DialogFooter className="-mx-6 mt-6 -mb-6 p-6">
          <Button
            variant="outline"
            className="h-10 px-3"
            disabled={saving}
            onClick={onDismiss}
          >
            Not now
          </Button>
          <Button
            className="h-10 px-4 sm:flex-1"
            disabled={!checked || saving}
            onClick={accept}
          >
            {saving ? 'Saving consent…' : 'Accept and continue'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
