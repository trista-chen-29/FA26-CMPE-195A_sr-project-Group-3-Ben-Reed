import { useEffect, useRef, useState, type RefObject } from 'react';
import { Download, HardDrive, Mic, ShieldCheck, Trash2 } from 'lucide-react';

type Props = {
  open: boolean;
  onDismiss: () => void;
  onAccept: () => Promise<void>;
  returnFocus: RefObject<HTMLButtonElement | null>;
  preview: boolean;
};

export function ConsentDialog({
  open,
  onDismiss,
  onAccept,
  returnFocus,
  preview,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const initialFocus = useRef<HTMLHeadingElement>(null);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const previousFocus = document.activeElement;
    setChecked(false);
    setError('');
    dialog.showModal();
    initialFocus.current?.focus();
    dialog.scrollTop = 0;
    return () => {
      dialog.close();
      const target =
        previousFocus instanceof HTMLElement && previousFocus !== document.body
          ? previousFocus
          : returnFocus.current;
      if (target?.isConnected) target.focus();
    };
  }, [open, returnFocus]);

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
    <dialog
      ref={dialogRef}
      className="notebook-dialog consent-dialog"
      aria-labelledby="consent-title"
      aria-describedby="consent-introduction"
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onDismiss();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), [tabindex="0"]',
          ),
        );
        const first = controls[0];
        const last = controls.at(-1);
        const focused = document.activeElement;
        // Native modal dialogs contain focus in Chromium. Explicit wrapping
        // also covers a disabled accept button and keyboard component tests.
        if (!first) {
          event.preventDefault();
          initialFocus.current?.focus();
        } else if (
          event.shiftKey &&
          (focused === first || focused === initialFocus.current)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && focused === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      <span className="consent-icon">
        <ShieldCheck size={28} />
      </span>
      <h2 id="consent-title" ref={initialFocus} tabIndex={-1}>
        Before you record
      </h2>
      <p id="consent-introduction">
        Your lecture belongs on your device. Here is how Catch handles it. Get
        your instructor’s permission before recording a lecture.
      </p>
      <ul className="consent-details">
        <li>
          <Mic size={19} />
          <div>
            <strong>Microphone access</strong>
            <p>
              Catch uses your microphone only when you start a recording.
              Opening or accepting this dialog does not request microphone
              access.
            </p>
          </div>
        </li>
        <li>
          <HardDrive size={19} />
          <div>
            <strong>Stored on this device</strong>
            <p>
              Recordings, transcripts and tasks are intended to be saved
              locally. Student audio and lecture content are not uploaded to a
              server.
            </p>
          </div>
        </li>
        <li>
          <Trash2 size={19} />
          <div>
            <strong>Planned deletion control</strong>
            <p>
              Catch will provide a History control that removes a lecture’s
              saved audio, transcript and tasks from this device. It is not
              available in this workspace yet. Copies you export must be deleted
              separately.
            </p>
          </div>
        </li>
        <li>
          <Download size={19} />
          <div>
            <strong>One initial model download</strong>
            <p>
              Local transcription needs a speech model downloaded to this device
              before first use. Downloading the model receives model files; it
              does not upload your audio. A cached model can be reused offline.
            </p>
          </div>
        </li>
      </ul>
      {preview && (
        <p className="consent-preview-note">
          This workspace currently uses sample data. No microphone, model
          download or real recording is started. Sample lectures stay in memory;
          only your consent choice is saved.
        </p>
      )}
      <label className="consent-checkbox">
        <input
          type="checkbox"
          checked={checked}
          disabled={saving}
          onChange={(event) => setChecked(event.target.checked)}
        />
        <span>
          I understand how Catch uses and stores recordings on this device.
        </span>
      </label>
      {error && (
        <p className="workspace-error" role="alert">
          {error}
        </p>
      )}
      <div className="consent-actions">
        <button
          className="secondary-button"
          disabled={saving}
          onClick={onDismiss}
        >
          Not now
        </button>
        <button
          className="primary-button"
          disabled={!checked || saving}
          onClick={accept}
        >
          {saving ? 'Saving consent…' : 'Accept and continue'}
        </button>
      </div>
    </dialog>
  );
}
