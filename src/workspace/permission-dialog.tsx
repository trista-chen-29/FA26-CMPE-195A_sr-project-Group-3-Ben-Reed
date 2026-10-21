import { useId, useState, type RefObject } from 'react';
import { GraduationCap } from 'lucide-react';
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
  onCancel: () => void;
  onConfirm: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
};

export const permissionConfirmation =
  'I confirm that the professor has given permission for this lecture to be recorded.';

// Asked before every recording (#86); the answer is never saved, so a
// confirmation for one lecture cannot carry over to the next.
export function PermissionDialog({
  open,
  onCancel,
  onConfirm,
  returnFocus,
}: Props) {
  const checkboxId = useId();
  const [checked, setChecked] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);

  // Clear during render, not in an effect, so a reopened dialog never shows
  // the previous lecture's tick for a frame.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setChecked(false);
  }

  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onCancel();
      }}
    >
      <DialogContent
        showCloseButton={false}
        finalFocus={returnFocus}
        className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-6 sm:max-w-[480px]"
      >
        <GraduationCap className="size-7 text-sage" aria-hidden="true" />
        <DialogTitle className="mt-3 font-serif text-2xl font-normal">
          Permission to record
        </DialogTitle>
        <DialogDescription className="mt-3 leading-relaxed">
          Record a lecture only when your professor has allowed it. Keep the
          recording for your own study and don’t share it.
        </DialogDescription>
        <div className="mt-5 flex items-start gap-3">
          <Checkbox
            id={checkboxId}
            className="mt-1"
            checked={checked}
            onCheckedChange={setChecked}
          />
          <Label htmlFor={checkboxId} className="leading-relaxed font-normal">
            {permissionConfirmation}
          </Label>
        </div>
        <DialogFooter className="-mx-6 mt-6 -mb-6 p-6">
          <Button variant="outline" className="h-10 px-3" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            className="h-10 px-4 sm:flex-1"
            disabled={!checked}
            onClick={onConfirm}
          >
            Record lecture
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
