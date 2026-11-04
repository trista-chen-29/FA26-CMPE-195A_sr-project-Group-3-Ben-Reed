// Turns a spoken due phrase into a deadline in code, because small models are
// unreliable at date arithmetic. Dates are plain YYYY-MM-DD wall-clock days in
// the recording's time zone (see Deadline in src/shared/contracts.ts).
import type { Deadline } from '../shared/contracts';
import { digitsFromWords } from './spoken-numbers';

const months = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];
// JavaScript's getUTCDay order.
const weekdays = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];
const weekdayPattern = weekdays.join('|');

const iso = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
const addDays = (date: string, days: number) => {
  const [year, month, day] = date.split('-').map(Number);
  return iso(year, month - 1, day + days);
};
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

// The next such weekday after `from`, never `from` itself: a teacher saying
// "due Tuesday" on a Tuesday means next week.
const upcoming = (from: string, weekday: number) =>
  addDays(from, (weekday - weekdayOf(from) + 7) % 7 || 7);

// "Next Thursday" in the following Monday-to-Sunday week. Said on a Tuesday it
// could also mean this Thursday; the later date is the safer one to miss by.
function nextWeeks(from: string, weekday: number) {
  const mondayOffset = (weekdayOf(from) + 6) % 7;
  const nextMonday = addDays(from, 7 - mondayOffset);
  return addDays(nextMonday, (weekday + 6) % 7);
}

function resolveDate(text: string, today: string): string | null {
  const [year] = today.split('-').map(Number);

  const monthDay =
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:the\s+)?(\d{1,2})(?!\d|:)/.exec(
      text,
    ) ??
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/.exec(
      text,
    );
  if (monthDay) {
    const [monthText, dayText] = /^\d/.test(monthDay[1])
      ? [monthDay[2], monthDay[1]]
      : [monthDay[1], monthDay[2]];
    const date = iso(year, months.indexOf(monthText), Number(dayText));
    return date < today
      ? iso(year + 1, months.indexOf(monthText), Number(dayText))
      : date;
  }

  const weeksFrom = new RegExp(
    `\\b(a|\\d+)\\s+weeks?\\s+from\\s+(today|now|${weekdayPattern})\\b`,
  ).exec(text);
  if (weeksFrom) {
    const count = weeksFrom[1] === 'a' ? 1 : Number(weeksFrom[1]);
    const base = weekdays.includes(weeksFrom[2])
      ? upcoming(today, weekdays.indexOf(weeksFrom[2]))
      : today;
    return addDays(base, count * 7);
  }

  const after = new RegExp(`\\b(${weekdayPattern})\\s+after\\b`).exec(text);
  if (after) return addDays(upcoming(today, weekdays.indexOf(after[1])), 7);

  const next = new RegExp(`\\bnext\\s+(${weekdayPattern})\\b`).exec(text);
  if (next) return nextWeeks(today, weekdays.indexOf(next[1]));

  const weekday = new RegExp(`\\b(${weekdayPattern})\\b`).exec(text);
  if (weekday) return upcoming(today, weekdays.indexOf(weekday[1]));

  if (/\btomorrow\b/.test(text)) return addDays(today, 1);
  if (/\b(today|tonight|midnight)\b/.test(text)) return today;
  return null;
}

function resolveTime(text: string): string | null {
  if (/\bnoon\b/.test(text)) return '12:00';
  if (/\bmidnight\b/.test(text)) return '23:59';
  const clock =
    /\b(\d{1,2})(?:[:\s](\d{2}))?\s*([ap])\.?\s?m\b/.exec(text) ??
    /\bat\s+(\d{1,2})(?:[:\s](\d{2}))?(?!\d)()/.exec(text);
  if (!clock) return null;
  let hour = Number(clock[1]);
  const minute = clock[2] ? Number(clock[2]) : 0;
  if (hour > 23 || minute > 59) return null;
  if (clock[3] === 'p' && hour < 12) hour += 12;
  if (clock[3] === 'a' && hour === 12) hour = 0;
  // Without AM or PM, "at five" in a lecture means the afternoon.
  if (!clock[3] && hour >= 1 && hour <= 7) hour += 12;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

const numberWord =
  '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty)';
const clockTime = `(?:noon|midnight|\\d{1,2}(?::\\d{2})?(?:\\s*[ap]\\.?\\s?m\\.?)?|${numberWord}(?:[\\s-]+${numberWord}){0,2}(?:\\s*[ap]\\.?\\s?m\\.?)?)`;
const timeTail = `(?:\\s+(?:at|by)\\s+${clockTime})?`;
const monthName =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const dayOfMonth = `(?:\\d{1,2}(?:st|nd|rd|th)?|(?:twenty|thirty)[\\s-]+\\w+|\\w+(?:st|nd|rd|th))`;
const weekdayWord = '(?:mon|tues|wednes\\s?|thurs|fri|satur|sun)day';
const duePhrase = new RegExp(
  [
    `${monthName}\\s+(?:the\\s+)?${dayOfMonth}${timeTail}`,
    `(?:a|one|two|three|\\d+)\\s+weeks?\\s+from\\s+(?:today|now|${weekdayWord})`,
    `(?:the\\s+)?${weekdayWord}\\s+after`,
    `(?:next|this)\\s+${weekdayWord}${timeTail}`,
    `${weekdayWord}(?:\\s+night)?${timeTail}`,
    `tomorrow${timeTail}`,
    `(?:at\\s+)?midnight(?:\\s+tonight)?`,
    'tonight',
    'next (?:class|time|week)',
  ].join('|'),
  'gi',
);

export type DuePhrase = { text: string; index: number };

// Date phrases as spoken, in order. "Next class" has no calendar date, but it
// is still what the speaker said and worth keeping with the task.
export function findDuePhrases(text: string): DuePhrase[] {
  return [...text.matchAll(duePhrase)].map((match) => ({
    text: match[0],
    index: match.index,
  }));
}

// `today` is the recording's local date. Null when the phrase names no date
// that can be worked out, such as "next class".
export function resolveDeadline(
  spoken: string | null,
  today: string,
): Deadline | null {
  if (!spoken) return null;
  const text = digitsFromWords(spoken.toLowerCase()).replace(
    /wednes\s+day/g,
    'wednesday',
  );
  const date = resolveDate(text, today);
  return date ? { date, time: resolveTime(text) } : null;
}
