import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Clock3,
  FileText,
  History,
  ListTodo,
  LoaderCircle,
  Mic,
  Plus,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import type { CatchApi } from '../shared/api';
import type { Recording, RecordingSummary } from '../shared/contracts';
import { ConsentDialog } from './consent-dialog';
import { sampleLecture } from './fixtures';
import { getWorkspaceApi, unwrap } from './preview-api';
import './workspace.css';

type Props = { api?: CatchApi; preview?: boolean };
type Capture = { startedAt: number };
const defaultLectureTitle = 'Untitled lecture';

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
  const [client, setClient] = useState<CatchApi | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [history, setHistory] = useState<RecordingSummary[]>([]);
  const [selected, setSelected] = useState<Recording | null>(null);
  const [title, setTitle] = useState(defaultLectureTitle);
  const [capture, setCapture] = useState<Capture | null>(null);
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
  const finishButton = useRef<HTMLButtonElement>(null);
  const newLectureButton = useRef<HTMLButtonElement>(null);
  const previousMode = useRef('idle');
  const mode = capture
    ? 'recording'
    : selected?.status === 'processing'
      ? 'processing'
      : 'idle';
  const duration = capture ? elapsed : (selected?.durationMs ?? 0);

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

  useEffect(() => {
    if (busy || mode === previousMode.current) return;
    previousMode.current = mode;
    const target =
      mode === 'recording'
        ? stopButton.current
        : mode === 'processing'
          ? (finishButton.current ?? newLectureButton.current)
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
    } catch {
      setError('The action could not be completed. Please retry.');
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
      setCapture({ startedAt: Date.now() });
      setElapsed(0);
      setSelected(null);
    });

  const stop = () => {
    if (!capture || !isPreview) return;
    // UI state only: no microphone, audio persistence or inference calls.
    const recording: Recording = {
      ...sampleLecture,
      id: crypto.randomUUID(),
      title: title.trim(),
      startedAt: capture.startedAt,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      durationMs: Math.max(0, Date.now() - capture.startedAt),
      status: 'processing',
      transcript: '',
      tasks: [],
    };
    previewRecordings.current.set(recording.id, recording);
    setHistory((previous) => [recording, ...previous]);
    setCapture(null);
    setSelected(recording);
  };

  const cancel = () => {
    setCapture(null);
    setElapsed(0);
  };

  const completeSample = () => {
    if (!selected || !isPreview || mode !== 'processing') return;
    const recording: Recording = {
      ...selected,
      status: 'ready',
      transcript: sampleLecture.transcript,
      tasks: sampleLecture.tasks,
    };
    previewRecordings.current.set(recording.id, recording);
    setHistory((previous) =>
      previous.map((item) => (item.id === recording.id ? recording : item)),
    );
    setSelected(recording);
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
    <div className="recording-workspace">
      <div className="workspace-introduction">
        <p>
          One place for your lecture, the words worth keeping, and what comes
          next.
        </p>
        {isPreview && (
          <span className="sample-badge">Workspace preview · sample data</span>
        )}
      </div>
      {isPreview && (
        <p className="workspace-preview-note">
          Try the controls with a simulated recording. No microphone is used, no
          model is downloaded, and sample lectures stay in memory until you
          reload.
        </p>
      )}
      {error && (
        <p className="workspace-error" role="alert">
          {error}
        </p>
      )}
      <section
        className={`workspace-recorder state-${mode}`}
        aria-labelledby="workspace-recorder-heading"
      >
        <div className="workspace-recorder-heading">
          <span className="recorder-icon">
            <Mic size={20} />
          </span>
          <div>
            <h2 id="workspace-recorder-heading">Catch this lecture</h2>
            <div
              className="workspace-status"
              role="status"
              aria-live="polite"
              aria-atomic="true"
            >
              <span className="status-dot" aria-hidden="true" />
              {!loaded
                ? 'Loading workspace…'
                : mode === 'recording'
                  ? 'Recording preview — no microphone in use'
                  : mode === 'processing'
                    ? isPreview
                      ? 'Processing sample lecture…'
                      : 'Processing lecture…'
                    : 'Idle — ready for a new lecture'}
            </div>
          </div>
          <span
            className="workspace-timer"
            aria-label={`Lecture duration ${formatDuration(duration)}`}
          >
            {formatDuration(duration)}
          </span>
        </div>
        <div className="workspace-recorder-controls">
          <label className="workspace-title">
            Lecture title
            <input
              maxLength={200}
              value={selected?.title ?? title}
              disabled={busy || mode !== 'idle' || Boolean(selected)}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <div className="workspace-control-buttons">
            {mode === 'recording' ? (
              <>
                <button
                  ref={stopButton}
                  className="primary-button"
                  disabled={busy}
                  onClick={stop}
                >
                  <Square size={15} />
                  Stop preview
                </button>
                <button
                  className="secondary-button"
                  disabled={busy}
                  onClick={cancel}
                >
                  <X size={15} />
                  Cancel preview
                </button>
              </>
            ) : mode === 'processing' ? (
              <>
                <LoaderCircle
                  className="processing-spinner"
                  aria-hidden="true"
                  size={20}
                />
                {isPreview ? (
                  <button
                    ref={finishButton}
                    className="primary-button"
                    disabled={busy}
                    onClick={completeSample}
                  >
                    Finish sample processing
                  </button>
                ) : (
                  <>
                    <p>
                      Transcript and tasks will appear when processing finishes.
                    </p>
                    <button
                      ref={newLectureButton}
                      className="secondary-button"
                      disabled={busy}
                      onClick={startNewLecture}
                    >
                      <Plus size={15} />
                      New lecture
                    </button>
                  </>
                )}
              </>
            ) : (
              <>
                {selected && (
                  <button
                    ref={newLectureButton}
                    className="secondary-button"
                    disabled={busy}
                    onClick={startNewLecture}
                  >
                    <Plus size={15} />
                    New lecture
                  </button>
                )}
                <button
                  ref={recordButton}
                  className="primary-button"
                  disabled={
                    !loaded ||
                    busy ||
                    Boolean(selected) ||
                    !title.trim() ||
                    !isPreview
                  }
                  onClick={start}
                >
                  <Mic size={16} />
                  {isPreview
                    ? 'Start preview recording'
                    : 'Recording coming in #3'}
                </button>
              </>
            )}
          </div>
        </div>
        <div className="workspace-consent-status">
          <ShieldCheck size={14} />
          <span>
            {consent
              ? 'Recording consent accepted'
              : 'Consent required before recording'}
          </span>
          <button
            className="text-button"
            disabled={!loaded || busy || mode !== 'idle'}
            onClick={() => setConsentOpen(true)}
          >
            Review recording consent
          </button>
        </div>
      </section>

      <div className="workspace-panels">
        <section
          className="workspace-transcript"
          aria-labelledby="workspace-transcript-heading"
          aria-busy={mode === 'processing'}
        >
          <div className="workspace-panel-heading">
            <h2 id="workspace-transcript-heading">
              <FileText size={18} />
              Transcript
            </h2>
            {selected?.transcript && isPreview && (
              <span>Sample transcript</span>
            )}
          </div>
          {selected?.transcript ? (
            <div className="workspace-transcript-text">
              {selected.transcript.split('\n\n').map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>
          ) : (
            <div className="workspace-empty">
              <FileText size={32} strokeWidth={1.3} />
              <h3>
                {mode === 'processing'
                  ? 'Preparing your transcript'
                  : mode === 'recording'
                    ? 'Your lecture is in progress'
                    : 'A fresh page for your lecture'}
              </h3>
              <p>
                {mode === 'processing'
                  ? isPreview
                    ? 'Finish sample processing to explore the transcript and tasks.'
                    : 'Your transcript will appear after local processing.'
                  : mode === 'recording'
                    ? 'Stop the preview to see the processing state.'
                    : 'Start a preview recording or choose a sample from History.'}
              </p>
            </div>
          )}
        </section>
        <section
          className="workspace-tasks"
          aria-labelledby="workspace-tasks-heading"
          aria-busy={mode === 'processing'}
        >
          <div className="washi-tape" aria-hidden="true" />
          <div className="workspace-panel-heading">
            <h2 id="workspace-tasks-heading">
              <ListTodo size={18} />
              Tasks
            </h2>
            <span>{selected?.tasks.length ?? 0} tasks</span>
          </div>
          {selected?.tasks.length ? (
            <>
              <ul className="workspace-task-list">
                {selected.tasks.map((task) => (
                  <li
                    key={task.id}
                    className={task.completed ? 'completed' : ''}
                  >
                    <label>
                      <input
                        type="checkbox"
                        checked={task.completed}
                        disabled
                      />
                      <span>
                        <strong>{task.title}</strong>
                        {task.deadline && (
                          <time dateTime={task.deadline.date}>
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
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <p className="workspace-task-total">
                <Check size={14} />
                {selected.tasks.filter((task) => task.completed).length} of{' '}
                {selected.tasks.length} complete
              </p>
            </>
          ) : (
            <div className="workspace-empty">
              <ListTodo size={30} strokeWidth={1.3} />
              <h3>Room for what comes next</h3>
              <p>
                {mode === 'processing'
                  ? 'Tasks will appear alongside the processed transcript.'
                  : 'Tasks from this lecture will appear here.'}
              </p>
            </div>
          )}
        </section>
      </div>

      <section
        className="workspace-history"
        aria-labelledby="workspace-history-heading"
      >
        <div className="workspace-panel-heading">
          <h2 id="workspace-history-heading">
            <History size={18} />
            History
          </h2>
          <span>{isPreview ? 'Samples in memory' : 'On this device'}</span>
        </div>
        {!history.length ? (
          <div className="workspace-history-empty">
            <Clock3 size={22} />
            <p>
              {loaded
                ? 'No lectures yet. Your completed recordings will appear here.'
                : 'Loading lecture history…'}
            </p>
          </div>
        ) : (
          <ul className="workspace-history-list">
            {history.map((recording) => (
              <li key={recording.id}>
                <button
                  className={selected?.id === recording.id ? 'selected' : ''}
                  aria-pressed={selected?.id === recording.id}
                  disabled={busy || mode !== 'idle'}
                  onClick={() => selectRecording(recording.id)}
                >
                  <span className="history-lecture-icon">
                    <FileText size={19} />
                  </span>
                  <span className="history-lecture-title">
                    <strong>{recording.title}</strong>
                    <span>
                      {recordingDate(recording)} ·{' '}
                      {formatDuration(recording.durationMs)}
                      {isPreview ? ' · Sample' : ''}
                    </span>
                  </span>
                  <span className={`history-state status-${recording.status}`}>
                    {recording.status === 'ready'
                      ? 'Ready'
                      : recording.status === 'processing'
                        ? 'Processing'
                        : 'Needs attention'}
                  </span>
                </button>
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
