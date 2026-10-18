import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '../lib/utils';
import {
  Check,
  Clock3,
  FileText,
  History,
  ListTodo,
  LoaderCircle,
  Mic,
  Plus,
  RotateCcw,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import { Alert } from '../components/ui/alert';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import {
  MicrophoneError,
  startMicrophone,
  type MicrophoneCapture,
} from '../audio/microphone';
import { decodeForWhisper } from '../audio/decode';
import type { CatchApi } from '../shared/api';
import type { Recording, RecordingSummary } from '../shared/contracts';
import {
  TranscriptionError,
  type Backend,
  type LoadProgress,
} from '../transcription/protocol';
import { getWhisperClient } from '../transcription/whisper-client';
import { ConsentDialog } from './consent-dialog';
import { sampleLecture } from './fixtures';
import { getWorkspaceApi, unwrap } from './preview-api';

type Props = { api?: CatchApi; preview?: boolean };
type Capture = { startedAt: number; microphone: MicrophoneCapture };
const defaultLectureTitle = 'Untitled lecture';
const panelHeading = 'mb-4 flex items-center justify-between gap-3';
const panelTitle = 'flex items-center gap-2 font-serif text-xl';
const emptyState =
  'flex min-h-44 flex-col items-center justify-center gap-4 p-5 text-center text-muted-foreground lg:min-h-56';

function formatDuration(durationMs: number): string {
  const seconds = Math.floor(Math.max(0, durationMs) / 1000);
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

const recordingDate = (recording: RecordingSummary) =>
  new Date(recording.startedAt).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: recording.timeZone,
  });

export function RecordingWorkspace({ api, preview }: Props) {
  const isPreview = preview ?? !window.api;
  const titleId = useId();
  const [client, setClient] = useState<CatchApi | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [history, setHistory] = useState<RecordingSummary[]>([]);
  const [selected, setSelected] = useState<Recording | null>(null);
  const [title, setTitle] = useState(defaultLectureTitle);
  const [capture, setCapture] = useState<Capture | null>(null);
  // Mirrors `capture` for callbacks that outlive a render: device loss and
  // unmount must reach the live microphone, not a stale closure.
  const captureRef = useRef<Capture | null>(null);
  const [level, setLevel] = useState(0);
  // Playable clips for this session's recordings, keyed by recording id.
  // In memory only until #3 persists audio; revoked on unmount.
  const [clips, setClips] = useState<
    Record<string, { url: string; blob: Blob }>
  >({});
  const [transcribing, setTranscribing] = useState<{
    recordingId: string;
    download: LoadProgress | null;
  } | null>(null);
  const [backends, setBackends] = useState<Record<string, Backend>>({});
  const clipUrls = useRef<string[]>([]);
  const deviceLost = useRef<() => void>(() => {});
  const mounted = useRef(false);
  const previewRecordings = useRef(
    new Map([[sampleLecture.id, sampleLecture]]),
  );
  const [elapsed, setElapsed] = useState(0);
  const [consent, setConsent] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const [error, setError] = useState('');
  const recordButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const newLectureButton = useRef<HTMLButtonElement>(null);
  const previousMode = useRef('idle');
  const mode = capture
    ? 'recording'
    : selected?.status === 'processing'
      ? 'processing'
      : 'idle';
  const duration = capture ? elapsed : (selected?.durationMs ?? 0);
  const job =
    transcribing && transcribing.recordingId === selected?.id
      ? transcribing
      : null;
  const download =
    job?.download &&
    job.download.total > 0 &&
    job.download.loaded < job.download.total
      ? job.download
      : null;
  const downloadPercent = download
    ? Math.floor((download.loaded / download.total) * 100)
    : 0;

  useEffect(() => {
    let alive = true;
    mounted.current = true;
    const load = async () => {
      const nextApi = api ?? getWorkspaceApi();
      const [preferences, recordings] = await Promise.all([
        nextApi.getPreferences(),
        nextApi.listRecordings(),
      ]);
      if (!alive) return;
      setClient(nextApi);
      setHistory(unwrap(recordings));
      setConsent(preferences.ok && preferences.value.consentAccepted);
      setConsentOpen(!preferences.ok || !preferences.value.consentAccepted);
      if (!preferences.ok)
        setError(
          'Consent could not be loaded. Please review it before recording.',
        );
      setLoaded(true);
    };
    void load().catch(() => {
      if (alive)
        setError('The workspace could not be loaded. Reload Catch to retry.');
    });
    return () => {
      alive = false;
      mounted.current = false;
    };
  }, [api, isPreview]);

  useEffect(() => {
    if (!capture) return;
    const timer = window.setInterval(
      () => setElapsed(Date.now() - capture.startedAt),
      250,
    );
    return () => window.clearInterval(timer);
  }, [capture]);

  useEffect(
    () => () => {
      captureRef.current?.microphone.cancel();
      captureRef.current = null;
      for (const url of clipUrls.current) URL.revokeObjectURL(url);
      clipUrls.current = [];
    },
    [],
  );

  useEffect(() => {
    if (busy || mode === previousMode.current) return;
    previousMode.current = mode;
    const target =
      mode === 'recording'
        ? stopButton.current
        : mode === 'processing'
          ? newLectureButton.current
          : selected
            ? newLectureButton.current
            : recordButton.current;
    target?.focus();
  }, [mode, selected, busy]);

  // Serialize UI mutations and disable their controls until the Result arrives.
  const perform = async (operation: () => Promise<void>) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (caught) {
      setError(
        caught instanceof MicrophoneError
          ? caught.message
          : 'The action could not be completed. Please retry.',
      );
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  };

  const start = () =>
    perform(async () => {
      if (!client || !loaded || mode !== 'idle' || selected || !isPreview)
        return;
      // Recheck the source of truth at the start boundary, not just the button.
      const preferences = unwrap(await client.getPreferences());
      if (!mounted.current) return;
      setConsent(preferences.consentAccepted);
      if (!preferences.consentAccepted) {
        setConsentOpen(true);
        return;
      }
      if (!title.trim()) return;
      // macOS shows its own prompt here; other platforms resolve true.
      const granted = unwrap(await client.requestMicrophoneAccess());
      if (!mounted.current) return;
      if (!granted) throw new MicrophoneError('permission-denied');
      const microphone = await startMicrophone({
        onLevel: setLevel,
        onDeviceLost: () => deviceLost.current(),
      });
      if (!mounted.current) {
        microphone.cancel();
        return;
      }
      const next = { startedAt: Date.now(), microphone };
      captureRef.current = next;
      setCapture(next);
      setElapsed(0);
      setSelected(null);
    });

  const stop = (afterStop?: string) =>
    perform(async () => {
      const current = captureRef.current;
      if (!current || !isPreview) return;
      const clip = await current.microphone.stop();
      captureRef.current = null;
      if (!mounted.current) return;
      // Audio stays in memory until #3 persists it.
      const recording: Recording = {
        ...sampleLecture,
        id: crypto.randomUUID(),
        title: title.trim(),
        startedAt: current.startedAt,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        durationMs: Math.max(0, Date.now() - current.startedAt),
        status: 'processing',
        transcript: '',
        tasks: [],
      };
      const url = URL.createObjectURL(clip.blob);
      clipUrls.current.push(url);
      setClips((previous) => ({
        ...previous,
        [recording.id]: { url, blob: clip.blob },
      }));
      previewRecordings.current.set(recording.id, recording);
      setHistory((previous) => [recording, ...previous]);
      setCapture(null);
      setLevel(0);
      setSelected(recording);
      if (afterStop) setError(afterStop);
      void transcribe(recording, clip.blob);
    });
  deviceLost.current = () =>
    void stop(new MicrophoneError('device-lost').message);

  const cancel = () => {
    captureRef.current?.microphone.cancel();
    captureRef.current = null;
    setCapture(null);
    setElapsed(0);
    setLevel(0);
  };

  const replaceRecording = (recording: Recording) => {
    previewRecordings.current.set(recording.id, recording);
    setHistory((previous) =>
      previous.map((item) => (item.id === recording.id ? recording : item)),
    );
    setSelected((previous) =>
      previous?.id === recording.id ? recording : previous,
    );
  };

  // Runs in the background after Stop; the recording shows as processing
  // until the worker answers. Tasks are not extracted yet (#8).
  const transcribe = async (recording: Recording, blob: Blob) => {
    const whisper = getWhisperClient();
    setTranscribing({ recordingId: recording.id, download: null });
    const unsubscribe = whisper.onProgress((download) =>
      setTranscribing((current) =>
        current?.recordingId === recording.id
          ? { ...current, download }
          : current,
      ),
    );
    let next: Recording;
    try {
      const result = await whisper.transcribe(await decodeForWhisper(blob));
      next = {
        ...recording,
        status: 'ready',
        transcript: result.segments.map((segment) => segment.text).join(' '),
      };
      setBackends((previous) => ({
        ...previous,
        [recording.id]: result.backend,
      }));
    } catch (caught) {
      next = { ...recording, status: 'failed' };
      if (mounted.current)
        setError(
          caught instanceof TranscriptionError
            ? caught.message
            : 'Transcription failed. Please retry.',
        );
    } finally {
      unsubscribe();
    }
    if (!mounted.current) return;
    setTranscribing(null);
    replaceRecording(next);
  };

  const retryTranscription = () => {
    const clip = selected && clips[selected.id];
    if (!selected || !clip || selected.status !== 'failed') return;
    const recording: Recording = { ...selected, status: 'processing' };
    setError('');
    replaceRecording(recording);
    void transcribe(recording, clip.blob);
  };

  const selectRecording = (id: string) =>
    perform(async () => {
      if (!client || mode !== 'idle') return;
      const recording = isPreview
        ? previewRecordings.current.get(id)
        : undefined;
      const result = recording ?? unwrap(await client.getRecording(id));
      if (mounted.current) setSelected(result);
    });

  const startNewLecture = () => {
    setSelected(null);
    setElapsed(0);
    setTitle(defaultLectureTitle);
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3.5 text-sm leading-relaxed">
        <p>
          One place for your lecture, the words worth keeping, and what comes
          next.
        </p>
        {isPreview && (
          <Badge
            variant="outline"
            className="border-lavender/30 bg-lavender/10 font-normal"
          >
            Workspace preview · sample data
          </Badge>
        )}
      </div>
      {isPreview && (
        <p className="mb-6 text-xs leading-relaxed text-muted-foreground">
          Recordings use your microphone and stay in memory until you reload.
          They are transcribed on this device after a one-time speech model
          download. Tasks are not extracted yet.
        </p>
      )}
      {error && (
        <Alert variant="destructive" className="my-3">
          {error}
        </Alert>
      )}
      <section
        className="sticky top-3 z-10 mb-6 rounded-xl border border-sage/30 bg-secondary/70 p-4 shadow-sm backdrop-blur-sm lg:p-5"
        aria-labelledby="workspace-recorder-heading"
      >
        <div className="flex items-center gap-3">
          <Mic className="size-5 text-sage max-md:hidden" aria-hidden="true" />
          <div>
            <h2
              id="workspace-recorder-heading"
              className="font-serif text-lg md:text-xl"
            >
              Catch this lecture
            </h2>
            <div
              className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground md:text-xs"
              role="status"
              aria-live="polite"
              aria-atomic="true"
            >
              <span
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  mode === 'recording'
                    ? 'bg-destructive'
                    : mode === 'processing'
                      ? 'bg-lavender'
                      : 'bg-sage',
                )}
                aria-hidden="true"
              />
              {!loaded
                ? 'Loading workspace…'
                : mode === 'recording'
                  ? 'Recording — microphone in use'
                  : mode === 'processing'
                    ? !job
                      ? 'Processing lecture…'
                      : download
                        ? 'Downloading speech model (one-time, model files only)…'
                        : 'Transcribing on this device…'
                    : 'Idle — ready for a new lecture'}
            </div>
          </div>
          {mode === 'recording' && (
            <div
              role="meter"
              aria-label="Microphone level"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(level * 100)}
              className="ml-auto h-1.5 w-16 overflow-hidden rounded-full bg-sage/20 md:w-24"
            >
              <div
                className="h-full rounded-full bg-sage transition-[width] duration-100"
                style={{ width: `${level * 100}%` }}
              />
            </div>
          )}
          <span
            className={cn(
              'text-lg tracking-wider text-muted-foreground tabular-nums md:text-xl',
              mode !== 'recording' && 'ml-auto',
            )}
            aria-label={`Lecture duration ${formatDuration(duration)}`}
          >
            {formatDuration(duration)}
          </span>
        </div>
        <div className="my-4 flex flex-wrap items-end gap-3 lg:gap-4">
          <div className="min-w-44 flex-1">
            <Label
              htmlFor={titleId}
              className="text-xs font-normal text-muted-foreground"
            >
              Lecture title
            </Label>
            <Input
              id={titleId}
              className="mt-1.5 h-10 bg-card"
              maxLength={200}
              value={selected?.title ?? title}
              disabled={busy || mode !== 'idle' || Boolean(selected)}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {mode === 'recording' ? (
              <>
                <Button
                  ref={stopButton}
                  className="h-10 px-3.5"
                  disabled={busy}
                  onClick={() => void stop()}
                >
                  <Square />
                  Stop recording
                </Button>
                <Button
                  variant="outline"
                  className="h-10 px-3"
                  disabled={busy}
                  onClick={cancel}
                >
                  <X />
                  Cancel recording
                </Button>
              </>
            ) : mode === 'processing' ? (
              <>
                <LoaderCircle
                  className="size-5 animate-spin text-lavender [animation-duration:1.5s] motion-reduce:animate-none"
                  aria-hidden="true"
                />
                {job ? (
                  download && (
                    // Not a live region: per-chunk updates would flood
                    // screen readers. The status line announces the phase.
                    <div
                      role="progressbar"
                      aria-label="Speech model download"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={downloadPercent}
                      className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums"
                    >
                      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-lavender/20">
                        <div
                          className="h-full rounded-full bg-lavender"
                          style={{ width: `${downloadPercent}%` }}
                        />
                      </div>
                      {downloadPercent}%
                    </div>
                  )
                ) : (
                  <>
                    <p className="text-sm text-muted-foreground">
                      Transcript and tasks will appear when processing finishes.
                    </p>
                    <Button
                      ref={newLectureButton}
                      variant="outline"
                      className="h-10 px-3"
                      disabled={busy}
                      onClick={startNewLecture}
                    >
                      <Plus />
                      New lecture
                    </Button>
                  </>
                )}
              </>
            ) : (
              <>
                {selected && (
                  <Button
                    ref={newLectureButton}
                    variant="outline"
                    className="h-10 px-3"
                    disabled={busy}
                    onClick={startNewLecture}
                  >
                    <Plus />
                    New lecture
                  </Button>
                )}
                {selected?.status === 'failed' && clips[selected.id] && (
                  <Button
                    variant="outline"
                    className="h-10 px-3"
                    disabled={busy}
                    onClick={retryTranscription}
                  >
                    <RotateCcw />
                    Retry transcription
                  </Button>
                )}
                <Button
                  ref={recordButton}
                  className="h-10 px-3.5"
                  disabled={
                    !loaded ||
                    busy ||
                    Boolean(selected) ||
                    !title.trim() ||
                    !isPreview
                  }
                  onClick={start}
                >
                  <Mic />
                  {isPreview ? 'Start recording' : 'Recording coming in #3'}
                </Button>
              </>
            )}
          </div>
        </div>
        {selected && clips[selected.id] && (
          <audio
            controls
            src={clips[selected.id].url}
            aria-label={`Play recording of ${selected.title}`}
            className="mb-4 h-10 w-full"
          />
        )}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-sage/20 pt-3 text-[11px] text-muted-foreground">
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          <span>
            {consent
              ? 'Recording consent accepted'
              : 'Consent required before recording'}
          </span>
          <Button
            variant="link"
            size="sm"
            className="h-auto p-1.5 text-[11px] md:ml-auto"
            disabled={!loaded || busy || mode !== 'idle'}
            onClick={() => setConsentOpen(true)}
          >
            Review recording consent
          </Button>
        </div>
      </section>

      <div className="mb-7 grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <section
          className="paper-lines min-w-0 rounded-xl border bg-card p-4 md:p-6"
          aria-labelledby="workspace-transcript-heading"
          aria-busy={mode === 'processing'}
        >
          <div className={panelHeading}>
            <h2 id="workspace-transcript-heading" className={panelTitle}>
              <FileText className="size-4.5" aria-hidden="true" />
              Transcript
            </h2>
            {selected?.transcript && (
              <span className="text-[11px] text-muted-foreground">
                {backends[selected.id]
                  ? `Transcribed on this device · ${backends[selected.id] === 'webgpu' ? 'GPU' : 'CPU'}`
                  : isPreview
                    ? 'Sample transcript'
                    : null}
              </span>
            )}
          </div>
          {selected?.status === 'ready' && !selected.transcript ? (
            <div className={emptyState}>
              <FileText className="size-8" strokeWidth={1.3} />
              <h3 className="font-serif text-xl">No speech detected</h3>
              <p className="text-sm leading-relaxed">
                The recording was transcribed, but no words were recognized.
                Check the microphone level next time.
              </p>
            </div>
          ) : selected?.transcript ? (
            <div className="space-y-5 text-sm leading-8 wrap-anywhere">
              {selected.transcript.split('\n\n').map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>
          ) : (
            <div className={emptyState}>
              <FileText className="size-8" strokeWidth={1.3} />
              <h3 className="font-serif text-xl">
                {mode === 'processing'
                  ? 'Preparing your transcript'
                  : mode === 'recording'
                    ? 'Your lecture is in progress'
                    : 'A fresh page for your lecture'}
              </h3>
              <p className="text-sm leading-relaxed">
                {mode === 'processing'
                  ? 'Your transcript will appear after local processing.'
                  : mode === 'recording'
                    ? 'Stop the recording to see the processing state.'
                    : 'Start a recording or choose a sample from History.'}
              </p>
            </div>
          )}
        </section>
        <section
          className="relative min-w-0 rounded-xl border border-warning bg-warning/35 p-4 md:p-6"
          aria-labelledby="workspace-tasks-heading"
          aria-busy={mode === 'processing'}
        >
          <div className="washi-tape" aria-hidden="true" />
          <div className={panelHeading}>
            <h2 id="workspace-tasks-heading" className={panelTitle}>
              <ListTodo className="size-4.5" aria-hidden="true" />
              Tasks
            </h2>
            <span className="text-[11px] text-muted-foreground">
              {selected?.tasks.length ?? 0} tasks
            </span>
          </div>
          {selected?.tasks.length ? (
            <>
              <ul>
                {selected.tasks.map((task) => (
                  <li
                    key={task.id}
                    className="flex items-start gap-3 border-b border-dashed border-warning-foreground/25 py-4"
                  >
                    <Checkbox
                      id={`${titleId}-${task.id}`}
                      className="mt-1"
                      checked={task.completed}
                      disabled
                    />
                    <div className="min-w-0">
                      <Label
                        htmlFor={`${titleId}-${task.id}`}
                        className={cn(
                          'leading-relaxed wrap-anywhere peer-disabled:cursor-default peer-disabled:opacity-100',
                          task.completed && 'text-muted-foreground',
                        )}
                      >
                        {task.title}
                      </Label>
                      {task.deadline && (
                        <time
                          className="mt-1.5 block text-[11px] text-warning-foreground"
                          dateTime={task.deadline.date}
                        >
                          Due{' '}
                          {new Date(
                            `${task.deadline.date}T00:00:00Z`,
                          ).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            timeZone: 'UTC',
                          })}
                          {task.deadline.time
                            ? ` at ${task.deadline.time} (${selected.timeZone})`
                            : ' · any time that day'}
                        </time>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <p className="mt-5 flex items-center gap-1.5 text-xs text-warning-foreground">
                <Check className="size-3.5" aria-hidden="true" />
                {selected.tasks.filter((task) => task.completed).length} of{' '}
                {selected.tasks.length} complete
              </p>
            </>
          ) : (
            <div className={emptyState}>
              <ListTodo className="size-7.5" strokeWidth={1.3} />
              <h3 className="font-serif text-xl">Room for what comes next</h3>
              <p className="text-sm leading-relaxed">
                {mode === 'processing'
                  ? 'Tasks will appear alongside the processed transcript.'
                  : 'Tasks from this lecture will appear here.'}
              </p>
            </div>
          )}
        </section>
      </div>

      <section
        className="mb-7 min-w-0 rounded-xl border bg-card p-4 md:p-6"
        aria-labelledby="workspace-history-heading"
      >
        <div className={panelHeading}>
          <h2 id="workspace-history-heading" className={panelTitle}>
            <History className="size-4.5" aria-hidden="true" />
            History
          </h2>
          <span className="text-[11px] text-muted-foreground">
            {isPreview ? 'Samples in memory' : 'On this device'}
          </span>
        </div>
        {!history.length ? (
          <div className="flex items-center gap-3 text-xs leading-relaxed">
            <Clock3 className="size-5.5" aria-hidden="true" />
            <p>
              {loaded
                ? 'No lectures yet. Your completed recordings will appear here.'
                : 'Loading lecture history…'}
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {history.map((recording) => (
              <li key={recording.id}>
                <Button
                  variant="ghost"
                  className={cn(
                    'h-auto w-full justify-start gap-3.5 border-border bg-muted/40 p-3.5 text-left whitespace-normal hover:bg-secondary',
                    selected?.id === recording.id &&
                      'border-sage/60 bg-secondary',
                  )}
                  aria-pressed={selected?.id === recording.id}
                  disabled={busy || mode !== 'idle'}
                  onClick={() => selectRecording(recording.id)}
                >
                  <FileText className="size-5 text-sage" aria-hidden="true" />
                  <span className="min-w-0">
                    <strong className="block font-medium wrap-anywhere">
                      {recording.title}
                    </strong>
                    <span className="mt-1 block text-[11px] font-normal text-muted-foreground">
                      {recordingDate(recording)} ·{' '}
                      {formatDuration(recording.durationMs)}
                      {isPreview ? ' · Sample' : ''}
                    </span>
                  </span>
                  <Badge
                    variant={
                      recording.status === 'ready'
                        ? 'secondary'
                        : recording.status === 'processing'
                          ? 'outline'
                          : 'destructive'
                    }
                    className={cn(
                      'ml-auto rounded-md font-normal',
                      recording.status === 'processing' &&
                        'border-lavender/30 bg-lavender/10',
                    )}
                  >
                    {recording.status === 'ready'
                      ? 'Ready'
                      : recording.status === 'processing'
                        ? 'Processing'
                        : 'Needs attention'}
                  </Badge>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ConsentDialog
        open={consentOpen}
        preview={isPreview}
        returnFocus={recordButton}
        onDismiss={() => setConsentOpen(false)}
        onAccept={async () => {
          if (!client) throw new Error('Workspace unavailable');
          const preferences = unwrap(
            await client.setPreferences({ consentAccepted: true }),
          );
          if (!preferences.consentAccepted)
            throw new Error('Consent was not saved');
          setConsent(true);
          setError('');
          setConsentOpen(false);
        }}
      />
    </div>
  );
}
