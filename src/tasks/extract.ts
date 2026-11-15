// Finds student tasks in committed transcript segments. The model proposes;
// code decides: a keyword filter limits when it runs, and anything it returns
// must be supported by the text it was given.
import { z } from 'zod';
import { findDuePhrases, type DuePhrase } from './dates';
import { digitsFromWords } from './spoken-numbers';

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};
export type Generate = (messages: ChatMessage[]) => Promise<string>;
export type Candidate = { title: string; due: string | null };

// `do`, `may` and `march` are everyday words, so they count only where they could
// be a date, or Whisper's spelling of "due". Every other word that fires during
// ordinary teaching is kept, since it can be the only sign of a task. A day
// number is matched whole, with its suffix, so the word boundary after it can't
// fall inside "10th".
const dateNumber =
  '\\d{1,2}(?:st|nd|rd|th)?|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|twenty|thirtieth|thirty';
const weekday = 'monday|tuesday|wednes\\s?day|thursday|friday|saturday|sunday';
const taskWords = new RegExp(
  `\\b(due|do (next|this|on|by|tomorrow|tonight|${weekday})|deadline|home\\s?works?|assignments?|p\\s?-?sets?|problem sets?|quiz(zes)?|exams?|mid\\s?terms?|finals?|tests?|projects?|proposals?|reports?|essays?|papers?|labs?|presentations?|slides|modules?|surveys?|worksheets?|read|reading|pages?|chapters?|stud(y|ying)|review|notes|submit|turn(ed)? in|hand in|bring|finish|complete|sign up|meet|meetings?|office hours?|appointments?|${weekday}|tomorrow|tonight|next (week|class|time)|january|february|march (${dateNumber})|april|may (${dateNumber})|june|july|august|september|october|november|december)\\b`,
  'i',
);

export const mayMentionTask = (text: string) => taskWords.test(text);

// Titles only: each reply token costs far more than the prompt, and the due phrase
// comes from the text anyway.
const system = `You find to-dos in a lecture transcript. Report a task only when the speaker tells the students in this class to do or attend something: an assignment, reading, studying, quiz, exam or project. Never report explanations, worked examples, anecdotes, hypotheticals, past events, cancelled work, other people's plans or topics for future lectures. Answer with JSON only: {"tasks":["short title using the speaker's words"]}. Use {"tasks":[]} if there are none.`;

// Deliberately unlike real course material, and checked by groundCandidate so
// that a copied example can't become a task. Scores move a lot with this list, so
// change it only with a run against the fixtures.
const examples: [string, string][] = [
  ['In my day people dreaded the oral exam every Friday.', '{"tasks":[]}'],
  [
    "If this came up on a test, you'd sketch a free body diagram first.",
    '{"tasks":[]}',
  ],
  [
    "Let's do this practice problem from the worksheet together on the board.",
    '{"tasks":[]}',
  ],
  [
    'Next week we will talk about friction. Quiz nine is cancelled.',
    '{"tasks":[]}',
  ],
  [
    'For Friday, skim unit six, and lab two is due next Wednesday at nine.',
    '{"tasks":["Skim unit 6","Lab 2"]}',
  ],
  [
    "Vectors add tip to tail. Oh, and the unit test is Monday, it's on this.",
    '{"tasks":["Unit test"]}',
  ],
  ['Quick reminder, essay two is due Friday.', '{"tasks":["Essay 2"]}'],
  [
    'Your budget sheet for the bake sale needs to be turned in by Sunday, on the club page.',
    '{"tasks":["Budget sheet"]}',
  ],
  [
    'Everyone has to attend the guest talk tomorrow at noon, and jot down one question.',
    '{"tasks":["Attend guest talk"]}',
  ],
];

export const splitSentences = (text: string) => text.split(/(?<=[.!?])\s+/);

// The sentences likely to hold a task, plus the one before each for context.
// Surrounding teaching makes the model miss tasks and invent others.
export function focusWindow(text: string): string {
  const sentences = splitSentences(text);
  const keep = new Set<number>();
  sentences.forEach((sentence, i) => {
    if (!mayMentionTask(sentence)) return;
    if (i > 0) keep.add(i - 1);
    keep.add(i);
  });
  return sentences.filter((_sentence, i) => keep.has(i)).join(' ');
}

export function buildMessages(text: string): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: 'system', content: system }];
  for (const [user, assistant] of examples)
    messages.push(
      { role: 'user', content: user },
      { role: 'assistant', content: assistant },
    );
  messages.push({ role: 'user', content: `${text} /no_think` });
  return messages;
}

const Title = z.string().trim().min(1).max(200);
const Item = z.union([
  Title.transform((title) => ({ title, due: undefined })),
  z.object({ title: Title, due: z.string().nullish() }),
]);
const Output = z.object({ tasks: z.array(z.unknown()) });

// Keeps whatever is usable: the model sometimes adds a stray item beside good ones.
export function parseCandidates(raw: string): Candidate[] {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return [];
  try {
    const parsed = Output.safeParse(JSON.parse(text.slice(start, end + 1)));
    if (!parsed.success) return [];
    return parsed.data.tasks.flatMap((item) => {
      const task = Item.safeParse(item);
      if (!task.success) return [];
      const spoken = task.data.due?.trim() ?? '';
      return {
        title: task.data.title,
        due: !spoken || /^(null|none|n\/a)$/i.test(spoken) ? null : spoken,
      };
    });
  } catch {
    return [];
  }
}

const fillerWords = new Set(
  'a an and are at be by do due for from in is it of on or our please read review study the this to up we will with you your complete finish submit turn hand bring prepare'.split(
    ' ',
  ),
);

export const wordsOf = (text: string): string[] =>
  digitsFromWords(text.toLowerCase()).match(/[\p{L}\p{N}]+/gu) ?? [];

const contentWords = (text: string) =>
  wordsOf(text).filter((word) => !fillerWords.has(word));

const correction = /\b(instead|make that|actually|sorry|moved?|changed?)\b/i;

const heardIn = (word: string, words: string[]) =>
  words.includes(word) || words.join('').includes(word);

// The phrase nearest the task: after its mention if there is one, since people
// tend to name the work first.
function nearestPhrase(sentence: string, title: string): DuePhrase | undefined {
  const phrases = findDuePhrases(sentence);
  if (phrases.length < 2) return phrases[0];
  const lower = digitsFromWords(sentence.toLowerCase());
  const mention = contentWords(title)
    .map((word) => lower.indexOf(word))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)[0];
  if (mention === undefined) return phrases[0];
  return phrases.find((phrase) => phrase.index > mention) ?? phrases.at(-1);
}

// Keeps candidates the text supports: the title's words must have been spoken,
// which also rejects a title copied from a prompt example.
export function groundCandidate(
  candidate: Candidate,
  source: string,
): Candidate | null {
  const words = contentWords(candidate.title);
  if (!words.length) return null;
  const spoken = wordsOf(source);
  const heard = words.filter((word) => heardIn(word, spoken)).length;
  const numbersHeard = words
    .filter((word) => /^\d+$/.test(word))
    .every((word) => spoken.includes(word));
  if (!numbersHeard || heard / words.length < 0.6) return null;
  return { ...candidate, due: dueFromText(candidate, source) };
}

// Takes the due phrase from the text itself: a phrase is literal, and the model
// often drops or invents one. Its answer is used only if it was really spoken.
function dueFromText(candidate: Candidate, source: string): string | null {
  const words = contentWords(candidate.title);
  const sentences = splitSentences(source);
  const overlap = sentences.map((sentence) => {
    const spoken = wordsOf(sentence);
    // A matching number says more than any other word: "chapter 12" belongs
    // with the sentence that says 12, not the one that names the book.
    return words.reduce(
      (score, word) =>
        heardIn(word, spoken) ? score + (/^\d+$/.test(word) ? 2 : 1) : score,
      0,
    );
  });
  const at = overlap.indexOf(Math.max(...overlap));
  const later = sentences.slice(at + 1);
  const corrected = later.find(
    (text) => correction.test(text) && findDuePhrases(text).length,
  );
  const phrase =
    (corrected && findDuePhrases(corrected).at(-1)) ||
    nearestPhrase(sentences[at], candidate.title) ||
    later.map((text) => findDuePhrases(text)[0]).find(Boolean) ||
    (at > 0 && findDuePhrases(sentences[at - 1]).at(-1)) ||
    undefined;
  if (phrase) return phrase.text;
  const due = candidate.due;
  return due &&
    findDuePhrases(due).length &&
    source.toLowerCase().includes(due.toLowerCase())
    ? due
    : null;
}
