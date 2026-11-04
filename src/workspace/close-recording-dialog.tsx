import { useRef, type RefObject } from 'react';
import { Mic } from 'lucide-react';
import { Button } from '../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../components/ui/dialog';

type Props = {
  open: boolean;
  onKeep: () => void;
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
};

// Shown when the window is closed, quit or reloaded mid-lecture. Keep
// recording is the default so a stray Enter cannot end the lecture.
export function CloseRecordingDialog({
  open,
  onKeep,
  onClose,
  returnFocus,
}: Props) {
  const keep = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onKeep();
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocus={keep}
        finalFocus={returnFocus}
        className="gap-0 p-6 sm:max-w-[440px]"
      >
        <Mic className="size-7 text-destructive" aria-hidden="true" />
        <DialogTitle className="mt-3 font-serif text-2xl font-normal">
          A lecture is still recording
        </DialogTitle>
        <DialogDescription className="mt-3 leading-relaxed">
          If you close Catch now, the recording stops and won’t appear in your
          lectures. To keep it, choose Keep recording, then Stop recording.
        </DialogDescription>
        <DialogFooter className="-mx-6 mt-6 -mb-6 p-6">
          <Button variant="outline" className="h-10 px-3" onClick={onClose}>
            Close anyway
          </Button>
          <Button ref={keep} className="h-10 px-4 sm:flex-1" onClick={onKeep}>
            Keep recording
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
