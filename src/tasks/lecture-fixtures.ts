// Labelled transcripts for measuring task extraction (#7, #8, #35). All text
// is invented; none of it comes from a real lecture or recording. Each entry is
// a run of committed live-caption segments, with Whisper-style errors in places.
//
// Tune against 'dev' only. 'holdout' stays unseen until a design is settled, so
// its score says how the extractor does on text it wasn't tuned for.

// Every fixture is recorded on Tuesday, October 6, 2026, at 10:30.
export const FIXTURE_RECORDED_AT = '2026-10-06T10:30';
export const FIXTURE_TIME_ZONE = 'America/Los_Angeles';

export type TaskKind =
  | 'assignment'
  | 'reading'
  | 'study'
  | 'quiz'
  | 'exam'
  | 'project'
  | 'attend'
  | 'meeting';

export type ExpectedTask = {
  // Must match the extracted title. Narrow enough to tell similar tasks apart.
  title: RegExp;
  kind: TaskKind;
  // Must match the due text as spoken; null when no due date was stated.
  spokenDue: RegExp | null;
  // Every date a careful listener could accept. "Next Thursday" said on a
  // Tuesday may mean either Thursday. Empty when the date can't be worked out
  // from the transcript alone, such as "next class".
  dates: string[];
  time?: string; // 24-hour HH:MM, when stated
  // Indexes of the segments that state the task and its due date.
  from: number[];
  // Reasonable either way, so extracting it is neither credit nor penalty.
  optional?: boolean;
};

export type Trait =
  | 'absolute-date'
  | 'relative-date'
  | 'no-date'
  | 'time'
  | 'several-tasks'
  | 'spans-segments'
  | 'correction'
  | 'repeated-reminder'
  | 'similar-tasks'
  | 'asr-error'
  | 'buried-in-lecture'
  | 'trap-topic-word'
  | 'trap-anecdote'
  | 'trap-hypothetical'
  | 'trap-past-event'
  | 'trap-cancelled'
  | 'trap-no-work'
  | 'trap-future-topic'
  | 'trap-other-people'
  | 'lecture-only';

export type LectureFixture = {
  id: string;
  split: 'dev' | 'holdout';
  traits: Trait[];
  segments: string[];
  tasks: ExpectedTask[]; // empty: nothing here is a task
};

export const lectureFixtures: LectureFixture[] = [
  // ---- dev: tasks --------------------------------------------------------
  {
    id: 'absolute-date-and-time',
    split: 'dev',
    traits: ['absolute-date', 'time'],
    segments: [
      "So that's merge sort. Before I forget, your comparison of the two search algorithms is due on October 23rd at 11:59 PM.",
      "Submit it on Canvas as a PDF. All right, let's keep going with quicksort.",
    ],
    tasks: [
      {
        title: /comparison|search algorithm/i,
        kind: 'assignment',
        spokenDue: /oct.*23|23.*oct/i,
        dates: ['2026-10-23'],
        time: '23:59',
        from: [0],
      },
    ],
  },
  {
    id: 'reading-next-class',
    split: 'dev',
    traits: ['no-date', 'relative-date'],
    segments: [
      'For next class, please read chapter 3 and work through the sorting examples at the end.',
    ],
    tasks: [
      {
        title: /chapter (3|three)/i,
        kind: 'reading',
        spokenDue: /next class/i,
        dates: [],
        from: [0],
      },
      {
        title: /sorting example/i,
        kind: 'assignment',
        spokenDue: /next class/i,
        dates: [],
        from: [0],
        optional: true,
      },
    ],
  },
  {
    id: 'midterm-next-thursday',
    split: 'dev',
    traits: ['relative-date'],
    segments: [
      'A couple of logistics. The midterm will be next Thursday in this room, and it covers chapters 1 through 5.',
      "It's closed book, but you can bring one page of notes.",
    ],
    tasks: [
      {
        title: /midterm/i,
        kind: 'exam',
        spokenDue: /thursday/i,
        dates: ['2026-10-08', '2026-10-15'],
        from: [0],
      },
    ],
  },
  {
    id: 'homework-friday-noon',
    split: 'dev',
    traits: ['relative-date', 'time'],
    segments: ['Homework 4 is posted. Turn it in on Canvas by Friday at noon.'],
    tasks: [
      {
        title: /homework\s*(4|four)/i,
        kind: 'assignment',
        spokenDue: /friday/i,
        dates: ['2026-10-09'],
        time: '12:00',
        from: [0],
      },
    ],
  },
  {
    id: 'proposal-week-from-today',
    split: 'dev',
    traits: ['relative-date'],
    segments: [
      'Quick reminder, the project proposal is due a week from today.',
    ],
    tasks: [
      {
        title: /proposal/i,
        kind: 'project',
        spokenDue: /week from today/i,
        dates: ['2026-10-13'],
        from: [0],
      },
    ],
  },
  {
    id: 'asr-is-you-monday',
    split: 'dev',
    traits: ['asr-error', 'relative-date'],
    segments: ['The homework on searching is you next Monday.'],
    tasks: [
      {
        title: /homework|searching/i,
        kind: 'assignment',
        spokenDue: /monday/i,
        dates: ['2026-10-12'],
        from: [0],
      },
    ],
  },
  {
    id: 'asr-split-words',
    split: 'dev',
    traits: ['asr-error', 'relative-date'],
    segments: [
      "Okay so the mid term is going to be on Wednes day, and there's also a home work due Friday on trees.",
    ],
    tasks: [
      {
        title: /mid\s?term/i,
        kind: 'exam',
        spokenDue: /wednes\s?day/i,
        dates: ['2026-10-07', '2026-10-14'],
        from: [0],
      },
      {
        title: /home\s?work|trees/i,
        kind: 'assignment',
        spokenDue: /friday/i,
        dates: ['2026-10-09'],
        from: [0],
      },
    ],
  },
  {
    id: 'task-spans-segments',
    split: 'dev',
    traits: ['spans-segments', 'absolute-date'],
    segments: [
      "One more thing about the lab report for this unit. You'll want to include your measurements and the error analysis.",
      "And that needs to be in by November 3rd. Okay, let's talk about the next circuit.",
    ],
    tasks: [
      {
        title: /lab report/i,
        kind: 'assignment',
        spokenDue: /nov.*3/i,
        dates: ['2026-11-03'],
        from: [0, 1],
      },
    ],
  },
  {
    id: 'correction-moves-quiz',
    split: 'dev',
    traits: ['correction', 'relative-date'],
    segments: [
      "There'll be a quiz on Monday covering recursion.",
      "Hang on, actually, Monday is a holiday, so let's move that quiz to Wednesday instead.",
    ],
    tasks: [
      {
        title: /quiz/i,
        kind: 'quiz',
        spokenDue: /wednesday/i,
        dates: ['2026-10-07', '2026-10-14'],
        from: [0, 1],
      },
    ],
  },
  {
    id: 'chapter-1-vs-10',
    split: 'dev',
    traits: ['similar-tasks', 'several-tasks', 'relative-date'],
    segments: [
      'For Thursday, read chapter 1. And then for next Tuesday, read chapter 10, which is the one on graphs.',
    ],
    tasks: [
      {
        title: /chapter (1|one)\b/i,
        kind: 'reading',
        spokenDue: /thursday/i,
        dates: ['2026-10-08'],
        from: [0],
      },
      {
        title: /chapter (10|ten)\b/i,
        kind: 'reading',
        spokenDue: /tuesday/i,
        dates: ['2026-10-13'],
        from: [0],
      },
    ],
  },
  {
    id: 'repeated-reminder',
    split: 'dev',
    traits: ['repeated-reminder', 'relative-date'],
    segments: [
      "Don't forget problem set 2 is due Tuesday at five.",
      'A hash table gives you constant time lookup on average, as long as the load factor stays reasonable.',
      "And again, please, problem set 2, Tuesday at five. I don't take late work.",
    ],
    tasks: [
      {
        title: /problem set\s*(2|two)/i,
        kind: 'assignment',
        spokenDue: /tuesday/i,
        dates: ['2026-10-13'],
        time: '17:00',
        from: [0, 2],
      },
    ],
  },
  {
    id: 'buried-in-lecture',
    split: 'dev',
    traits: ['buried-in-lecture', 'relative-date'],
    segments: [
      'So when the tree gets unbalanced we rotate at the lowest node that violates the height rule, and that restores the invariant.',
      "Rotations are constant time, so insert stays logarithmic. Oh, and the quiz is Wednesday, it's on this stuff. So let's do an example.",
      'Say we insert ten, then twenty, then thirty. Thirty makes the root right heavy, so we rotate left.',
    ],
    tasks: [
      {
        title: /quiz/i,
        kind: 'quiz',
        spokenDue: /wednesday/i,
        dates: ['2026-10-07', '2026-10-14'],
        from: [1],
      },
    ],
  },
  {
    id: 'study-and-attend',
    split: 'dev',
    traits: ['several-tasks', 'relative-date'],
    segments: [
      "Before the review session tomorrow at four, go back over your notes on dynamic programming. You'll get much more out of it.",
    ],
    tasks: [
      {
        title: /review session/i,
        kind: 'attend',
        spokenDue: /tomorrow/i,
        dates: ['2026-10-07'],
        time: '16:00',
        from: [0],
        optional: true,
      },
      {
        title: /notes|dynamic programming/i,
        kind: 'study',
        spokenDue: /tomorrow|before/i,
        dates: ['2026-10-07'],
        from: [0],
      },
    ],
  },
  {
    id: 'bring-laptop',
    split: 'dev',
    traits: ['no-date', 'relative-date'],
    segments: [
      "Next time we're doing the lab here in class, so please bring your laptop with Python installed.",
    ],
    tasks: [
      {
        title: /laptop|python/i,
        kind: 'attend',
        spokenDue: /next time/i,
        dates: [],
        from: [0],
      },
    ],
  },
  {
    id: 'office-hours-meeting',
    split: 'dev',
    traits: ['relative-date'],
    segments: [
      "If you still don't have a project topic, come meet with me in office hours on Thursday so we can narrow it down.",
    ],
    tasks: [
      {
        title: /meet|office hours/i,
        kind: 'meeting',
        spokenDue: /thursday/i,
        dates: ['2026-10-08'],
        from: [0],
      },
    ],
  },
  {
    id: 'meet-project-group',
    split: 'dev',
    traits: ['no-date', 'buried-in-lecture'],
    segments: [
      'Recursion needs a base case or it never stops.',
      "Also, meet with your project group at least once before the proposal is due and decide who's doing what. Okay, back to the call stack.",
    ],
    tasks: [
      {
        title: /meet|group/i,
        kind: 'meeting',
        spokenDue: null,
        dates: [],
        from: [1],
      },
    ],
  },
  {
    id: 'advisor-appointment',
    split: 'dev',
    traits: ['absolute-date'],
    segments: [
      'Seniors, book an appointment with your advisor before November 2nd so your graduation check gets signed.',
    ],
    tasks: [
      {
        title: /appointment|advisor/i,
        kind: 'meeting',
        spokenDue: /november 2/i,
        dates: ['2026-11-02'],
        from: [0],
      },
    ],
  },

  // ---- dev: nothing to extract ---------------------------------------------
  {
    id: 'trap-deadline-scheduler',
    split: 'dev',
    traits: ['trap-topic-word'],
    segments: [
      'The earliest deadline first scheduler picks whichever task has the nearest due time, and it preempts anything with a later deadline.',
    ],
    tasks: [],
  },
  {
    id: 'trap-grad-school-exam',
    split: 'dev',
    traits: ['trap-anecdote'],
    segments: [
      'When I was in grad school we had an exam on this every single week, and honestly it was terrible. Anyway.',
    ],
    tasks: [],
  },
  {
    id: 'trap-example-homework-problem',
    split: 'dev',
    traits: ['trap-topic-word'],
    segments: [
      "Let's look at this homework problem from the textbook as an example of recursion. We'll just do it together now on the board.",
    ],
    tasks: [],
  },
  {
    id: 'trap-interviews-friday',
    split: 'dev',
    traits: ['trap-other-people'],
    segments: [
      "Some companies ask this question in interviews. A friend of mine had to do it on a Friday afternoon, and she's got a final round next week.",
    ],
    tasks: [],
  },
  {
    id: 'trap-if-on-an-exam',
    split: 'dev',
    traits: ['trap-hypothetical'],
    segments: [
      'If you saw this on an exam, you would first draw the recursion tree. That is usually the fastest way to see the running time.',
    ],
    tasks: [],
  },
  {
    id: 'trap-last-weeks-quiz',
    split: 'dev',
    traits: ['trap-past-event'],
    segments: [
      "Most of you did well on last week's quiz, the average was around eighty. The homework you turned in on Monday looked good too.",
    ],
    tasks: [],
  },
  {
    id: 'trap-quiz-cancelled',
    split: 'dev',
    traits: ['trap-cancelled'],
    segments: [
      "Good news, the quiz on Friday is cancelled, so you don't need to worry about that.",
    ],
    tasks: [],
  },
  {
    id: 'trap-no-homework',
    split: 'dev',
    traits: ['trap-no-work'],
    segments: [
      "There's no homework this week, because of the holiday. Enjoy the break.",
    ],
    tasks: [],
  },
  {
    id: 'trap-next-class-topic',
    split: 'dev',
    traits: ['trap-future-topic'],
    segments: [
      "Next class we'll talk about graphs, and on Thursday we'll get into shortest paths. That's it for today.",
    ],
    tasks: [],
  },
  {
    id: 'lecture-only-hashing',
    split: 'dev',
    traits: ['lecture-only'],
    segments: [
      'A linear search visits each item, while binary search repeatedly halves a sorted list.',
      'That makes binary search much faster on large inputs, but you pay for keeping the data sorted.',
      'So which one you pick depends on how often the data changes.',
    ],
    tasks: [],
  },
  {
    id: 'trap-met-with-dean',
    split: 'dev',
    traits: ['trap-past-event', 'trap-other-people'],
    segments: [
      'I met with the dean last week about the new lab space, and it should open next spring.',
    ],
    tasks: [],
  },
  {
    id: 'trap-study-group-anecdote',
    split: 'dev',
    traits: ['trap-anecdote'],
    segments: [
      'When I was a student I met my study group at the library every Sunday, and honestly that is how I passed thermodynamics.',
    ],
    tasks: [],
  },

  // ---- dev: a former holdout, used up once its score shaped the rules -------
  {
    id: 'essay-two-weeks',
    split: 'dev',
    traits: ['relative-date'],
    segments: [
      "Your first essay is on the causes of the French Revolution. It's about five pages, and it's due two weeks from Friday.",
    ],
    tasks: [
      {
        title: /essay/i,
        kind: 'assignment',
        spokenDue: /two weeks from friday/i,
        dates: ['2026-10-23'],
        from: [0],
      },
    ],
  },
  {
    id: 'final-exam-date-room',
    split: 'dev',
    traits: ['absolute-date', 'time'],
    segments: [
      'The final exam is December 14th at 8 AM, and it will be in the main auditorium, not this room.',
    ],
    tasks: [
      {
        title: /final/i,
        kind: 'exam',
        spokenDue: /dec.*14/i,
        dates: ['2026-12-14'],
        time: '08:00',
        from: [0],
      },
    ],
  },
  {
    id: 'midnight-tonight',
    split: 'dev',
    traits: ['relative-date', 'time'],
    segments: [
      'The pre lab survey closes at midnight tonight, so if you have not done it, do it today. It takes about five minutes.',
    ],
    tasks: [
      {
        title: /survey|pre\s?-?lab/i,
        kind: 'assignment',
        spokenDue: /midnight|tonight/i,
        dates: ['2026-10-06', '2026-10-07'],
        from: [0],
      },
    ],
  },
  {
    id: 'pages-for-monday',
    split: 'dev',
    traits: ['relative-date'],
    segments: [
      'For Monday, take a look at pages 40 to 65 in the Hughes book. We will discuss it in section.',
    ],
    tasks: [
      {
        title: /pages?\s*40|hughes/i,
        kind: 'reading',
        spokenDue: /monday/i,
        dates: ['2026-10-12'],
        from: [0],
      },
    ],
  },
  {
    id: 'asr-problem-set-garbled',
    split: 'dev',
    traits: ['asr-error', 'relative-date'],
    segments: [
      "So, um, the p set three is do Thursday, and you know, I'd start it early because the last part is kind of tricky.",
    ],
    tasks: [
      {
        title: /(p\s?-?set|problem set)\s*(3|three)/i,
        kind: 'assignment',
        spokenDue: /thursday/i,
        dates: ['2026-10-08', '2026-10-15'],
        from: [0],
      },
    ],
  },
  {
    id: 'correction-later-date',
    split: 'dev',
    traits: ['correction', 'absolute-date', 'spans-segments'],
    segments: [
      'The group presentation slides are due October 20th.',
      'Sorry, I looked at the wrong calendar. Make that October 27th.',
    ],
    tasks: [
      {
        title: /presentation|slides/i,
        kind: 'project',
        spokenDue: /oct.*27|27/i,
        dates: ['2026-10-27'],
        from: [0, 1],
      },
    ],
  },
  {
    id: 'two-problem-sets',
    split: 'dev',
    traits: ['similar-tasks', 'several-tasks', 'relative-date'],
    segments: [
      'Problem set 5 is due this Friday. Problem set 6 goes up that same day, and that one is due the Friday after.',
    ],
    tasks: [
      {
        title: /problem set\s*(5|five)/i,
        kind: 'assignment',
        spokenDue: /this friday/i,
        dates: ['2026-10-09'],
        from: [0],
      },
      {
        title: /problem set\s*(6|six)/i,
        kind: 'assignment',
        spokenDue: /friday after/i,
        dates: ['2026-10-16'],
        from: [0],
      },
    ],
  },
  {
    id: 'task-then-long-tangent',
    split: 'dev',
    traits: ['buried-in-lecture', 'relative-date'],
    segments: [
      'Cell membranes are selectively permeable, so small nonpolar molecules cross directly while ions need a channel.',
      'Remember to finish the online module on osmosis by Sunday night, since we build on it next week.',
      'So if we put this cell in a hypertonic solution, water leaves and the cell shrinks.',
    ],
    tasks: [
      {
        title: /module|osmosis/i,
        kind: 'assignment',
        spokenDue: /sunday/i,
        dates: ['2026-10-11'],
        from: [1],
      },
    ],
  },

  // ---- dev: former holdout, nothing to extract ------------------------------
  {
    id: 'trap-history-dates',
    split: 'dev',
    traits: ['trap-topic-word'],
    segments: [
      'The treaty was due to be signed on October 23rd, but the delegates met again the next Monday and the deadline passed.',
    ],
    tasks: [],
  },
  {
    id: 'trap-final-answer',
    split: 'dev',
    traits: ['trap-topic-word'],
    segments: [
      'So the final answer is twelve. This test tells us the series converges, and the project matrix reads the same on Thursday data.',
    ],
    tasks: [],
  },
  {
    id: 'trap-past-students',
    split: 'dev',
    traits: ['trap-past-event', 'trap-other-people'],
    segments: [
      'Students last year had a terrible time with the midterm, and some of them turned their projects in two weeks late.',
    ],
    tasks: [],
  },
  {
    id: 'trap-midterm-not-covered',
    split: 'dev',
    traits: ['trap-no-work'],
    segments: [
      "This won't be on the exam, and you don't have to read that section. I just think it's cool.",
    ],
    tasks: [],
  },
  {
    id: 'trap-rhetorical-study',
    split: 'dev',
    traits: ['trap-hypothetical'],
    segments: [
      'Imagine you have to study for an exam and you have three days. That is exactly the knapsack problem we just wrote down.',
    ],
    tasks: [],
  },
  {
    id: 'lecture-only-biology',
    split: 'dev',
    traits: ['lecture-only'],
    segments: [
      'Mitochondria produce most of the ATP in the cell, through a chain of reactions along the inner membrane.',
      'Next, the proton gradient drives ATP synthase, a bit like water turning a mill.',
    ],
    tasks: [],
  },
  // ---- dev: second former holdout -------------------------------------------
  {
    id: 'pharmacology-case-write-up',
    split: 'dev',
    traits: ['absolute-date', 'time'],
    segments: [
      'Beta blockers reduce heart rate by acting on the sympathetic system. The case write up on hypertension is due November 12th by 5 PM.',
    ],
    tasks: [
      {
        title: /case|write\s?-?up|hypertension/i,
        kind: 'assignment',
        spokenDue: /nov.*12/i,
        dates: ['2026-11-12'],
        time: '17:00',
        from: [0],
      },
    ],
  },
  {
    id: 'economics-reading-weekend',
    split: 'dev',
    traits: ['relative-date'],
    segments: [
      'Before Monday I want everyone to read the Krugman article on tariffs. It is on the course site.',
    ],
    tasks: [
      {
        title: /krugman|article|tariff/i,
        kind: 'reading',
        spokenDue: /monday/i,
        dates: ['2026-10-12'],
        from: [0],
      },
    ],
  },
  {
    id: 'statistics-exam-asr',
    split: 'dev',
    traits: ['asr-error', 'relative-date'],
    segments: [
      'So the second exam, um, its going to be a week from today, same room, and you get a formula sheet.',
    ],
    tasks: [
      {
        title: /exam/i,
        kind: 'exam',
        spokenDue: /week from today/i,
        dates: ['2026-10-13'],
        from: [0],
      },
    ],
  },
  {
    id: 'chemistry-prelab-correction',
    split: 'dev',
    traits: ['correction', 'relative-date'],
    segments: [
      'Your titration report is due Thursday.',
      'Actually no, the lab was delayed, so the titration report is due next Tuesday instead.',
    ],
    tasks: [
      {
        title: /titration/i,
        kind: 'assignment',
        spokenDue: /tuesday/i,
        dates: ['2026-10-13'],
        from: [0, 1],
      },
    ],
  },
  {
    id: 'literature-two-chapters',
    split: 'dev',
    traits: ['similar-tasks', 'several-tasks', 'relative-date'],
    segments: [
      'Read chapter 2 of Beloved for Wednesday. Then chapter 12 is for next Monday.',
    ],
    tasks: [
      {
        title: /chapter\s*(2|two)\b/i,
        kind: 'reading',
        spokenDue: /wednesday/i,
        dates: ['2026-10-07'],
        from: [0],
      },
      {
        title: /chapter\s*(12|twelve)\b/i,
        kind: 'reading',
        spokenDue: /monday/i,
        dates: ['2026-10-12'],
        from: [0],
      },
    ],
  },
  {
    id: 'physics-buried-quiz',
    split: 'dev',
    traits: ['buried-in-lecture', 'relative-date'],
    segments: [
      'Angular momentum is conserved when there is no net external torque, which is why a skater spins faster with her arms in.',
      'There is a short quiz on this on Friday, just ten minutes at the start of class.',
      'Now let us write the same idea as an equation and take the derivative.',
    ],
    tasks: [
      {
        title: /quiz/i,
        kind: 'quiz',
        spokenDue: /friday/i,
        dates: ['2026-10-09'],
        from: [1],
      },
    ],
  },
  {
    id: 'design-studio-critique',
    split: 'dev',
    traits: ['no-date', 'relative-date'],
    segments: [
      'Please bring your sketchbook and three concept drawings to studio next class, we are doing group critiques.',
    ],
    tasks: [
      {
        title: /sketchbook|drawings|concept/i,
        kind: 'attend',
        spokenDue: /next class/i,
        dates: [],
        from: [0],
      },
    ],
  },
  {
    id: 'cs-project-milestone',
    split: 'dev',
    traits: ['spans-segments', 'absolute-date'],
    segments: [
      'Let me say something about the first project milestone. Your team needs a working database schema.',
      'It has to be pushed to your repository by October 19th.',
    ],
    tasks: [
      {
        title: /milestone|schema|project/i,
        kind: 'project',
        spokenDue: /oct.*19/i,
        dates: ['2026-10-19'],
        from: [0, 1],
      },
    ],
  },

  // ---- dev: second former holdout, nothing to extract -----------------------
  {
    id: 'trap-law-filing-deadline',
    split: 'dev',
    traits: ['trap-topic-word'],
    segments: [
      'The plaintiff missed the filing deadline on March 2nd, so the court dismissed the case and the appeal was due within thirty days.',
    ],
    tasks: [],
  },
  {
    id: 'trap-medical-test-results',
    split: 'dev',
    traits: ['trap-topic-word'],
    segments: [
      'The blood test came back on Friday and the report showed elevated enzymes, so the clinicians ordered a second exam of the liver.',
    ],
    tasks: [],
  },
  {
    id: 'trap-suppose-final-exam',
    split: 'dev',
    traits: ['trap-hypothetical'],
    segments: [
      'Suppose a student studies four hours for the final exam on Monday. How would we model the probability that they pass?',
    ],
    tasks: [],
  },
  {
    id: 'trap-graded-midterms',
    split: 'dev',
    traits: ['trap-past-event'],
    segments: [
      'I finished grading the midterms over the weekend. Overall the class did better than I expected on the essay question.',
    ],
    tasks: [],
  },
  {
    id: 'trap-optional-not-required',
    split: 'dev',
    traits: ['trap-no-work'],
    segments: [
      'That textbook section is not required, nothing from it is on the test, so skip it unless you are curious.',
    ],
    tasks: [],
  },
  {
    id: 'trap-next-week-topic',
    split: 'dev',
    traits: ['trap-future-topic'],
    segments: [
      'On Wednesday we will cover the Civil War, and next week we move on to Reconstruction.',
    ],
    tasks: [],
  },
  {
    id: 'lecture-only-geology',
    split: 'dev',
    traits: ['lecture-only'],
    segments: [
      'Sedimentary rock forms in layers, and the oldest layers usually sit at the bottom.',
      'Faults can break that order, which is how geologists read the history of a region.',
    ],
    tasks: [],
  },
  // ---- holdout: tasks ------------------------------------------------------
  {
    id: 'nursing-care-plan',
    split: 'dev',
    traits: ['absolute-date', 'time'],
    segments: [
      'Your care plan for the diabetic patient scenario is due October 30th at 9 AM, and it goes in the dropbox on the course page.',
    ],
    tasks: [
      {
        title: /care plan/i,
        kind: 'assignment',
        spokenDue: /oct.*30/i,
        dates: ['2026-10-30'],
        time: '09:00',
        from: [0],
      },
    ],
  },
  {
    id: 'philosophy-reading-thursday',
    split: 'dev',
    traits: ['relative-date'],
    segments: [
      'That is Kant on duty. For Thursday I would like you to read the first two sections of the Groundwork.',
    ],
    tasks: [
      {
        title: /groundwork|sections?|kant/i,
        kind: 'reading',
        spokenDue: /thursday/i,
        dates: ['2026-10-08'],
        from: [0],
      },
    ],
  },
  {
    id: 'calculus-exam-asr',
    split: 'dev',
    traits: ['asr-error', 'relative-date'],
    segments: [
      "All right the mid term two is, uh, next Wednesday and they're allowed calculators, so bring one.",
    ],
    tasks: [
      {
        title: /mid\s?term/i,
        kind: 'exam',
        spokenDue: /wednesday/i,
        dates: ['2026-10-07', '2026-10-14'],
        from: [0],
      },
    ],
  },
  {
    id: 'spanish-oral-correction',
    split: 'dev',
    traits: ['correction', 'relative-date'],
    segments: [
      'The oral presentation is this Friday.',
      'Wait, no, sorry, half of you have a field trip, so we are moving it to next Monday.',
    ],
    tasks: [
      {
        title: /oral|presentation/i,
        kind: 'project',
        spokenDue: /monday/i,
        dates: ['2026-10-12'],
        from: [0, 1],
      },
    ],
  },
  {
    id: 'sociology-two-memos',
    split: 'dev',
    traits: ['similar-tasks', 'several-tasks', 'absolute-date'],
    segments: [
      'Memo 1 is due October 15th. Memo 2 is due November 5th, and it builds on the first.',
    ],
    tasks: [
      {
        title: /memo\s*(1|one)\b/i,
        kind: 'assignment',
        spokenDue: /oct.*15/i,
        dates: ['2026-10-15'],
        from: [0],
      },
      {
        title: /memo\s*(2|two)\b/i,
        kind: 'assignment',
        spokenDue: /nov.*5/i,
        dates: ['2026-11-05'],
        from: [0],
      },
    ],
  },
  {
    id: 'astronomy-buried-observation',
    split: 'dev',
    traits: ['buried-in-lecture', 'relative-date'],
    segments: [
      "A star's color tells you its surface temperature, so blue stars are hotter than red ones.",
      'By the way, your observation log needs to be turned in by Sunday, so try to get outside on a clear night.',
      'Next, plot luminosity against temperature and you get the main sequence.',
    ],
    tasks: [
      {
        title: /observation|log/i,
        kind: 'assignment',
        spokenDue: /sunday/i,
        dates: ['2026-10-11'],
        from: [1],
      },
    ],
  },
  {
    id: 'music-recital-attend',
    split: 'dev',
    traits: ['relative-date', 'time'],
    segments: [
      'Everyone needs to attend the faculty recital tomorrow at 7 PM, and write down one thing you noticed about the phrasing.',
    ],
    tasks: [
      {
        title: /recital/i,
        kind: 'attend',
        spokenDue: /tomorrow/i,
        dates: ['2026-10-07'],
        time: '19:00',
        from: [0],
      },
    ],
  },
  {
    id: 'stats-project-spans',
    split: 'dev',
    traits: ['spans-segments', 'absolute-date', 'no-date'],
    segments: [
      "Now, your group's data analysis project. Pick a data set this week and tell me which one in your outline.",
      'That outline has to reach me by October 21st.',
    ],
    tasks: [
      {
        title: /outline/i,
        kind: 'project',
        spokenDue: /oct.*21/i,
        dates: ['2026-10-21'],
        from: [0, 1],
      },
    ],
  },

  // ---- dev, formerly a holdout: nothing to extract ---------------------------------------
  {
    id: 'trap-tax-deadline',
    split: 'dev',
    traits: ['trap-topic-word'],
    segments: [
      'Corporate tax returns are due April 15th, and firms that miss that deadline pay a penalty on the unpaid balance.',
    ],
    tasks: [],
  },
  {
    id: 'trap-psych-study-participants',
    split: 'dev',
    traits: ['trap-topic-word', 'trap-other-people'],
    segments: [
      'In this study, participants read a passage on Monday and took a memory test on Friday, and most of them forgot the details.',
    ],
    tasks: [],
  },
  {
    id: 'trap-imagine-paper',
    split: 'dev',
    traits: ['trap-hypothetical'],
    segments: [
      "Imagine you're writing a paper due tomorrow, and you keep checking your phone. That is what we mean by present bias.",
    ],
    tasks: [],
  },
  {
    id: 'trap-returned-exams',
    split: 'dev',
    traits: ['trap-past-event'],
    segments: [
      'I handed back your exams on Thursday, and the essays from last month were much stronger than I expected.',
    ],
    tasks: [],
  },
  {
    id: 'trap-extra-reading-optional',
    split: 'dev',
    traits: ['trap-no-work'],
    segments: [
      'You really do not need to read the appendix, and there is no quiz this Friday, so relax.',
    ],
    tasks: [],
  },
  {
    id: 'trap-thursday-topic',
    split: 'dev',
    traits: ['trap-future-topic'],
    segments: [
      'On Thursday we will look at supply chains, and the Monday after that I will introduce game theory.',
    ],
    tasks: [],
  },
  {
    id: 'lecture-only-linguistics',
    split: 'dev',
    traits: ['lecture-only'],
    segments: [
      'Phonemes are the smallest sounds that change a meaning, like the difference between bat and pat.',
      'Each language picks its own set, which is why adults find some contrasts hard to hear.',
    ],
    tasks: [],
  },

  // ---- holdout: written after the prompt was fixed, scored once ------------
  {
    id: 'geology-field-report',
    split: 'holdout',
    traits: ['absolute-date', 'time'],
    segments: [
      'Your field report on the quarry trip is due November 12th at 5 PM.',
    ],
    tasks: [
      {
        title: /field report/i,
        kind: 'assignment',
        spokenDue: /nov.*12/i,
        dates: ['2026-11-12'],
        time: '17:00',
        from: [0],
      },
    ],
  },
  {
    id: 'classics-read-before-friday',
    split: 'holdout',
    traits: ['relative-date'],
    segments: ['Before Friday please read the second part of the Odyssey.'],
    tasks: [
      {
        title: /odyssey/i,
        kind: 'reading',
        spokenDue: /friday/i,
        dates: ['2026-10-09'],
        from: [0],
      },
    ],
  },
  {
    id: 'second-exam-next-tuesday',
    split: 'holdout',
    traits: ['relative-date'],
    segments: ['Your second exam is next Tuesday in the usual room.'],
    tasks: [
      {
        title: /exam/i,
        kind: 'exam',
        spokenDue: /next tuesday/i,
        dates: ['2026-10-13'],
        from: [0],
      },
    ],
  },
  {
    id: 'chem-writeup-correction',
    split: 'holdout',
    traits: ['correction', 'relative-date'],
    segments: [
      "The chemistry lab writeup is due this Thursday. Actually, the instruments were down, so let's make it next Monday.",
    ],
    tasks: [
      {
        title: /lab|write\s?-?up/i,
        kind: 'assignment',
        spokenDue: /next monday/i,
        dates: ['2026-10-12'],
        from: [0],
      },
    ],
  },
  {
    id: 'two-worksheets',
    split: 'holdout',
    traits: ['similar-tasks', 'several-tasks', 'relative-date'],
    segments: [
      'Worksheet three is due Wednesday, and worksheet four is due Friday.',
    ],
    tasks: [
      {
        title: /worksheet\s*(3|three)/i,
        kind: 'assignment',
        spokenDue: /wednesday/i,
        dates: ['2026-10-07'],
        from: [0],
      },
      {
        title: /worksheet\s*(4|four)/i,
        kind: 'assignment',
        spokenDue: /friday/i,
        dates: ['2026-10-09'],
        from: [0],
      },
    ],
  },
  {
    id: 'pop-quiz-do-friday',
    split: 'holdout',
    traits: ['asr-error', 'relative-date'],
    segments: ['The pop quiz on the atoms chapter is do this Friday.'],
    tasks: [
      {
        title: /quiz/i,
        kind: 'quiz',
        spokenDue: /friday/i,
        dates: ['2026-10-09'],
        from: [0],
      },
    ],
  },
  {
    id: 'biology-buried-signup',
    split: 'holdout',
    traits: ['buried-in-lecture', 'relative-date'],
    segments: [
      'Mitosis splits one cell into two identical cells.',
      'Oh, and sign up for a lab slot by tomorrow night, the sheet is on my door.',
      'Meiosis, on the other hand, makes four cells with half the chromosomes.',
    ],
    tasks: [
      {
        title: /lab slot|sign up/i,
        kind: 'assignment',
        spokenDue: /tomorrow/i,
        dates: ['2026-10-07'],
        from: [1],
      },
    ],
  },
  {
    id: 'thesis-next-class',
    split: 'holdout',
    traits: ['no-date'],
    segments: ['For next class, bring your draft thesis statement.'],
    tasks: [
      {
        title: /thesis/i,
        kind: 'assignment',
        spokenDue: /next class/i,
        dates: [],
        from: [0],
      },
    ],
  },
  {
    id: 'capstone-demo-spans',
    split: 'holdout',
    traits: ['spans-segments', 'absolute-date'],
    segments: [
      "Let's talk about your capstone demo.",
      "It needs to run on a real device, and you'll present it on December 3rd.",
    ],
    tasks: [
      {
        title: /capstone|demo/i,
        kind: 'project',
        spokenDue: /dec.*3/i,
        dates: ['2026-12-03'],
        from: [0, 1],
      },
    ],
  },
  {
    id: 'final-in-the-gym',
    split: 'holdout',
    traits: ['absolute-date'],
    segments: [
      "Start studying for the final now, it's on December 14th in the gym.",
    ],
    tasks: [
      {
        title: /final/i,
        kind: 'exam',
        spokenDue: /dec.*14/i,
        dates: ['2026-12-14'],
        from: [0],
      },
    ],
  },
  {
    id: 'trap-audit-deadline',
    split: 'holdout',
    traits: ['trap-topic-word'],
    segments: [
      'A tax audit report is filed on March 31st by the accounting firm, and the deadline is strict.',
    ],
    tasks: [],
  },
  {
    id: 'trap-reading-study-scores',
    split: 'holdout',
    traits: ['trap-topic-word'],
    segments: [
      'In the study, each group took a reading test on Monday, and scores rose by ten percent.',
    ],
    tasks: [],
  },
  {
    id: 'trap-say-a-paper',
    split: 'holdout',
    traits: ['trap-hypothetical'],
    segments: [
      'Say your professor assigned a paper due tomorrow, how would you split the work?',
    ],
    tasks: [],
  },
  {
    id: 'trap-last-weeks-quiz-held',
    split: 'holdout',
    traits: ['trap-past-event'],
    segments: [
      "Last week's quiz went really well, and the essays you turned in were great.",
    ],
    tasks: [],
  },
  {
    id: 'trap-no-homework-weekend',
    split: 'holdout',
    traits: ['trap-no-work'],
    segments: ["There's no homework this week, so enjoy the long weekend."],
    tasks: [],
  },
  {
    id: 'trap-quiz-cancelled-holiday',
    split: 'holdout',
    traits: ['trap-cancelled'],
    segments: ['The quiz on Friday is cancelled because of the holiday.'],
    tasks: [],
  },
  {
    id: 'trap-french-revolution-topic',
    split: 'holdout',
    traits: ['trap-future-topic'],
    segments: [
      "Next week we turn to the French Revolution, and on Monday we'll start with the Estates General.",
    ],
    tasks: [],
  },
  {
    id: 'trap-failed-my-exam',
    split: 'holdout',
    traits: ['trap-anecdote'],
    segments: [
      'When I was a student, I failed my first chemistry exam and had to retake it in May.',
    ],
    tasks: [],
  },
  {
    id: 'trap-seniors-defense',
    split: 'holdout',
    traits: ['trap-other-people'],
    segments: [
      "The seniors have their thesis defense next Tuesday, but that doesn't involve this class.",
    ],
    tasks: [],
  },
  {
    id: 'lecture-only-tectonics',
    split: 'holdout',
    traits: ['lecture-only'],
    segments: [
      'Tectonic plates move a few centimeters each year.',
      'Where they collide you get mountains, and where they pull apart you get rift valleys.',
    ],
    tasks: [],
  },
];
