import { useEffect, useRef, useState } from 'react';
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
  X,
} from 'lucide-react';

type Course = 'All courses' | 'Computer science' | 'Design studies' | 'General';
type Session = {
  id: string;
  title: string;
  course: Exclude<Course, 'All courses'>;
  date: string;
  duration: string;
  notes: string;
  color: string;
};
type Task = { id: string; title: string; course: string; done: boolean };
type Notebook = { sessions: Session[]; tasks: Task[]; name: string };
const storageKey = 'catch-notebook-v1';
const initialNotebook: Notebook = {
  name: 'Emily',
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
        'Sample lecture notes\n\nGood design starts with listening. Consider the person’s context, goals, and constraints before choosing a solution.\n\nKey concepts\n• Affordances suggest what an object can do.\n• Feedback helps people understand the result of an action.\n• Consistent patterns reduce cognitive load.\n\nReflection\nFind three everyday objects and sketch how their design could be improved.',
    },
    {
      id: 'sample-3',
      title: 'Ideas, plans & a fresh start',
      course: 'General',
      date: '2026-10-06T09:00:00',
      duration: '24 min',
      color: 'lavender',
      notes:
        'Sample lecture notes\n\nA space for the ideas worth keeping.\n\nThis week\n• Break the project into small, achievable milestones.\n• Make time for a team check-in.\n• Leave room for experimentation.\n\nA little reminder\nProgress happens one page at a time.',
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
function readNotebook(): Notebook {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (
      saved &&
      typeof saved.name === 'string' &&
      Array.isArray(saved.sessions) &&
      Array.isArray(saved.tasks) &&
      saved.sessions.every(
        (s: Session) =>
          s &&
          [s.id, s.title, s.course, s.date, s.duration, s.notes, s.color].every(
            (v) => typeof v === 'string',
          ),
      ) &&
      saved.tasks.every(
        (t: Task) =>
          t &&
          typeof t.id === 'string' &&
          typeof t.title === 'string' &&
          typeof t.course === 'string' &&
          typeof t.done === 'boolean',
      )
    )
      return saved;
  } catch {
    /* Fall back to the welcome samples when local storage is unreadable. */
  }
  return initialNotebook;
}
const courses: Course[] = [
  'All courses',
  'Computer science',
  'Design studies',
  'General',
];
const shortDate = (date: string) =>
  new Date(date).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });

export default function App() {
  const [notebook, setNotebook] = useState<Notebook>(readNotebook);
  const [view, setView] = useState('My notebook');
  const [course, setCourse] = useState<Course>('All courses');
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'session' | 'task' | 'settings' | null>(
    null,
  );
  const [title, setTitle] = useState('');
  const [newCourse, setNewCourse] =
    useState<Exclude<Course, 'All courses'>>('Computer science');
  const [message, setMessage] = useState('');
  const [saveFailed, setSaveFailed] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const active = notebook.sessions.find((session) => session.id === activeId);
  const filtered = notebook.sessions.filter(
    (session) =>
      (course === 'All courses' || session.course === course) &&
      `${session.title} ${session.notes} ${session.course}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const visibleTasks = notebook.tasks.filter(
    (task) =>
      (course === 'All courses' || task.course === course) &&
      `${task.title} ${task.course}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const done = notebook.tasks.filter((task) => task.done).length;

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
    if (dialog) dialogRef.current?.showModal();
    else dialogRef.current?.close();
  }, [dialog]);
  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(''), 6000);
    return () => clearTimeout(timeout);
  }, [message]);

  const navigate = (next: string) => {
    setView(next);
    setActiveId(null);
    setQuery('');
  };
  const openDialog = (next: typeof dialog) => {
    setTitle(next === 'settings' ? notebook.name : '');
    setDialog(next);
  };
  const toggleTask = (id: string) =>
    setNotebook((previous) => ({
      ...previous,
      tasks: previous.tasks.map((task) =>
        task.id === id ? { ...task, done: !task.done } : task,
      ),
    }));
  const saveDialog = (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    if (dialog === 'settings')
      setNotebook((previous) => ({ ...previous, name: title.trim() }));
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
          newCourse === 'Computer science'
            ? 'sage'
            : newCourse === 'Design studies'
              ? 'pink'
              : 'lavender',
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
  const updateNote = (field: 'title' | 'notes', value: string) =>
    setNotebook((previous) => ({
      ...previous,
      sessions: previous.sessions.map((session) =>
        session.id === activeId ? { ...session, [field]: value } : session,
      ),
    }));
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
  const taskRows = (tasks: Task[]) =>
    tasks.map((task) => (
      <div className={`task-row ${task.done ? 'completed' : ''}`} key={task.id}>
        <button
          className="task-check"
          aria-label={`${task.done ? 'Uncomplete' : 'Complete'} ${task.title}`}
          aria-pressed={task.done}
          onClick={() => toggleTask(task.id)}
        >
          {task.done && <Check size={13} />}
        </button>
        <div>
          <strong>{task.title}</strong>
          <span>{task.course}</span>
        </div>
      </div>
    ));

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#"
          onClick={(event) => {
            event.preventDefault();
            navigate('My notebook');
          }}
        >
          <span className="brand-icon">
            <BookOpen size={25} />
          </span>
          catch<span className="brand-star">✳</span>
        </a>
        <div className="workspace-label">YOUR STUDY SPACE</div>
        <nav aria-label="Main navigation">
          {[
            { name: 'My notebook', icon: BookOpen },
            { name: 'To-dos', icon: ListTodo },
          ].map(({ name, icon: Icon }) => (
            <button
              className={`nav-item ${view === name ? 'selected' : ''}`}
              key={name}
              onClick={() => navigate(name)}
            >
              <Icon size={19} />
              {name}
              {name === 'To-dos' && (
                <span className="nav-count">
                  {notebook.tasks.length - done}
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-section">
          <span>MY COURSES</span>
          <BookOpen size={14} />
        </div>
        <div className="course-nav">
          {courses.slice(1).map((item, index) => (
            <button
              key={item}
              className={course === item ? 'course-selected' : ''}
              onClick={() => {
                setCourse(course === item ? 'All courses' : item);
                setActiveId(null);
              }}
            >
              <span className={`course-dot dot-${index}`} />
              {item}
            </button>
          ))}
        </div>
        <div className="sidebar-bottom">
          <button className="nav-item" onClick={() => openDialog('settings')}>
            <Settings2 size={18} />
            Settings
          </button>
          <div className="profile">
            <span className="avatar">
              {notebook.name.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <strong>{notebook.name}’s workspace</strong>
            </div>
          </div>
        </div>
      </aside>
      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">
            <span>My study space</span>
            <ChevronRight size={14} />
            <strong>{active ? 'Session notes' : view}</strong>
          </div>
          <span className="local-badge" role="status">
            <span />
            {saveFailed
              ? 'Changes not saved — export your notes'
              : 'Saved on this device'}
          </span>
        </header>
        <div className="page-content">
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                {new Date().toLocaleDateString(undefined, {
                  weekday: 'long',
                  month: 'long',
                  day: 'numeric',
                })}
                <span>✦</span>
              </div>
              <h1>
                {active ? 'Session notes' : view}
                <span className="heading-doodle">✧</span>
              </h1>
            </div>
            <button
              className="primary-button"
              onClick={() => openDialog(view === 'To-dos' ? 'task' : 'session')}
            >
              <Plus size={18} />
              {view === 'To-dos' ? 'New to-do' : 'New session'}
            </button>
          </div>
          {active ? (
            <section className="editor-paper">
              <div className="editor-toolbar">
                <button
                  className="text-button"
                  onClick={() => setActiveId(null)}
                >
                  <ArrowLeft size={16} />
                  Back to sessions
                </button>
                <button className="text-button" onClick={exportNote}>
                  <ArrowDownToLine size={16} />
                  Export notes
                </button>
              </div>
              <span className={`course-label ${active.color}`}>
                {active.course}
              </span>
              <input
                className="note-title"
                aria-label="Session title"
                value={active.title}
                onChange={(event) => updateNote('title', event.target.value)}
              />
              <div className="session-meta">
                {shortDate(active.date)}
                <span>·</span>
                {active.duration}
                <span>·</span>Editable notes
              </div>
              <section
                className="session-recorder"
                aria-labelledby="recording-heading"
              >
                <div className="recorder-label">
                  <span className="recorder-icon">
                    <Mic size={19} />
                  </span>
                  <div>
                    <h2 id="recording-heading">Catch this lecture</h2>
                    <p>Recording will be available here soon.</p>
                  </div>
                </div>
                <div className="recording-waveform" aria-hidden="true">
                  {Array.from({ length: 25 }, (_, index) => (
                    <i
                      key={index}
                      style={{ height: `${7 + ((index * 7) % 19)}px` }}
                    />
                  ))}
                </div>
                <span
                  className="recording-timer"
                  aria-label="Recording duration: zero minutes"
                >
                  00:00
                </span>
                <button
                  className="record-placeholder-button"
                  disabled
                  title="Audio recording is coming soon"
                >
                  <Mic size={15} />
                  Record<span>Coming soon</span>
                </button>
              </section>
              <div className="session-writing-layout">
                <section
                  className="session-notes"
                  aria-labelledby="notes-heading"
                >
                  <div className="writing-panel-heading">
                    <h2 id="notes-heading">
                      <PencilLine size={16} />
                      Notes
                    </h2>
                  </div>
                  <textarea
                    className="notes-editor"
                    aria-label="Session notes"
                    placeholder="Write your session notes…"
                    value={active.notes}
                    onChange={(event) =>
                      updateNote('notes', event.target.value)
                    }
                  />
                </section>
                <aside
                  className="transcript-paper"
                  aria-labelledby="transcript-heading"
                >
                  <div className="writing-panel-heading">
                    <h2 id="transcript-heading">
                      <FileText size={16} />
                      Transcript
                    </h2>
                    <span className="coming-soon-label">Coming soon</span>
                  </div>
                  <div className="transcript-empty">
                    <span className="transcript-empty-icon">
                      <Headphones size={29} strokeWidth={1.4} />
                      <span aria-hidden="true">✧</span>
                    </span>
                    <p>This session’s transcript will appear here.</p>
                  </div>
                  <div className="transcript-skeleton" aria-hidden="true">
                    {[0, 1, 2].map((item) => (
                      <div key={item}>
                        <span>00:00</span>
                        <div>
                          <i />
                          <i />
                          <i />
                        </div>
                      </div>
                    ))}
                  </div>
                </aside>
              </div>
            </section>
          ) : (
            <>
              <div className="content-grid">
                <section className="session-section">
                  <div className="section-heading">
                    <h2>
                      {view === 'To-dos' ? 'Your to-do list' : 'Sessions'}
                      <span>
                        {view === 'To-dos'
                          ? notebook.tasks.length
                          : notebook.sessions.length}
                      </span>
                    </h2>
                  </div>
                  <div className="collection-controls">
                    <div className="course-tabs" aria-label="Filter by course">
                      {courses.map((item) => (
                        <button
                          key={item}
                          className={course === item ? 'active' : ''}
                          onClick={() => setCourse(item)}
                        >
                          {item === 'Computer science'
                            ? 'CS'
                            : item === 'Design studies'
                              ? 'Design'
                              : item}
                        </button>
                      ))}
                    </div>
                    <label className="search-field">
                      <Search size={16} />
                      <input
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
                    </label>
                  </div>
                  {view === 'To-dos' ? (
                    <div className="task-list full-task-list">
                      {taskRows(visibleTasks)}
                      {!visibleTasks.length && (
                        <div className="empty-state">
                          <ListTodo />
                          <p>No to-dos match this view.</p>
                        </div>
                      )}
                      <button
                        className="text-button"
                        onClick={() => openDialog('task')}
                      >
                        <Plus size={16} />
                        Add to-do
                      </button>
                    </div>
                  ) : (
                    <div className="session-grid">
                      {filtered.map((session) => (
                        <button
                          className={`session-card ${session.color}`}
                          key={session.id}
                          onClick={() => setActiveId(session.id)}
                        >
                          <div className="card-top">
                            <span className={`course-label ${session.color}`}>
                              {session.course}
                            </span>
                            <ArrowUpRight size={17} />
                          </div>
                          <div className="card-illustration">
                            <FileText size={29} strokeWidth={1.2} />
                            <span>
                              {session.color === 'sage'
                                ? '✳'
                                : session.color === 'pink'
                                  ? '♡'
                                  : '✧'}
                            </span>
                          </div>
                          <h3>{session.title}</h3>
                          <p>
                            {session.notes
                              .replace(/^Sample lecture notes\s*/, '')
                              .trim()
                              .slice(0, 85) || 'No notes yet.'}
                          </p>
                          <div className="card-footer">
                            <span>{shortDate(session.date)}</span>
                            <span>
                              <Clock3 size={12} />
                              {session.duration}
                            </span>
                          </div>
                        </button>
                      ))}
                      {!filtered.length && (
                        <div className="empty-state">
                          <BookOpen />
                          <p>
                            {query
                              ? 'No sessions match your search.'
                              : 'Create a session to add your first notes.'}
                          </p>
                          <button
                            className="text-button"
                            onClick={() => openDialog('session')}
                          >
                            <Plus size={16} />
                            New session
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </section>
                {view !== 'To-dos' && (
                  <aside className="right-column">
                    <section className="todo-paper">
                      <div className="washi-tape" aria-hidden="true" />
                      <div className="section-heading">
                        <h2>
                          To-dos <span>♡</span>
                        </h2>
                        <button
                          className="icon-button"
                          aria-label="View all to-dos"
                          onClick={() => navigate('To-dos')}
                        >
                          <MoreHorizontal size={20} />
                        </button>
                      </div>
                      <div className="task-list">
                        {taskRows(notebook.tasks.slice(0, 4))}
                      </div>
                      <button
                        className="text-button"
                        onClick={() => openDialog('task')}
                      >
                        <Plus size={15} />
                        Add to-do
                      </button>
                      <div className="task-progress">
                        <div>
                          <span>
                            {done} of {notebook.tasks.length} done
                          </span>
                        </div>
                        <progress
                          aria-label="Completed tasks"
                          value={done}
                          max={notebook.tasks.length || 1}
                        />
                      </div>
                    </section>
                  </aside>
                )}
              </div>
              {notebook.sessions.some((session) =>
                session.id.startsWith('sample-'),
              ) && (
                <footer className="page-footer">
                  Includes sample sessions.
                </footer>
              )}
            </>
          )}
        </div>
      </main>
      <dialog
        ref={dialogRef}
        className="notebook-dialog"
        aria-labelledby="dialog-title"
        onCancel={() => setDialog(null)}
      >
        <form onSubmit={saveDialog}>
          <button
            type="button"
            className="dialog-close icon-button"
            aria-label="Close dialog"
            onClick={() => setDialog(null)}
          >
            <X size={20} />
          </button>
          <span className="dialog-flower">
            <Flower2 size={32} />
          </span>
          <h2 id="dialog-title">
            {dialog === 'settings'
              ? 'Settings'
              : dialog === 'task'
                ? 'New to-do'
                : 'New session'}
          </h2>
          {dialog === 'session' && (
            <p>Recording and transcription are coming soon.</p>
          )}
          <label>
            {dialog === 'settings'
              ? 'Your name'
              : dialog === 'task'
                ? 'What would you like to do?'
                : 'Session title'}
            <input
              required
              maxLength={120}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={
                dialog === 'settings'
                  ? 'Your name'
                  : dialog === 'task'
                    ? 'e.g. Review this week’s notes'
                    : 'e.g. Introduction to algorithms'
              }
            />
          </label>
          {dialog !== 'settings' && (
            <label>
              Course
              <select
                value={newCourse}
                onChange={(event) =>
                  setNewCourse(event.target.value as typeof newCourse)
                }
              >
                {courses.slice(1).map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
          )}
          <button
            className="primary-button"
            type="submit"
            disabled={!title.trim()}
          >
            {dialog === 'settings'
              ? 'Save changes'
              : dialog === 'task'
                ? 'Add to-do'
                : 'Create session'}
            <ArrowUpRight size={17} />
          </button>
        </form>
      </dialog>
      {message && (
        <div className="toast" role="status">
          {message}
          <button aria-label="Dismiss message" onClick={() => setMessage('')}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
