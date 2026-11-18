import { useEffect, useId, useState } from 'react';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Clock3,
  FileText,
  Flower2,
  Headphones,
  ListTodo,
  Mic,
  MoreHorizontal,
  PencilLine,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from './components/ui/alert';
import { Button } from './components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './components/ui/dialog';
import { Input } from './components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from './components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './components/ui/select';
import { Textarea } from './components/ui/textarea';
import { cn } from './lib/utils';
import {
  TranscriptionModelId,
  defaultTranscriptionModelId,
  getTranscriptionModel,
  transcriptionModels,
} from './transcription/model-catalog';
import {
  activateWhisperModel,
  inspectWhisperModel,
} from './transcription/model-controller';
import {
  TranscriptionError,
  type LoadProgress,
} from './transcription/protocol';
import { getWorkspaceApi } from './workspace/preview-api';
import { RecordingWorkspace } from './workspace/recording-workspace';

type Color =
  | 'sage'
  | 'pink'
  | 'lavender'
  | 'blue'
  | 'teal'
  | 'amber'
  | 'berry'
  | 'slate';
type Course = { name: string; color: Color };
type Session = {
  id: string;
  title: string;
  course: string;
  date: string;
  duration: string;
  notes: string;
  color: Color;
};
type Task = { id: string; title: string; course: string; done: boolean };
type Notebook = {
  sessions: Session[];
  tasks: Task[];
  name: string;
  courses: Course[];
};
type DialogKind = 'session' | 'task' | 'settings' | 'course' | null;
type View = 'Recording workspace' | 'My notebook' | 'To-dos';
type PendingModelDownload = {
  model: TranscriptionModelId;
  downloadBytes: number;
};

const storageKey = 'catch-notebook-v1';
// The filter's "no filter" value, so no course may use this name.
const allCourses = 'All courses';
const courseNameMax = 60;
const colorNames: Record<Color, string> = {
  sage: 'Sage',
  pink: 'Pink',
  lavender: 'Lavender',
  blue: 'Blue',
  teal: 'Teal',
  amber: 'Amber',
  berry: 'Berry',
  slate: 'Slate',
};
const colors = Object.keys(colorNames) as Color[];
const defaultCourses: Course[] = [
  { name: 'Computer science', color: 'sage' },
  { name: 'Design studies', color: 'pink' },
  { name: 'General', color: 'lavender' },
];
// Tailwind only generates classes it sees written out in full.
const colorClasses: Record<Color, string> = {
  sage: 'border-sage/25 bg-sage/10 text-sage',
  pink: 'border-pink/30 bg-pink/10 text-pink',
  lavender: 'border-lavender/30 bg-lavender/10 text-lavender',
  blue: 'border-blue/30 bg-blue/10 text-blue',
  teal: 'border-teal/30 bg-teal/10 text-teal',
  amber: 'border-amber/30 bg-amber/10 text-amber',
  berry: 'border-berry/30 bg-berry/10 text-berry',
  slate: 'border-slate/30 bg-slate/10 text-slate',
};
const dotClasses: Record<Color, string> = {
  sage: 'bg-sage',
  pink: 'bg-pink',
  lavender: 'bg-lavender',
  blue: 'bg-blue',
  teal: 'bg-teal',
  amber: 'bg-amber',
  berry: 'bg-berry',
  slate: 'bg-slate',
};
const sameName = (a: string, b: string) =>
  a.toLocaleLowerCase() === b.toLocaleLowerCase();
const nextColor = (courses: Course[]) =>
  colors.find((color) => !courses.some((course) => course.color === color)) ??
  colors[courses.length % colors.length];
const starter: Notebook = {
  name: 'Emily',
  courses: defaultCourses,
  sessions: [
    {
      id: 'sample-1',
      title: 'A little introduction to algorithms',
      course: 'Computer science',
      date: '2026-10-08T14:00:00',
      duration: '48 min',
      color: 'sage',
      notes:
        'Sample lecture notes\n\nThe big idea\nAn algorithm is a sequence of steps that solves a problem. Compare algorithms by how their time and space requirements grow with the input.\n\nThings to remember\n• Big O describes an upper bound on growth.\n• A linear search visits each item; binary search repeatedly halves a sorted list.\n• Consider the trade-off between readability and performance.\n\nNext time\nReview chapter 3 and work through the sorting examples.',
    },
    {
      id: 'sample-2',
      title: 'Designing with a human in mind',
      course: 'Design studies',
      date: '2026-10-07T10:00:00',
      duration: '36 min',
      color: 'pink',
      notes:
        'Sample lecture notes\n\nGood design starts with listening. Consider the person’s context, goals, and constraints before choosing a solution.\n\nKey concepts\n• Affordances suggest what an object can do.\n• Feedback helps people understand the result of an action.\n• Consistent patterns reduce cognitive load.',
    },
    {
      id: 'sample-3',
      title: 'Ideas, plans & a fresh start',
      course: 'General',
      date: '2026-10-06T09:00:00',
      duration: '24 min',
      color: 'lavender',
      notes:
        'Sample lecture notes\n\nA space for the ideas worth keeping.\n\nThis week\n• Break the project into small, achievable milestones.\n• Make time for a team check-in.\n• Leave room for experimentation.',
    },
  ],
  tasks: [
    {
      id: 'sample-task-1',
      title: 'Read chapter 3',
      course: 'Computer science',
      done: false,
    },
    {
      id: 'sample-task-2',
      title: 'Sketch 3 everyday objects',
      course: 'Design studies',
      done: false,
    },
    {
      id: 'sample-task-3',
      title: 'Plan the next team check-in',
      course: 'General',
      done: true,
    },
  ],
};

function loadNotebook(): Notebook {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (
      saved &&
      typeof saved.name === 'string' &&
      Array.isArray(saved.sessions) &&
      Array.isArray(saved.tasks)
    )
      return { ...saved, courses: savedCourses(saved) };
  } catch {
    /* A corrupt preview must not prevent the app opening. */
  }
  return starter;
}
// Notebooks saved before courses were editable have no course list, so rebuild
// one that still covers every course their sessions and tasks use.
function savedCourses(saved: {
  courses?: unknown;
  sessions: { course?: unknown }[];
  tasks: { course?: unknown }[];
}): Course[] {
  if (
    Array.isArray(saved.courses) &&
    saved.courses.length > 0 &&
    saved.courses.every(
      (course) =>
        typeof course?.name === 'string' && colors.includes(course.color),
    )
  )
    return saved.courses;
  const courses = [...defaultCourses];
  for (const item of [...saved.sessions, ...saved.tasks]) {
    const name = item.course;
    if (
      typeof name === 'string' &&
      !courses.some((course) => sameName(course.name, name))
    )
      courses.push({ name, color: nextColor(courses) });
  }
  return courses;
}
const shortDate = (date: string) =>
  new Date(date).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
const formatMegabytes = (bytes: number) =>
  `${Math.max(1, Math.ceil(bytes / 1_000_000))} MB`;

export default function App() {
  const transcriptionModelLabelId = useId();
  const transcriptionModelDescriptionId = useId();
  const courseNameErrorId = useId();
  const courseColorLabelId = useId();
  const [notebook, setNotebook] = useState<Notebook>(loadNotebook);
  const [view, setView] = useState<View>('Recording workspace');
  const [course, setCourse] = useState(allCourses);
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [title, setTitle] = useState('');
  const [newCourse, setNewCourse] = useState(notebook.courses[0].name);
  const [newCourseColor, setNewCourseColor] = useState<Color>('sage');
  const [courseToDelete, setCourseToDelete] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [saveFailed, setSaveFailed] = useState(false);
  const [transcriptionModel, setTranscriptionModel] =
    useState<TranscriptionModelId>(defaultTranscriptionModelId);
  const [transcriptionModelDraft, setTranscriptionModelDraft] =
    useState<TranscriptionModelId>(defaultTranscriptionModelId);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [modelSwitchAvailable, setModelSwitchAvailable] = useState(false);
  const [pendingModelDownload, setPendingModelDownload] =
    useState<PendingModelDownload | null>(null);
  const [modelSwitchProgress, setModelSwitchProgress] =
    useState<LoadProgress | null>(null);
  const active = notebook.sessions.find((session) => session.id === activeId);
  const selectedTranscriptionModel = getTranscriptionModel(
    transcriptionModelDraft,
  );
  const done = notebook.tasks.filter((task) => task.done).length;
  const sessions = notebook.sessions.filter(
    (session) =>
      (course === allCourses || course === session.course) &&
      `${session.title} ${session.notes} ${session.course}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const tasks = notebook.tasks.filter(
    (task) =>
      (course === allCourses || course === task.course) &&
      `${task.title} ${task.course}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(notebook));
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
      setMessage(
        'Changes could not be saved. Export important notes before closing.',
      );
    }
  }, [notebook]);
  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(''), 6000);
    return () => clearTimeout(timeout);
  }, [message]);

  const navigate = (next: View) => {
    setView(next);
    setActiveId(null);
    setQuery('');
  };
  const trimmedTitle = title.trim();
  const courseNameTaken =
    dialog === 'course' &&
    (sameName(trimmedTitle, allCourses) ||
      notebook.courses.some((item) => sameName(item.name, trimmedTitle)));
  const deleting = courseToDelete
    ? {
        sessions: notebook.sessions.filter(
          (session) => session.course === courseToDelete,
        ).length,
        tasks: notebook.tasks.filter((task) => task.course === courseToDelete)
          .length,
      }
    : null;
  const deleteCourse = (name: string) => {
    const remaining = notebook.courses.filter((item) => item.name !== name);
    if (!remaining.length) return;
    setNotebook((previous) => ({
      ...previous,
      courses: previous.courses.filter((item) => item.name !== name),
      sessions: previous.sessions.filter((session) => session.course !== name),
      tasks: previous.tasks.filter((task) => task.course !== name),
    }));
    if (course === name) setCourse(allCourses);
    if (newCourse === name) setNewCourse(remaining[0].name);
    if (active?.course === name) setActiveId(null);
    setCourseToDelete(null);
  };
  // Sessions keep their own copy of the color, so recolor them with the course.
  const setCourseColor = (name: string, color: Color) =>
    setNotebook((previous) => ({
      ...previous,
      courses: previous.courses.map((item) =>
        item.name === name ? { ...item, color } : item,
      ),
      sessions: previous.sessions.map((session) =>
        session.course === name ? { ...session, color } : session,
      ),
    }));
  const openDialog = (kind: Exclude<DialogKind, null>) => {
    setTitle(kind === 'settings' ? notebook.name : '');
    if (kind === 'course') setNewCourseColor(nextColor(notebook.courses));
    if (kind === 'settings') {
      setTranscriptionModelDraft(transcriptionModel);
      setPendingModelDownload(null);
      setModelSwitchProgress(null);
      setSettingsLoading(true);
      void getWorkspaceApi()
        .getPreferences()
        .then((result) => {
          if (!result.ok) {
            setMessage(
              'Transcription settings could not be loaded. Please retry.',
            );
            return;
          }
          setTranscriptionModel(result.value.transcriptionModel);
          setTranscriptionModelDraft(result.value.transcriptionModel);
        })
        .catch(() =>
          setMessage(
            'Transcription settings could not be loaded. Please retry.',
          ),
        )
        .finally(() => setSettingsLoading(false));
    }
    setDialog(kind);
  };
  const updateNote = (field: 'title' | 'notes', value: string) =>
    setNotebook((previous) => ({
      ...previous,
      sessions: previous.sessions.map((session) =>
        session.id === activeId ? { ...session, [field]: value } : session,
      ),
    }));
  const toggle = (id: string) =>
    setNotebook((previous) => ({
      ...previous,
      tasks: previous.tasks.map((task) =>
        task.id === id ? { ...task, done: !task.done } : task,
      ),
    }));
  const saveDialog = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    if (dialog === 'settings') {
      if (transcriptionModelDraft !== transcriptionModel) {
        if (!modelSwitchAvailable) {
          setMessage(
            'Wait for recording or transcription to finish before switching models.',
          );
          return;
        }
        if (pendingModelDownload?.model !== transcriptionModelDraft) {
          setSettingsSaving(true);
          try {
            const inspection = await inspectWhisperModel(
              transcriptionModelDraft,
            );
            if (!inspection.cached) {
              setPendingModelDownload({
                model: transcriptionModelDraft,
                downloadBytes: inspection.downloadBytes,
              });
              return;
            }
          } catch (caught) {
            setMessage(
              caught instanceof TranscriptionError
                ? caught.message
                : 'The speech model could not be checked. Please retry.',
            );
            return;
          } finally {
            setSettingsSaving(false);
          }
        }
        setSettingsSaving(true);
        setModelSwitchProgress(null);
        const previousModel = transcriptionModel;
        try {
          await activateWhisperModel(transcriptionModelDraft, {
            load: true,
            onProgress: setModelSwitchProgress,
          });
          const result = await getWorkspaceApi().setPreferences({
            transcriptionModel: transcriptionModelDraft,
          });
          if (!result.ok) {
            await activateWhisperModel(previousModel);
            setMessage(result.error.message);
            return;
          }
          setTranscriptionModel(result.value.transcriptionModel);
        } catch (caught) {
          setMessage(
            caught instanceof TranscriptionError
              ? caught.message
              : 'Transcription model could not be switched. Please retry.',
          );
          return;
        } finally {
          setSettingsSaving(false);
          setModelSwitchProgress(null);
        }
      }
      setNotebook((previous) => ({ ...previous, name: title.trim() }));
    }
    if (dialog === 'course') {
      if (courseNameTaken) return;
      setNotebook((previous) => ({
        ...previous,
        courses: [
          ...previous.courses,
          { name: trimmedTitle, color: newCourseColor },
        ],
      }));
    }
    if (dialog === 'task')
      setNotebook((previous) => ({
        ...previous,
        tasks: [
          ...previous.tasks,
          {
            id: crypto.randomUUID(),
            title: title.trim(),
            course: newCourse,
            done: false,
          },
        ],
      }));
    if (dialog === 'session') {
      const session: Session = {
        id: crypto.randomUUID(),
        title: title.trim(),
        course: newCourse,
        date: new Date().toISOString(),
        duration: 'Written notes',
        color:
          notebook.courses.find((item) => item.name === newCourse)?.color ??
          'lavender',
        notes: '',
      };
      setNotebook((previous) => ({
        ...previous,
        sessions: [session, ...previous.sessions],
      }));
      setActiveId(session.id);
      setView('My notebook');
    }
    setDialog(null);
  };
  const exportNote = () => {
    if (!active) return;
    const url = URL.createObjectURL(
      new Blob(
        [
          `${active.title}\n${active.course} · ${shortDate(active.date)}\n\n${active.notes}`,
        ],
        { type: 'text/plain' },
      ),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `${active.title.replace(/[^a-z0-9 -]/gi, '').trim() || 'lecture-notes'}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const taskRows = (items: Task[]) =>
    items.map((task) => (
      <li
        className="flex items-start gap-3 border-b border-dashed border-border/80 py-3 last:border-0"
        key={task.id}
      >
        <Button
          aria-label={`${task.done ? 'Uncomplete' : 'Complete'} ${task.title}`}
          aria-pressed={task.done}
          className={cn(
            'mt-0.5 size-5 rounded-md border p-0',
            task.done
              ? 'border-primary bg-primary text-primary-foreground hover:bg-primary'
              : 'border-muted-foreground/45 bg-card hover:border-primary hover:bg-accent',
          )}
          size="icon-xs"
          variant="ghost"
          onClick={() => toggle(task.id)}
        >
          {task.done && <Check size={13} />}
        </Button>
        <div className="min-w-0">
          <p
            className={cn(
              'text-sm font-medium leading-5',
              task.done && 'text-muted-foreground line-through',
            )}
          >
            {task.title}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{task.course}</p>
        </div>
      </li>
    ));
  const dialogTitle =
    dialog === 'settings'
      ? 'Settings'
      : dialog === 'task'
        ? 'New to-do'
        : dialog === 'course'
          ? 'New course'
          : 'New session';

  return (
    <div className="min-h-screen bg-background text-foreground lg:flex">
      <aside className="flex w-full shrink-0 flex-col border-b border-sidebar-border bg-sidebar px-5 py-5 lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:border-r lg:border-b-0 lg:px-4 lg:py-8">
        <a
          className="flex items-center gap-2 px-2 font-serif text-4xl font-bold tracking-tight text-sidebar-foreground"
          href="#"
          onClick={(event) => {
            event.preventDefault();
            navigate('My notebook');
          }}
        >
          <span className="grid size-10 -rotate-6 place-items-center rounded-xl rounded-br-md bg-sidebar-primary text-sidebar-primary-foreground">
            <BookOpen size={23} />
          </span>
          catch<span className="self-start text-lg text-sage">✳</span>
        </a>
        <p className="mt-9 px-2 text-[10px] font-semibold tracking-[.18em] text-muted-foreground">
          YOUR STUDY SPACE
        </p>
        <nav aria-label="Main navigation" className="mt-3 grid gap-1">
          {[
            { name: 'Recording workspace' as const, icon: Mic },
            { name: 'My notebook' as const, icon: BookOpen },
            { name: 'To-dos' as const, icon: ListTodo },
          ].map(({ name, icon: Icon }) => (
            <Button
              className="justify-start gap-3"
              key={name}
              variant={view === name ? 'secondary' : 'ghost'}
              onClick={() => navigate(name)}
            >
              <Icon size={18} />
              {name}
              {name === 'To-dos' && (
                <span className="ml-auto rounded-md bg-sidebar-primary/20 px-1.5 py-0.5 text-xs">
                  {notebook.tasks.length - done}
                </span>
              )}
            </Button>
          ))}
        </nav>
        {/* Shown at every width: below lg the sidebar is a top bar, and the
            window can be as narrow as 720 px, so courses wrap as a row. */}
        <div className="mt-5 lg:mt-8">
          <div className="mb-3 flex items-center justify-between pl-2 text-[10px] font-semibold tracking-[.18em] text-muted-foreground">
            <span>MY COURSES</span>
            <Button
              aria-label="Add course"
              size="icon-xs"
              variant="ghost"
              onClick={() => openDialog('course')}
            >
              <Plus />
            </Button>
          </div>
          <ul aria-label="My courses" className="flex flex-wrap gap-1 lg:grid">
            {notebook.courses.map((item) => (
              <li className="group/course flex items-center" key={item.name}>
                <Popover>
                  <PopoverTrigger
                    aria-label={`Change color for ${item.name}`}
                    render={
                      <Button
                        className="shrink-0"
                        size="icon-xs"
                        variant="ghost"
                      />
                    }
                  >
                    <span
                      className={cn(
                        'size-2.5 rounded-sm',
                        dotClasses[item.color],
                      )}
                    />
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-auto" side="right">
                    <ColorSwatches
                      label={`Color for ${item.name}`}
                      value={item.color}
                      onChange={(color) => setCourseColor(item.name, color)}
                    />
                  </PopoverContent>
                </Popover>
                <Button
                  className="min-w-0 flex-1 justify-start text-xs"
                  variant={course === item.name ? 'secondary' : 'ghost'}
                  onClick={() => {
                    setCourse(course === item.name ? allCourses : item.name);
                    navigate('My notebook');
                  }}
                >
                  <span className="truncate">{item.name}</span>
                </Button>
                {notebook.courses.length > 1 && (
                  <Button
                    aria-label={`Delete ${item.name}`}
                    className="opacity-0 group-hover/course:opacity-100 focus-visible:opacity-100"
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => setCourseToDelete(item.name)}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="mt-5 flex items-center gap-2 border-t border-sidebar-border pt-4 lg:mt-auto">
          <Button
            className="justify-start"
            variant="ghost"
            onClick={() => openDialog('settings')}
          >
            <Settings2 size={17} />
            <span className="lg:sr-only">Settings</span>
          </Button>
          <span className="grid size-8 place-items-center rounded-full bg-secondary font-serif text-sm text-secondary-foreground">
            {notebook.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="text-xs font-medium text-sidebar-foreground">
            {notebook.name}'s workspace
          </span>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <header className="flex h-14 items-center justify-between border-b border-border bg-card/70 px-5 sm:px-8">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>My study space</span>
            <ChevronRight size={14} />
            <strong className="font-medium text-foreground">
              {active ? 'Session notes' : view}
            </strong>
          </div>
          <span
            className={cn(
              'flex items-center gap-2 text-xs',
              view !== 'Recording workspace' && saveFailed
                ? 'text-destructive'
                : 'text-muted-foreground',
            )}
            role="status"
          >
            <span
              className={cn(
                'size-2 rounded-full',
                view !== 'Recording workspace' && saveFailed
                  ? 'bg-destructive'
                  : 'bg-sage',
              )}
            />
            {view === 'Recording workspace'
              ? window.api
                ? 'Local workspace'
                : 'Sample workspace · in memory'
              : saveFailed
                ? 'Changes not saved - export your notes'
                : 'Saved on this device'}
          </span>
        </header>
        <div className="mx-auto max-w-7xl px-5 py-8 sm:px-8 sm:py-10">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium tracking-wide text-muted-foreground">
                {new Date().toLocaleDateString(undefined, {
                  weekday: 'long',
                  month: 'long',
                  day: 'numeric',
                })}{' '}
                <span className="text-sage">✦</span>
              </p>
              <h1 className="mt-2 font-serif text-4xl tracking-tight">
                {active ? 'Session notes' : view}{' '}
                <span className="text-sage">✧</span>
              </h1>
            </div>
            {!active && view !== 'Recording workspace' && (
              <Button
                className="h-10 px-4 shadow-sm"
                onClick={() =>
                  openDialog(view === 'To-dos' ? 'task' : 'session')
                }
              >
                <Plus data-icon="inline-start" size={18} />
                {view === 'To-dos' ? 'New to-do' : 'New session'}
              </Button>
            )}
          </div>
          {view === 'Recording workspace' ? (
            <RecordingWorkspace
              onModelSwitchAvailabilityChange={setModelSwitchAvailable}
            />
          ) : active ? (
            <Editor
              session={active}
              updateNote={updateNote}
              close={() => setActiveId(null)}
              exportNote={exportNote}
            />
          ) : (
            <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_18rem]">
              <section>
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-serif text-2xl">
                    {view === 'To-dos' ? 'Your to-do list' : 'Sessions'}{' '}
                    <span className="ml-1 rounded-md bg-muted px-2 py-1 align-middle font-sans text-xs text-muted-foreground">
                      {view === 'To-dos'
                        ? notebook.tasks.length
                        : notebook.sessions.length}
                    </span>
                  </h2>
                </div>
                <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div
                    aria-label="Filter by course"
                    className="flex flex-wrap gap-1"
                    role="group"
                  >
                    {[allCourses, ...notebook.courses.map((c) => c.name)].map(
                      (item) => (
                        <Button
                          aria-pressed={course === item}
                          className="h-8"
                          key={item}
                          size="sm"
                          variant={course === item ? 'secondary' : 'ghost'}
                          onClick={() => setCourse(item)}
                        >
                          {item}
                        </Button>
                      ),
                    )}
                  </div>
                  <div className="relative w-full sm:w-60">
                    <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      className="pl-9"
                      aria-label={
                        view === 'To-dos' ? 'Search tasks' : 'Search sessions'
                      }
                      placeholder={
                        view === 'To-dos'
                          ? 'Search to-dos…'
                          : 'Search sessions…'
                      }
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </div>
                </div>
                {view === 'To-dos' ? (
                  <div className="rounded-xl border border-border bg-card px-5 py-2 shadow-xs">
                    <ul>{taskRows(tasks)}</ul>
                    {!tasks.length && (
                      <Empty
                        icon={ListTodo}
                        message="No to-dos match this view."
                      />
                    )}
                    <Button
                      className="my-3"
                      size="sm"
                      variant="ghost"
                      onClick={() => openDialog('task')}
                    >
                      <Plus data-icon="inline-start" size={16} />
                      Add to-do
                    </Button>
                  </div>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                    {sessions.map((session) => (
                      <button
                        className="group flex min-h-60 flex-col rounded-xl border border-border bg-card p-5 text-left shadow-xs transition hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-sm focus-visible:ring-3 focus-visible:ring-ring/50"
                        key={session.id}
                        onClick={() => setActiveId(session.id)}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <Badge color={session.color}>{session.course}</Badge>
                          <ArrowUpRight
                            className="text-muted-foreground transition group-hover:text-primary"
                            size={18}
                          />
                        </div>
                        <div className="mt-5 flex size-11 items-center justify-center rounded-xl bg-muted text-sage">
                          <FileText size={25} strokeWidth={1.4} />
                        </div>
                        <h3 className="mt-4 font-serif text-lg leading-6">
                          {session.title}
                        </h3>
                        <p className="mt-2 line-clamp-2 text-sm leading-6 text-muted-foreground">
                          {session.notes
                            .replace(/^Sample lecture notes\s*/, '')
                            .trim()
                            .slice(0, 110) || 'No notes yet.'}
                        </p>
                        <div className="mt-auto flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
                          <span>{shortDate(session.date)}</span>
                          <span className="flex items-center gap-1">
                            <Clock3 size={13} />
                            {session.duration}
                          </span>
                        </div>
                      </button>
                    ))}
                    {!sessions.length && (
                      <Empty
                        icon={BookOpen}
                        message={
                          query
                            ? 'No sessions match your search.'
                            : 'Create a session to add your first notes.'
                        }
                        action={() => openDialog('session')}
                      />
                    )}
                  </div>
                )}
              </section>
              {view !== 'To-dos' && (
                <aside className="relative rounded-xl border border-warning/25 bg-warning/10 p-5 shadow-xs">
                  <div className="washi-tape" aria-hidden="true" />
                  <div className="flex items-center justify-between">
                    <h2 className="font-serif text-xl text-warning-foreground">
                      To-dos <span>♡</span>
                    </h2>
                    <Button
                      aria-label="View all to-dos"
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => navigate('To-dos')}
                    >
                      <MoreHorizontal size={19} />
                    </Button>
                  </div>
                  <ul className="mt-3">
                    {taskRows(notebook.tasks.slice(0, 4))}
                  </ul>
                  <Button
                    className="mt-2"
                    size="sm"
                    variant="ghost"
                    onClick={() => openDialog('task')}
                  >
                    <Plus data-icon="inline-start" size={15} />
                    Add to-do
                  </Button>
                  <div className="mt-5 border-t border-warning/25 pt-4">
                    <p className="text-xs text-warning-foreground">
                      {done} of {notebook.tasks.length} done
                    </p>
                    <progress
                      aria-label="Completed tasks"
                      className="mt-2 h-1.5 w-full accent-primary"
                      max={notebook.tasks.length || 1}
                      value={done}
                    />
                  </div>
                </aside>
              )}
              {notebook.sessions.some((session) =>
                session.id.startsWith('sample-'),
              ) && (
                <footer className="text-xs text-muted-foreground xl:col-span-2">
                  Includes sample sessions.
                </footer>
              )}
            </div>
          )}
        </div>
      </main>
      <Dialog
        open={Boolean(dialog)}
        onOpenChange={(open) => !open && !settingsSaving && setDialog(null)}
      >
        <DialogContent
          className="max-w-md border-border bg-popover p-7"
          showCloseButton={!settingsSaving}
        >
          <DialogHeader>
            <Flower2 className="size-8 text-sage" />
            <DialogTitle className="font-serif text-3xl font-normal">
              {dialogTitle}
            </DialogTitle>
            {dialog === 'session' && (
              <DialogDescription>
                Recording and transcription are coming soon.
              </DialogDescription>
            )}
            {dialog === 'settings' && (
              <DialogDescription>
                Model changes apply to new transcriptions. Saved transcripts and
                tasks stay unchanged.
              </DialogDescription>
            )}
          </DialogHeader>
          <form className="grid gap-5" onSubmit={saveDialog}>
            <label className="grid gap-2 text-sm font-medium">
              {dialog === 'settings'
                ? 'Your name'
                : dialog === 'task'
                  ? 'What would you like to do?'
                  : dialog === 'course'
                    ? 'Course name'
                    : 'Session title'}
              <Input
                required
                aria-describedby={
                  courseNameTaken ? courseNameErrorId : undefined
                }
                aria-invalid={courseNameTaken || undefined}
                maxLength={dialog === 'course' ? courseNameMax : 120}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={
                  dialog === 'settings'
                    ? 'Your name'
                    : dialog === 'task'
                      ? 'e.g. Review this week’s notes'
                      : dialog === 'course'
                        ? 'e.g. Linear algebra'
                        : 'e.g. Introduction to algorithms'
                }
              />
            </label>
            {courseNameTaken && (
              <p
                className="-mt-3 text-xs text-destructive"
                id={courseNameErrorId}
              >
                {sameName(trimmedTitle, allCourses)
                  ? `“${allCourses}” is reserved. Choose another name.`
                  : 'You already have a course with this name.'}
              </p>
            )}
            {dialog === 'settings' && (
              <div className="grid gap-2">
                <label
                  className="text-sm font-medium"
                  id={transcriptionModelLabelId}
                >
                  Transcription model
                </label>
                <Select
                  disabled={
                    settingsLoading || settingsSaving || !modelSwitchAvailable
                  }
                  value={transcriptionModelDraft}
                  onValueChange={(value) => {
                    const parsed = TranscriptionModelId.safeParse(value);
                    if (parsed.success) {
                      setTranscriptionModelDraft(parsed.data);
                      setPendingModelDownload(null);
                      setModelSwitchProgress(null);
                    }
                  }}
                >
                  <SelectTrigger
                    aria-describedby={transcriptionModelDescriptionId}
                    aria-labelledby={transcriptionModelLabelId}
                    className="h-auto min-h-10 w-full bg-card"
                  >
                    <SelectValue>{selectedTranscriptionModel.name}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {transcriptionModels.map((model) => (
                      <SelectItem key={model.id} value={model.id}>
                        {model.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div
                  className="rounded-lg border border-border bg-muted/40 p-3"
                  id={transcriptionModelDescriptionId}
                >
                  <p className="text-xs leading-5 text-muted-foreground">
                    {selectedTranscriptionModel.summary}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {selectedTranscriptionModel.downloadSummary}
                  </p>
                  <code className="mt-1 block break-all text-[11px] text-muted-foreground">
                    {selectedTranscriptionModel.id}
                  </code>
                  <p className="mt-2 text-xs font-medium text-foreground">
                    {transcriptionModelDraft === transcriptionModel
                      ? 'Active model'
                      : 'Applies after you save'}
                  </p>
                </div>
                {!modelSwitchAvailable && (
                  <p className="text-xs text-muted-foreground">
                    Model switching is unavailable while Catch is recording or
                    transcribing.
                  </p>
                )}
                {pendingModelDownload?.model === transcriptionModelDraft && (
                  <Alert>
                    <ArrowDownToLine />
                    <AlertTitle>One-time model download</AlertTitle>
                    <AlertDescription>
                      <p>
                        Catch will download{' '}
                        {pendingModelDownload.downloadBytes > 0
                          ? `about ${formatMegabytes(
                              pendingModelDownload.downloadBytes,
                            )}`
                          : 'the model files described above'}
                        . They stay cached on this device for offline use. Audio
                        and transcripts are never uploaded.
                      </p>
                    </AlertDescription>
                  </Alert>
                )}
                {settingsSaving && modelSwitchProgress && (
                  <div className="grid gap-1.5 text-xs text-muted-foreground">
                    <div className="flex justify-between gap-3">
                      <span>Preparing selected model</span>
                      <span>
                        {modelSwitchProgress.total > 0
                          ? `${Math.floor(
                              (modelSwitchProgress.loaded /
                                modelSwitchProgress.total) *
                                100,
                            )}%`
                          : 'Starting…'}
                      </span>
                    </div>
                    <progress
                      aria-label="Transcription model loading"
                      className="h-1.5 w-full accent-primary"
                      max={modelSwitchProgress.total || 1}
                      value={modelSwitchProgress.loaded}
                    />
                  </div>
                )}
              </div>
            )}
            {dialog === 'course' && (
              <div className="grid gap-2 text-sm font-medium">
                <span id={courseColorLabelId}>Color</span>
                <ColorSwatches
                  labelledBy={courseColorLabelId}
                  value={newCourseColor}
                  onChange={setNewCourseColor}
                />
              </div>
            )}
            {(dialog === 'session' || dialog === 'task') && (
              <label className="grid gap-2 text-sm font-medium">
                Course
                <Select
                  value={newCourse}
                  onValueChange={(value) => {
                    if (typeof value === 'string') setNewCourse(value);
                  }}
                >
                  <SelectTrigger className="w-full bg-card">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {notebook.courses.map((item) => (
                      <SelectItem key={item.name} value={item.name}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            )}
            <Button
              className="mt-2 h-10"
              disabled={
                !trimmedTitle ||
                courseNameTaken ||
                settingsLoading ||
                settingsSaving ||
                (dialog === 'settings' &&
                  transcriptionModelDraft !== transcriptionModel &&
                  !modelSwitchAvailable)
              }
              type="submit"
            >
              {dialog === 'settings'
                ? settingsSaving
                  ? modelSwitchProgress
                    ? 'Switching model…'
                    : 'Checking model…'
                  : pendingModelDownload?.model === transcriptionModelDraft
                    ? 'Download and switch'
                    : 'Save changes'
                : dialog === 'task'
                  ? 'Add to-do'
                  : dialog === 'course'
                    ? 'Add course'
                    : 'Create session'}
              <ArrowUpRight data-icon="inline-end" size={17} />
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(courseToDelete)}
        onOpenChange={(open) => !open && setCourseToDelete(null)}
      >
        <DialogContent className="max-w-md border-border bg-popover p-7">
          <DialogHeader>
            <DialogTitle className="font-serif text-3xl font-normal">
              Delete {courseToDelete}?
            </DialogTitle>
            <DialogDescription>
              This also deletes its {deleting?.sessions ?? 0}{' '}
              {deleting?.sessions === 1 ? 'session' : 'sessions'} and{' '}
              {deleting?.tasks ?? 0}{' '}
              {deleting?.tasks === 1 ? 'to-do' : 'to-dos'}. This can’t be
              undone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCourseToDelete(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => courseToDelete && deleteCourse(courseToDelete)}
            >
              <Trash2 data-icon="inline-start" />
              Delete course
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {message && (
        <div
          className="fixed right-5 bottom-5 z-50 flex max-w-sm items-center gap-4 rounded-xl border border-border bg-popover p-4 text-sm shadow-lg"
          role="status"
        >
          {message}
          <Button
            aria-label="Dismiss message"
            className="ml-auto"
            size="icon-xs"
            variant="ghost"
            onClick={() => setMessage('')}
          >
            <X size={16} />
          </Button>
        </div>
      )}
    </div>
  );
}

function ColorSwatches({
  value,
  onChange,
  label,
  labelledBy,
}: {
  value: Color;
  onChange: (color: Color) => void;
  label?: string;
  labelledBy?: string;
}) {
  return (
    <RadioGroup
      aria-label={label}
      aria-labelledby={labelledBy}
      className="flex flex-wrap gap-2"
      value={value}
      onValueChange={(next) => {
        if (colors.includes(next as Color)) onChange(next as Color);
      }}
    >
      {colors.map((color) => (
        <Radio.Root
          aria-label={colorNames[color]}
          className={cn(
            'grid size-7 cursor-pointer place-items-center rounded-full text-white outline-none focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:ring-2 data-checked:ring-foreground/60 data-checked:ring-offset-2 data-checked:ring-offset-popover',
            dotClasses[color],
          )}
          key={color}
          value={color}
        >
          <Radio.Indicator>
            <Check size={14} />
          </Radio.Indicator>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

function Badge({
  color,
  children,
}: {
  color: Color;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'rounded-md border px-2 py-1 text-xs font-medium',
        colorClasses[color],
      )}
    >
      {children}
    </span>
  );
}
function Empty({
  icon: Icon,
  message,
  action,
}: {
  icon: typeof BookOpen;
  message: string;
  action?: () => void;
}) {
  return (
    <div className="col-span-full flex min-h-55 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card p-6 text-center">
      <Icon className="text-sage" size={30} strokeWidth={1.4} />
      <p className="mt-3 text-sm text-muted-foreground">{message}</p>
      {action && (
        <Button className="mt-3" size="sm" variant="ghost" onClick={action}>
          <Plus data-icon="inline-start" size={16} />
          New session
        </Button>
      )}
    </div>
  );
}
function Editor({
  session,
  updateNote,
  close,
  exportNote,
}: {
  session: Session;
  updateNote: (field: 'title' | 'notes', value: string) => void;
  close: () => void;
  exportNote: () => void;
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-xs sm:p-8">
      <div className="mb-6 flex flex-wrap justify-between gap-2">
        <Button variant="ghost" onClick={close}>
          <ArrowLeft data-icon="inline-start" size={16} />
          Back to sessions
        </Button>
        <Button variant="ghost" onClick={exportNote}>
          <ArrowDownToLine data-icon="inline-start" size={16} />
          Export notes
        </Button>
      </div>
      <Badge color={session.color}>{session.course}</Badge>
      <Input
        className="mt-3 h-auto border-0 px-0 font-serif text-3xl font-medium shadow-none focus-visible:ring-0"
        aria-label="Session title"
        value={session.title}
        onChange={(event) => updateNote('title', event.target.value)}
      />
      <p className="mt-2 text-xs text-muted-foreground">
        {shortDate(session.date)} · {session.duration} · Editable notes
      </p>
      <section
        aria-labelledby="recording-heading"
        className="mt-7 flex flex-wrap items-center gap-4 rounded-xl border border-sage/20 bg-sage/10 p-4"
      >
        <span className="grid size-10 place-items-center rounded-full bg-sage/15 text-sage">
          <Mic size={19} />
        </span>
        <div className="mr-auto">
          <h2 id="recording-heading" className="font-serif text-lg">
            Catch this lecture
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Recording will be available here soon.
          </p>
        </div>
        <span
          aria-label="Recording duration: zero minutes"
          className="font-mono text-sm text-muted-foreground"
        >
          00:00
        </span>
        <Button disabled size="sm">
          <Mic data-icon="inline-start" size={15} />
          Record
        </Button>
      </section>
      <div className="mt-7 grid gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,.65fr)]">
        <section aria-labelledby="notes-heading">
          <h2
            id="notes-heading"
            className="mb-3 flex items-center gap-2 font-serif text-lg"
          >
            <PencilLine size={16} className="text-sage" />
            Notes
          </h2>
          <Textarea
            className="paper-lines min-h-105 resize-y border-0 bg-transparent px-2 py-0 leading-8 shadow-none focus-visible:ring-0"
            aria-label="Session notes"
            placeholder="Write your session notes…"
            value={session.notes}
            onChange={(event) => updateNote('notes', event.target.value)}
          />
        </section>
        <aside
          aria-labelledby="transcript-heading"
          className="rounded-xl border border-lavender/25 bg-lavender/10 p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="transcript-heading"
              className="flex items-center gap-2 font-serif text-lg text-lavender"
            >
              <FileText size={16} />
              Transcript
            </h2>
            <span className="rounded bg-lavender/15 px-2 py-1 text-[10px] font-medium text-lavender">
              Coming soon
            </span>
          </div>
          <div className="flex min-h-55 flex-col items-center justify-center text-center">
            <span className="grid size-14 place-items-center rounded-full bg-lavender/15 text-lavender">
              <Headphones size={27} />
            </span>
            <p className="mt-4 max-w-48 text-sm leading-6 text-muted-foreground">
              This session's transcript will appear here.
            </p>
          </div>
        </aside>
      </div>
    </section>
  );
}
