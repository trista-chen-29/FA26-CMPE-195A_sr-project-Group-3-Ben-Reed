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
import { Switch } from '../components/ui/switch';
import {
  MicrophoneError,
  startMicrophone,
  type MicrophoneCapture,
} from '../audio/microphone';
import { decodeForWhisper } from '../audio/decode';
import { defaultSegmenterOptions, speechMap } from '../audio/segmenter';
import type { CatchApi } from '../shared/api';
import {
  AudioUpload,
  AudioUploadError,
  readRecordingAudio,
  RecordingRejectedError,
} from './audio-upload';
import {
  defaultPreferences,
  type Recording,
  type RecordingSummary,
  type RecordingUpdate,
  type Task,
} from '../shared/contracts';
import {
  TranscriptionError,
  type Backend,
  type LoadProgress,
} from '../transcription/protocol';
import { transcribeSlices } from '../transcription/full-pass';
import { filterSegments } from '../transcription/hallucination';
import { LiveCaptioner, type LiveState } from '../transcription/live';
import {
  activateWhisperModel,
  releaseWhisperModel,
  type WhisperModelClient,
} from '../transcription/model-controller';
import { splitSentences, type Candidate } from '../tasks/extract';
import {
  dismissed,
  emptySession,
  recordingDay,
  restoredSession,
  savedForm,
  taskFrom,
  withFound,
  type SuggestionPhase,
  type SuggestionSession,
} from '../tasks/suggestions';
import { TaskExtractor } from '../tasks/task-extractor';
import { getTaskModelClient } from '../tasks/task-model-client';
import { TaskSuggestions } from './task-suggestions';
import { CloseRecordingDialog } from './close-recording-dialog';
import { ConsentDialog } from './consent-dialog';
import { PermissionDialog } from './permission-dialog';
import { getWorkspaceApi, unwrap } from './preview-api';
import { suggestRecordingTitle } from './title-suggestion';
import { RecordingTitle } from './recording-title';

type Props = {
  api?: CatchApi;
  preview?: boolean;
  onModelSwitchAvailabilityChange?: (available: boolean) => void;
};
type Capture = {
  startedAt: number;
  microphone: MicrophoneCapture;
  upload: AudioUpload;
};
type RecordingPatch = Pick<
  RecordingUpdate,
  'title' | 'status' | 'transcript' | 'error' | 'tasks' | 'suggestions'
>;
type Captions = {
  recordingId: string | null;
  state: LiveState;
  loading: boolean;
  unavailable: boolean;
  download: LoadProgress | null;
};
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

export function RecordingWorkspace({
  api,
  preview,
  onModelSwitchAvailabilityChange,
}: Props) {
  const isPreview = preview ?? !window.api;
  const titleId = useId();
  const [client, setClient] = useState<CatchApi | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [history, setHistory] = useState<RecordingSummary[]>([]);
  const [selected, setSelected] = useState<Recording | null>(null);
  const [title, setTitle] = useState(defaultLectureTitle);
  const [titleSuggestions, setTitleSuggestions] = useState<
    Record<string, string | null>
  >({});
  const offeredTitle = useRef(new Set<string>());
  const [capture, setCapture] = useState<Capture | null>(null);
  // Mirrors `capture` for callbacks that outlive a render: device loss and
  // unmount must reach the live microphone, not a stale closure.
  const captureRef = useRef<Capture | null>(null);
  const startingCapture = useRef<AbortController | null>(null);
  const powerEpoch = useRef(0);
  const powerInterrupted = useRef<() => void>(() => {});
  const [sleepInterrupted, setSleepInterrupted] = useState(false);
  const [level, setLevel] = useState(0);
  // Playable clips read back from storage for this session's recordings,
  // keyed by recording id; revoked on unmount.
  const [clips, setClips] = useState<
    Record<string, { url: string; blob: Blob }>
  >({});
  const [transcribing, setTranscribing] = useState<{
    recordingId: string;
    download: LoadProgress | null;
  } | null>(null);
  const transcriptionActive = useRef(false);
  const [backends, setBackends] = useState<Record<string, Backend>>({});
  const [live, setLive] = useState(defaultPreferences.liveTranscript);
  const liveId = useId();
  const captionerRef = useRef<LiveCaptioner | null>(null);
  const activeWhisper = useRef<WhisperModelClient | null>(null);
  const modelSwitchAvailability = useRef(onModelSwitchAvailabilityChange);
  // Captions for the current capture (recordingId null), then for the
  // recording it became until the full pass replaces them.
  const [captions, setCaptions] = useState<Captions | null>(null);
  // Mirrors `suggestions` for the background transcription, which outlives the
  // render that started it.
  const suggestionsRef = useRef<Record<string, SuggestionSession>>({});
  // Task suggestions by recording id, in memory for this session. `null` key
  // while recording, before the recording has an id.
  const [liveSuggestions, setLiveSuggestions] =
    useState<SuggestionSession | null>(null);
  // Mirrors `liveSuggestions` as soon as it changes, for Stop: it reads the
  // list after awaiting the audio save, when its render's copy may be stale.
  const liveSuggestionsRef = useRef<SuggestionSession | null>(null);
  const updateLiveSuggestions = (
    update:
      | SuggestionSession
      | null
      | ((previous: SuggestionSession | null) => SuggestionSession | null),
  ) => {
    liveSuggestionsRef.current =
      typeof update === 'function'
        ? update(liveSuggestionsRef.current)
        : update;
    setLiveSuggestions(liveSuggestionsRef.current);
  };
  const [suggestions, setSuggestions] = useState<
    Record<string, SuggestionSession>
  >({});
  const [taskModelPercent, setTaskModelPercent] = useState<number | null>(null);
  const liveExtractor = useRef<TaskExtractor | null>(null);
  // Recordings whose transcript pass hasn't saved yet.
  const finalizing = useRef(new Set<string>());
  // A transcript pass whose save failed. Storage still says processing, so
  // every later save of that recording carries it until one succeeds;
  // otherwise that save's result would replace the transcript on screen.
  const unsavedFinish = useRef(new Map<string, RecordingPatch>());
  const liveTaskRun = useRef(0);
  const releaseLiveTasks = useRef<(() => void) | null>(null);
  const clipUrls = useRef<string[]>([]);
  const deviceLost = useRef<() => void>(() => {});
  const uploadFailed = useRef<(error: AudioUploadError) => void>(() => {});
  const mounted = useRef(false);
  const [elapsed, setElapsed] = useState(0);
  const [consent, setConsent] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const leaving = useRef(false);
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
  const shownSuggestions =
    mode === 'recording'
      ? liveSuggestions
      : selected
        ? (suggestions[selected.id] ?? null)
        : null;
  const shownCaptions =
    captions &&
    ((mode === 'recording' && captions.recordingId === null) ||
      (mode === 'processing' && captions.recordingId === selected?.id))
      ? captions
      : null;
  const captionText =
    shownCaptions &&
    (shownCaptions.state.committed || shownCaptions.state.provisional)
      ? shownCaptions.state
      : null;
  const captionDownload =
    shownCaptions?.download &&
    shownCaptions.download.total > 0 &&
    shownCaptions.download.loaded < shownCaptions.download.total
      ? Math.floor(
          (shownCaptions.download.loaded / shownCaptions.download.total) * 100,
        )
      : null;
  const captionLabel = !shownCaptions
    ? null
    : mode === 'processing'
      ? 'Live captions · finishing the full transcript'
      : shownCaptions.unavailable
        ? 'Live captions unavailable'
        : shownCaptions.loading
          ? captionDownload === null
            ? 'Live · loading speech model'
            : `Live · loading speech model ${captionDownload}%`
          : shownCaptions.state.lagMs === null
            ? 'Live · listening'
            : `Live · ~${(shownCaptions.state.lagMs / 1000).toFixed(1)} s behind`;

  useEffect(() => {
    modelSwitchAvailability.current = onModelSwitchAvailabilityChange;
  }, [onModelSwitchAvailabilityChange]);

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
      const preferredModel = preferences.ok
        ? preferences.value.transcriptionModel
        : defaultPreferences.transcriptionModel;
      activeWhisper.current = await activateWhisperModel(preferredModel);
      if (!alive) return;
      setClient(nextApi);
      setHistory(unwrap(recordings));
      setConsent(preferences.ok && preferences.value.consentAccepted);
      setConsentOpen(!preferences.ok || !preferences.value.consentAccepted);
      setLive(
        preferences.ok
          ? preferences.value.liveTranscript
          : defaultPreferences.liveTranscript,
      );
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
    onModelSwitchAvailabilityChange?.(
      loaded && !busy && mode === 'idle' && !transcribing,
    );
  }, [busy, loaded, mode, onModelSwitchAvailabilityChange, transcribing]);

  useEffect(
    () =>
      client?.onPowerStateChange(() => {
        powerEpoch.current++;
        powerInterrupted.current();
      }),
    [client],
  );

  // Closing, quitting or reloading would end the recording unsaved. Blocking
  // the unload makes Electron cancel it silently, so the workspace asks.
  useEffect(() => {
    if (!capture) return;
    const block = (event: BeforeUnloadEvent) => {
      if (leaving.current) return;
      event.preventDefault();
      setCloseOpen(true);
    };
    window.addEventListener('beforeunload', block);
    return () => window.removeEventListener('beforeunload', block);
  }, [capture]);

  useEffect(
    () => () => {
      const wasRecording = Boolean(captureRef.current);
      startingCapture.current?.abort();
      captureRef.current?.microphone.cancel();
      void captureRef.current?.upload.cancel();
      captureRef.current = null;
      captionerRef.current?.cancel();
      captionerRef.current = null;
      liveExtractor.current?.cancel();
      liveExtractor.current = null;
      for (const url of clipUrls.current) URL.revokeObjectURL(url);
      clipUrls.current = [];
      if (!wasRecording && !transcriptionActive.current)
        modelSwitchAvailability.current?.(true);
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
        caught instanceof MicrophoneError ||
          caught instanceof RecordingRejectedError
          ? caught.message
          : caught instanceof AudioUploadError
            ? `The recording could not be saved. ${caught.message}`
            : 'The action could not be completed. Please retry.',
      );
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  };

  // Only the permission dialog passes `permitted`, so every recording needs
  // the professor-permission confirmation for that lecture (#86).
  const start = (permitted = false) =>
    perform(async () => {
      if (!client || !loaded || mode !== 'idle' || selected) return;
      const epoch = powerEpoch.current;
      const checkPower = () => {
        if (powerEpoch.current !== epoch)
          throw new MicrophoneError('interrupted');
      };
      // Recheck the source of truth at the start boundary, not just the button.
      const preferences = unwrap(await client.getPreferences());
      if (!mounted.current) return;
      checkPower();
      setConsent(preferences.consentAccepted);
      if (!preferences.consentAccepted) {
        setConsentOpen(true);
        return;
      }
      if (!title.trim()) return;
      if (!permitted) {
        setPermissionOpen(true);
        return;
      }
      setSleepInterrupted(false);
      setElapsed(0);
      const whisper = await activateWhisperModel(
        preferences.transcriptionModel,
      );
      checkPower();
      if (!mounted.current) return;
      activeWhisper.current = whisper;
      // macOS shows its own prompt here; other platforms resolve true.
      const granted = unwrap(await client.requestMicrophoneAccess());
      if (!mounted.current) return;
      checkPower();
      if (!granted) throw new MicrophoneError('permission-denied');
      const startedAt = Date.now();
      const captioner = live ? startCaptions(whisper, startedAt) : null;
      // Chunks stream to storage as they are recorded. The upload is created
      // once the recorder's format is known; anything earlier waits here.
      let upload: AudioUpload | undefined;
      const early: Blob[] = [];
      let microphone: MicrophoneCapture;
      const controller = new AbortController();
      startingCapture.current = controller;
      try {
        microphone = await startMicrophone({
          signal: controller.signal,
          onDuration: setElapsed,
          onLevel: setLevel,
          onDeviceLost: () => deviceLost.current(),
          onPcm: captioner
            ? (block, timing) => captioner.push(block, timing)
            : undefined,
          onChunk: (chunk) =>
            upload ? upload.append(chunk) : early.push(chunk),
        });
      } catch (caught) {
        captioner?.cancel();
        setCaptions(null);
        stopLiveTasks();
        updateLiveSuggestions(null);
        throw caught;
      } finally {
        startingCapture.current = null;
      }
      upload = new AudioUpload(
        client,
        {
          mimeType: microphone.mimeType,
          startedAt,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        (failure) => uploadFailed.current(failure),
      );
      for (const chunk of early) upload.append(chunk);
      if (!mounted.current || epoch !== powerEpoch.current) {
        microphone.cancel();
        captioner?.cancel();
        stopLiveTasks();
        void upload.cancel();
        return;
      }
      captionerRef.current = captioner;
      const next = { startedAt, microphone, upload };
      captureRef.current = next;
      setCapture(next);
      setSelected(null);
    });

  const stop = (afterStop?: string) =>
    perform(async () => {
      const current = captureRef.current;
      if (!current || !client) return;
      const captioner = captionerRef.current;
      const clip = await current.microphone.stop();
      // Cancel/unmount owns disposal while the worklet tail is draining.
      if (!mounted.current || captureRef.current !== current) return;
      captionerRef.current = null;
      captureRef.current = null;
      let recording: Recording;
      try {
        recording = await current.upload.finish({
          durationMs: clip.durationMs,
          speechMs: clip.speechMs,
          title: title.trim(),
        });
      } catch (caught) {
        captioner?.cancel();
        // No recording to attach them to, so stop the model's queued work.
        stopLiveTasks();
        updateLiveSuggestions(null);
        if (mounted.current) {
          setCapture(null);
          setLevel(0);
          setCaptions(null);
        }
        throw caught;
      }
      // The tail of the live captions, used only if the full pass fails.
      const liveText = captioner
        ? captioner
            .finish()
            .then((segments) => segments.map(({ text }) => text).join(' '))
        : Promise.resolve('');
      if (!mounted.current) return;
      setHistory((previous) => [recording, ...previous]);
      setCapture(null);
      setLevel(0);
      setSelected(recording);
      setCaptions(
        (previous) => previous && { ...previous, recordingId: recording.id },
      );
      if (afterStop) setError(afterStop);
      // Live suggestions carry over to the recording they came from. The pass
      // after Stop covers anything the live extractor hadn't reached. The model
      // is freed meanwhile: decoding a 75-minute recording for Whisper took
      // over 1 GB, which on an 8 GB laptop didn't fit beside it. findTasks
      // loads it again, which takes a few seconds.
      stopLiveTasks();
      const session = liveSuggestionsRef.current ?? emptySession('idle');
      suggestionsRef.current = {
        ...suggestionsRef.current,
        [recording.id]: session,
      };
      setSuggestions(suggestionsRef.current);
      updateLiveSuggestions(null);
      const whisper = activeWhisper.current;
      if (whisper) void transcribe(recording, liveText, whisper);
    });
  deviceLost.current = () =>
    void stop(new MicrophoneError('device-lost').message);
  powerInterrupted.current = () => {
    if (!captureRef.current && !startingCapture.current) return;
    setSleepInterrupted(true);
    setCloseOpen(false);
    startingCapture.current?.abort();
    // stop() releases tracks synchronously, before encoder/storage awaits.
    // The action lock and microphone's shared Stop promise deduplicate wake
    // notifications arriving while the interrupted recording is finalizing.
    if (captureRef.current) void stop();
  };
  // Storage rejected a chunk: stop capturing audio that cannot be saved.
  uploadFailed.current = (failure) => {
    if (!captureRef.current) return;
    cancel();
    setError(`The recording could not be saved. ${failure.message}`);
  };

  // The model holds gigabytes, so it is freed as soon as nothing needs it.
  const holdTaskModel = () => getTaskModelClient().hold();

  const stopLiveTasks = () => {
    liveTaskRun.current++;
    liveExtractor.current?.cancel();
    liveExtractor.current = null;
    releaseLiveTasks.current?.();
    releaseLiveTasks.current = null;
  };

  // Detected tasks while recording, only where the device can spare it. Elsewhere
  // the files still download now, but the model starts only for the pass after
  // Stop, so it takes no memory while recording.
  const startLiveTasks = (startedAt: number) => {
    const taskModel = getTaskModelClient();
    const day = recordingDay(
      startedAt,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    const heard: string[] = [];
    let forward: (text: string) => void = (text) => {
      heard.push(text);
    };
    const run = ++liveTaskRun.current;
    releaseLiveTasks.current = holdTaskModel();
    updateLiveSuggestions(emptySession('loading'));
    setTaskModelPercent(null);
    const unsubscribe = taskModel.onProgress(({ loaded, total }) =>
      setTaskModelPercent(
        total > 0 ? Math.floor((loaded / total) * 100) : null,
      ),
    );
    void taskModel
      .prepare()
      .then(async (live) => {
        if (!live || !mounted.current || liveTaskRun.current !== run)
          return false;
        if ((await taskModel.load()) === 'webgpu') return true;
        // The GPU session fell back to WASM, which would compete with captions
        // on the CPU. Free it until the pass after Stop.
        if (liveTaskRun.current === run) {
          releaseLiveTasks.current?.();
          releaseLiveTasks.current = null;
        }
        return false;
      })
      .then(
        (live) => {
          // Stopped or cancelled while the model was loading.
          if (!mounted.current || liveTaskRun.current !== run) return;
          updateLiveSuggestions(
            (previous) =>
              previous && {
                ...previous,
                phase: live ? 'listening' : 'waiting',
              },
          );
          if (!live) {
            forward = () => {};
            return;
          }
          const extractor = new TaskExtractor(taskModel.generate, (found) =>
            updateLiveSuggestions(
              (previous) => previous && withFound(previous, found, day),
            ),
          );
          liveExtractor.current = extractor;
          forward = (text) => extractor.push(text);
          for (const text of heard) forward(text);
        },
        () => {
          // Closing the model rejects what was waiting on it.
          if (liveTaskRun.current !== run) return;
          updateLiveSuggestions(
            (previous) => previous && { ...previous, phase: 'unavailable' },
          );
        },
      )
      .finally(unsubscribe);
    return (text: string) => forward(text);
  };

  // Warms the model so captions are not held up by loading, and reports
  // first-run download progress alongside the captions.
  const startCaptions = (whisper: WhisperModelClient, startedAt: number) => {
    const onSegment = startLiveTasks(startedAt);
    // Numbers and device names only, for tuning against real rooms and GPUs.
    const diagnostics = import.meta.env.DEV && import.meta.env.MODE !== 'test';
    const captioner = new LiveCaptioner(
      whisper,
      (state) => setCaptions((previous) => previous && { ...previous, state }),
      {
        onSegment,
        ...(diagnostics
          ? {
              onCommit: (diagnostic) =>
                console.debug('[live] commit', diagnostic),
            }
          : {}),
      },
    );
    setCaptions({
      recordingId: null,
      state: { committed: '', provisional: '', lagMs: null },
      loading: true,
      unavailable: false,
      download: null,
    });
    const unsubscribe = whisper.onProgress((download) =>
      setCaptions((previous) => previous && { ...previous, download }),
    );
    void whisper
      .load()
      .then(
        (info) => {
          // The worker picks the same adapter the renderer sees.
          if (diagnostics)
            void navigator.gpu?.requestAdapter().then((adapter) =>
              console.debug('[live] model', {
                ...info,
                gpuVendor: adapter?.info.vendor ?? null,
                gpuArchitecture: adapter?.info.architecture ?? null,
              }),
            );
          setCaptions(
            (previous) => previous && { ...previous, loading: false },
          );
        },
        () =>
          setCaptions(
            (previous) =>
              previous && { ...previous, loading: false, unavailable: true },
          ),
      )
      .finally(unsubscribe);
    return captioner;
  };

  const toggleLive = (checked: boolean) => {
    setLive(checked);
    void client?.setPreferences({ liveTranscript: checked }).then((result) => {
      if (!result.ok && mounted.current) setError(result.error.message);
    });
  };

  const cancel = () => {
    captureRef.current?.microphone.cancel();
    void captureRef.current?.upload.cancel();
    captureRef.current = null;
    captionerRef.current?.cancel();
    captionerRef.current = null;
    stopLiveTasks();
    updateLiveSuggestions(null);
    setCaptions(null);
    setCapture(null);
    setElapsed(0);
    setLevel(0);
  };

  const replaceRecording = (recording: Recording) => {
    setHistory((previous) =>
      previous.map((item) =>
        item.id === recording.id && item.revision <= recording.revision
          ? recording
          : item,
      ),
    );
    setSelected((previous) =>
      previous?.id === recording.id && previous.revision <= recording.revision
        ? recording
        : previous,
    );
  };

  // Playable audio for a stored recording, read back once per session.
  const loadClip = async (recording: Recording) => {
    const existing = clips[recording.id];
    if (existing) return existing.blob;
    if (!client) throw new Error('Workspace unavailable');
    const blob = await readRecordingAudio(client, recording);
    const url = URL.createObjectURL(blob);
    clipUrls.current.push(url);
    if (mounted.current)
      setClips((previous) => ({ ...previous, [recording.id]: { url, blob } }));
    return blob;
  };

  // Updates the ref first so a save reading it right after sees the change.
  const updateSession = (
    id: string,
    update: (session: SuggestionSession) => SuggestionSession,
  ) => {
    suggestionsRef.current = {
      ...suggestionsRef.current,
      [id]: update(suggestionsRef.current[id] ?? emptySession('idle')),
    };
    setSuggestions(suggestionsRef.current);
  };

  // Suggestions as saved with the recording, read when the save is sent so a
  // retry after CONFLICT carries the newest ones.
  const savedSuggestions = (id: string) => {
    const session = suggestionsRef.current[id];
    return session ? { suggestions: savedForm(session) } : {};
  };

  // Saves with the revision the update is based on. A CONFLICT means the
  // recording changed meanwhile: reload it and apply once more. A patch that
  // adds tasks is a function of the copy it applies to, so the retry adds to
  // the fresh task list instead of overwriting it with a stale one. `saved`
  // tells callers whether storage has it; on failure `recording` is only the
  // local view.
  const save = async (
    recording: Recording,
    patch: RecordingPatch | ((base: Recording) => RecordingPatch),
  ): Promise<{ recording: Recording; saved: boolean }> => {
    const patchFor = (base: Recording) => ({
      ...unsavedFinish.current.get(recording.id),
      ...(typeof patch === 'function' ? patch(base) : patch),
    });
    if (!client)
      return {
        recording: { ...recording, ...patchFor(recording) },
        saved: true,
      };
    const attempt = (base: Recording) =>
      client.updateRecording({
        id: base.id,
        baseRevision: base.revision,
        ...patchFor(base),
      });
    let result = await attempt(recording);
    if (!result.ok && result.error.code === 'CONFLICT') {
      const fresh = await client.getRecording(recording.id);
      if (fresh.ok) result = await attempt(fresh.value);
    }
    if (result.ok) {
      unsavedFinish.current.delete(recording.id);
      return { recording: result.value, saved: true };
    }
    if (mounted.current)
      setError(`Your changes could not be saved. ${result.error.message}`);
    // Unsaved tasks stay out of the list; callers keep them pending instead.
    return {
      recording: {
        ...recording,
        ...patchFor(recording),
        tasks: recording.tasks,
      },
      saved: false,
    };
  };

  // Runs in the background after Stop; the recording shows as processing
  // until the worker answers, then tasks are suggested from the transcript.
  const transcribe = async (
    recording: Recording,
    liveText: Promise<string> = Promise.resolve(''),
    whisper: WhisperModelClient,
  ) => {
    // Until this pass has saved, an added task waits in `accepted` and is
    // saved with the transcript (see addSuggestion).
    finalizing.current.add(recording.id);
    transcriptionActive.current = true;
    setTranscribing({ recordingId: recording.id, download: null });
    const unsubscribe = whisper.onProgress((download) =>
      setTranscribing((current) =>
        current?.recordingId === recording.id
          ? { ...current, download }
          : current,
      ),
    );
    let patch: RecordingPatch;
    let suggestedTitle: string | null = null;
    let spoken: string[] = [];
    try {
      const samples = await decodeForWhisper(await loadClip(recording));
      // Stretches without speech never reach the model, which would invent
      // text for noise; a clip with none at all has no result.
      const map = speechMap(samples);
      const minSpeechMs = defaultSegmenterOptions.minSpeechMs;
      const result = await transcribeSlices(whisper, samples, map);
      // The full pass replaces live captions; they only fill in for an
      // empty result.
      spoken = result
        ? filterSegments(result.segments, map, minSpeechMs).map(
            (segment) => segment.text,
          )
        : [];
      const text = spoken.join(' ') || (await liveText);
      if (text) suggestedTitle = suggestRecordingTitle(text);
      // A pass that hears nothing must not erase text already saved for this
      // recording, e.g. by an earlier pass or the student's edits (#8, #12).
      if (!text && recording.transcript && mounted.current)
        setError(
          'No new speech was recognized. The earlier transcript was kept.',
        );
      patch = {
        status: 'ready',
        transcript: text || recording.transcript,
        error: null,
      };
      if (result)
        setBackends((previous) => ({
          ...previous,
          [recording.id]: result.backend,
        }));
    } catch (caught) {
      const message =
        caught instanceof TranscriptionError
          ? caught.message
          : 'Transcription failed. Please retry.';
      const fallback = await liveText;
      patch = fallback
        ? { status: 'ready', transcript: fallback, error: null }
        : { status: 'failed', error: { code: 'INTERNAL', message } };
      if (mounted.current)
        setError(
          fallback ? `Showing the live captions instead. ${message}` : message,
        );
    } finally {
      unsubscribe();
    }
    // Saved even if the workspace has closed, so the result is not lost. Tasks
    // added before or during a save go in with it; anything added while it was
    // running goes in with the next, until none are left. A failed save leaves
    // them in `accepted`, still shown as not saved, and the next Add retries.
    // Live suggestions, and any dismissed meanwhile, go in the same way, so
    // the transcript and what was found in it are saved together.
    let sent: SuggestionSession | undefined;
    const withSuggestions = (rest: RecordingPatch): RecordingPatch => {
      sent = suggestionsRef.current[recording.id];
      return { ...rest, ...savedSuggestions(recording.id) };
    };
    const unsent = () => {
      const session = suggestionsRef.current[recording.id];
      return Boolean(
        session &&
        (session.found !== sent?.found || session.answered !== sent?.answered),
      );
    };
    const added = acceptedFor(recording.id);
    let { recording: saved, saved: ok } = await save(recording, (base) =>
      withSuggestions(
        added.length ? { ...patch, tasks: [...base.tasks, ...added] } : patch,
      ),
    );
    if (ok) clearAccepted(recording.id, added);
    else unsavedFinish.current.set(recording.id, patch);
    let late = acceptedFor(recording.id);
    while (ok && (late.length || unsent())) {
      const batch = late;
      ({ recording: saved, saved: ok } = await save(saved, (base) =>
        withSuggestions(
          batch.length ? { tasks: [...base.tasks, ...batch] } : {},
        ),
      ));
      if (ok) clearAccepted(recording.id, batch);
      late = acceptedFor(recording.id);
    }
    // Synchronous with the last check above, so no Add lands in between.
    finalizing.current.delete(recording.id);
    transcriptionActive.current = false;
    if (!mounted.current) modelSwitchAvailability.current?.(true);
    if (!mounted.current) return;
    setTranscribing(null);
    setCaptions((previous) =>
      previous?.recordingId === recording.id ? null : previous,
    );
    replaceRecording(saved);
    if (
      ok &&
      suggestedTitle &&
      recording.title === defaultLectureTitle &&
      saved.title === defaultLectureTitle &&
      !offeredTitle.current.has(saved.id)
    ) {
      offeredTitle.current.add(saved.id);
      setTitleSuggestions((previous) => ({
        ...previous,
        [saved.id]: suggestedTitle,
      }));
    }
    if (saved.status === 'ready' && saved.transcript)
      // The transcript is fed a sentence at a time: a full-pass segment is a
      // whole speech slice (up to 28 s), and without one (the live-caption
      // fallback, or text kept from earlier) a long lecture would become one
      // prompt the model can't answer.
      void findTasks(
        saved,
        spoken.length
          ? spoken.flatMap(splitSentences)
          : splitSentences(saved.transcript),
      );
    else setPhase(saved.id, 'idle');
  };

  const setPhase = (id: string, phase: SuggestionPhase) =>
    updateSession(id, (session) => ({ ...session, phase }));

  const acceptedFor = (id: string) =>
    suggestionsRef.current[id]?.accepted ?? [];

  // Added tasks a failed save left out go in with any save that stores the
  // suggestion list, where they already count as answered; otherwise reopening
  // the recording would lose them. `pending` is what to clear once it saves;
  // `tasks` skips any a concurrent save already stored.
  const withAccepted = (id: string, base: Recording) => {
    const pending = acceptedFor(id);
    const tasks = [
      ...base.tasks,
      ...pending.filter(
        (task) => !base.tasks.some((stored) => stored.id === task.id),
      ),
    ];
    return { pending, tasks };
  };

  const clearAccepted = (id: string, saved: Task[]) => {
    if (!saved.length) return;
    updateSession(id, (session) => ({
      ...session,
      accepted: session.accepted.filter(
        (task) => !saved.some(({ id: savedId }) => savedId === task.id),
      ),
    }));
  };

  // Runs after the transcript is saved, so a long lecture on a slow machine
  // isn't held in "processing". What the full transcript yields replaces the
  // live suggestions, unless this pass failed.
  const findTasks = async (recording: Recording, spoken: string[]) => {
    const taskModel = getTaskModelClient();
    const release = holdTaskModel();
    // On an 8 GB laptop the task model only fits once Whisper has let go. Whisper
    // reloads from its cache at the next recording.
    if (
      !captureRef.current &&
      !releaseLiveTasks.current &&
      !transcriptionActive.current
    )
      await releaseWhisperModel();
    setPhase(recording.id, 'finding');
    const day = recordingDay(recording.startedAt, recording.timeZone);
    let found: Candidate[] | null = null;
    // With live captions off, the first download starts here. Show it, or a
    // ~570 MB download looks like a stuck "Finding tasks" on a slow network.
    const unsubscribe = taskModel.onProgress(({ loaded, total }) => {
      if (!mounted.current || total <= 0) return;
      setTaskModelPercent(Math.floor((loaded / total) * 100));
      setPhase(recording.id, loaded < total ? 'loading' : 'finding');
    });
    try {
      await taskModel.load().finally(unsubscribe);
      setPhase(recording.id, 'finding');
      const extractor = new TaskExtractor(taskModel.generate);
      for (const text of spoken) extractor.push(text);
      const tasks = await extractor.finish();
      if (!extractor.failures) found = tasks;
    } catch {
      found = null;
    }
    release();
    if (!mounted.current) return;
    updateSession(recording.id, (session) => {
      // Saved tasks go in with their deadlines rather than as answered
      // titles, so the same title due on another day is still suggested.
      const next = found
        ? withFound(session, found, day, undefined, recording.tasks)
        : session;
      return {
        ...next,
        phase: found || next.items.length ? 'idle' : 'unavailable',
      };
    });
    const session = suggestionsRef.current[recording.id];
    if (
      !unsavedFinish.current.has(recording.id) &&
      !acceptedFor(recording.id).length &&
      (!found ||
        !session ||
        JSON.stringify(savedForm(session)) ===
          JSON.stringify(recording.suggestions))
    )
      return;
    // Its own save, after the transcript's, so a long lecture isn't held in
    // "processing" while the model runs. Quitting before it keeps the live
    // suggestions saved with the transcript.
    let carried: Task[] = [];
    const { recording: saved, saved: ok } = await save(recording, (base) => {
      const { pending, tasks } = withAccepted(recording.id, base);
      carried = pending;
      return { tasks, ...savedSuggestions(recording.id) };
    });
    if (!ok) return;
    clearAccepted(recording.id, carried);
    if (mounted.current) replaceRecording(saved);
  };

  const addSuggestion = (id: string) =>
    perform(async () => {
      if (mode === 'recording' || !selected) {
        updateLiveSuggestions((previous) => {
          const item = previous?.items.find((entry) => entry.id === id);
          return previous && item
            ? {
                ...dismissed(previous, id),
                accepted: [...previous.accepted, taskFrom(item)],
              }
            : previous;
        });
        return;
      }
      const session = suggestions[selected.id];
      const item = session?.items.find((entry) => entry.id === id);
      if (!session || !item) return;
      const next = dismissed(session, id);
      // Keyed on the pass, not on `selected.status`: the status a render sees
      // can lag the pass, and a failed recording has no pass left to save it.
      if (finalizing.current.has(selected.id)) {
        updateSession(selected.id, () => ({
          ...next,
          accepted: [...next.accepted, taskFrom(item)],
        }));
        return;
      }
      // Tasks a failed save left pending go in with this one. The task and
      // its suggestion leaving the list are saved together.
      let pending: Task[] = [];
      const { recording: saved, saved: ok } = await save(selected, (base) => {
        const carried = withAccepted(selected.id, base);
        pending = carried.pending;
        return {
          tasks: [...carried.tasks, taskFrom(item)],
          suggestions: savedForm(
            dismissed(suggestionsRef.current[selected.id] ?? session, id),
          ),
        };
      });
      // On failure the suggestion stays so the student can add it again.
      if (!ok) return;
      clearAccepted(selected.id, pending);
      updateSession(selected.id, (current) => dismissed(current, id));
      if (mounted.current) replaceRecording(saved);
    });

  const dismissSuggestion = async (id: string) => {
    if (mode === 'recording' || !selected) {
      updateLiveSuggestions((previous) => previous && dismissed(previous, id));
      return;
    }
    updateSession(selected.id, (session) => dismissed(session, id));
    // The transcript pass saves it with the transcript instead, so this save
    // can't race that one and show the recording as processing again.
    if (finalizing.current.has(selected.id)) return;
    // A failed save keeps the dismissal in memory; the next save carries it.
    let carried: Task[] = [];
    const { recording: saved, saved: ok } = await save(selected, (base) => {
      const { pending, tasks } = withAccepted(selected.id, base);
      carried = pending;
      return { tasks, ...savedSuggestions(selected.id) };
    });
    if (!ok) return;
    clearAccepted(selected.id, carried);
    if (mounted.current) replaceRecording(saved);
  };

  const retryTranscription = () =>
    perform(async () => {
      if (!selected || selected.status !== 'failed') return;
      if (!client) return;
      const preferences = unwrap(await client.getPreferences());
      const whisper = await activateWhisperModel(
        preferences.transcriptionModel,
      );
      activeWhisper.current = whisper;
      const { recording } = await save(selected, {
        status: 'processing',
        error: null,
      });
      if (!mounted.current) return;
      replaceRecording(recording);
      void transcribe(recording, Promise.resolve(''), whisper);
    });

  const selectRecording = (id: string) =>
    perform(async () => {
      if (!client || mode !== 'idle') return;
      const result = unwrap(await client.getRecording(id));
      if (!mounted.current) return;
      // Suggestions saved by an earlier session come back once; after that the
      // in-memory session is newer than what was loaded.
      const saved = result.suggestions;
      if (
        !suggestionsRef.current[id] &&
        (saved.pending.length || saved.answered.length)
      )
        updateSession(id, () => restoredSession(saved));
      setSelected(result);
    });

  const startNewLecture = () => {
    setSelected(null);
    setElapsed(0);
    setTitle(defaultLectureTitle);
  };

  const dismissTitle = (id: string) => {
    offeredTitle.current.add(id);
    setTitleSuggestions((previous) => ({ ...previous, [id]: null }));
  };

  const renameRecording = (nextTitle: string) =>
    perform(async () => {
      if (!selected || mode !== 'idle' || !nextTitle.trim()) return;
      let conflict = false;
      const { recording, saved } = await save(selected, (base) => {
        // Retry other background changes, but require another explicit save if
        // someone changed the title since this editor loaded it.
        conflict = base.title !== selected.title;
        return conflict ? {} : { title: nextTitle.trim() };
      });
      if (!saved || !mounted.current) return;
      replaceRecording(recording);
      if (conflict) {
        setError(
          'The title changed since it was loaded. Review the latest title and save again.',
        );
        return;
      }
      dismissTitle(selected.id);
    });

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
      {sleepInterrupted && (
        <p role="status" className="my-3 text-sm text-muted-foreground">
          Sleep interrupted recording. Capture will not restart automatically.
          Review any saved audio, then start a new lecture when ready.
        </p>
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
                        ? 'Loading speech model (model files download once)…'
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
          {selected ? (
            <RecordingTitle
              key={`${selected.id}-${selected.title}`}
              title={selected.title}
              suggestion={titleSuggestions[selected.id] ?? null}
              disabled={busy || mode !== 'idle'}
              onSave={(nextTitle) => void renameRecording(nextTitle)}
              onDismiss={() => dismissTitle(selected.id)}
            />
          ) : (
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
                value={title}
                disabled={busy || mode !== 'idle'}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
          )}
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
                      aria-label="Speech model loading"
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
                {selected?.status === 'failed' &&
                  selected.audio.byteLength > 0 && (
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
                    !loaded || busy || Boolean(selected) || !title.trim()
                  }
                  onClick={() => void start()}
                >
                  <Mic />
                  Start recording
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
          <div className="flex items-center gap-2 px-1.5 md:ml-auto">
            <Switch
              id={liveId}
              size="sm"
              checked={live}
              disabled={!loaded || busy || mode !== 'idle'}
              onCheckedChange={toggleLive}
            />
            <Label
              htmlFor={liveId}
              className="text-[11px] font-normal text-muted-foreground"
            >
              Live captions
            </Label>
          </div>
          <Button
            variant="link"
            size="sm"
            className="h-auto p-1.5 text-[11px]"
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
            {captionLabel ? (
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {captionLabel}
              </span>
            ) : (
              selected?.transcript && (
                <span className="text-[11px] text-muted-foreground">
                  {backends[selected.id]
                    ? `Transcribed on this device · ${backends[selected.id] === 'webgpu' ? 'GPU' : 'CPU'}`
                    : isPreview
                      ? 'Sample transcript'
                      : null}
                </span>
              )
            )}
          </div>
          {captionText ? (
            // Not a live region: captions change several times a second.
            <p className="text-sm leading-8 wrap-anywhere">
              {captionText.committed}
              {captionText.committed && captionText.provisional && ' '}
              <span className="text-muted-foreground">
                {captionText.provisional}
              </span>
            </p>
          ) : selected?.status === 'ready' && !selected.transcript ? (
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
                    ? shownCaptions && !shownCaptions.unavailable
                      ? 'Captions will appear here as you speak.'
                      : 'Your transcript will appear after you stop.'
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
          {shownSuggestions && (
            <TaskSuggestions
              phase={shownSuggestions.phase}
              percent={taskModelPercent}
              items={shownSuggestions.items}
              added={shownSuggestions.accepted}
              overflow={shownSuggestions.overflow}
              disabled={busy}
              onAdd={(id) => void addSuggestion(id)}
              onDismiss={(id) => void dismissSuggestion(id)}
            />
          )}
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
          ) : shownSuggestions?.items.length ||
            shownSuggestions?.accepted.length ? null : (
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
      <PermissionDialog
        open={permissionOpen}
        returnFocus={recordButton}
        onCancel={() => setPermissionOpen(false)}
        onConfirm={() => {
          setPermissionOpen(false);
          void start(true);
        }}
      />
      <CloseRecordingDialog
        open={closeOpen && capture !== null}
        returnFocus={stopButton}
        onKeep={() => setCloseOpen(false)}
        onClose={() => {
          leaving.current = true;
          window.close();
        }}
      />
    </div>
  );
}
