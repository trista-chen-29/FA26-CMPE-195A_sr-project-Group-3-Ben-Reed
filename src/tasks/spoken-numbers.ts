// Spoken numbers as digits, so "problem set two" and "Problem set 2" compare
// equal and "October twenty third" and "eleven fifty nine" can be parsed.
const ones: Record<string, number> = {
  one: 1,
  first: 1,
  two: 2,
  second: 2,
  three: 3,
  third: 3,
  four: 4,
  fourth: 4,
  five: 5,
  fifth: 5,
  six: 6,
  sixth: 6,
  seven: 7,
  seventh: 7,
  eight: 8,
  eighth: 8,
  nine: 9,
  ninth: 9,
};
const teens: Record<string, number> = {
  ten: 10,
  tenth: 10,
  eleven: 11,
  eleventh: 11,
  twelve: 12,
  twelfth: 12,
  thirteen: 13,
  thirteenth: 13,
  fourteen: 14,
  fourteenth: 14,
  fifteen: 15,
  fifteenth: 15,
  sixteen: 16,
  sixteenth: 16,
  seventeen: 17,
  seventeenth: 17,
  eighteen: 18,
  eighteenth: 18,
  nineteen: 19,
  nineteenth: 19,
};
const tens: Record<string, number> = {
  twenty: 20,
  twentieth: 20,
  thirty: 30,
  thirtieth: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
};
const word = (table: Record<string, number>) => Object.keys(table).join('|');
const pattern = new RegExp(
  `\\b(?:(${word(tens)})(?:[\\s-]+(${word(ones)}))?|(${word(teens)})|(${word(ones)}))\\b`,
  'gi',
);

export function digitsFromWords(text: string): string {
  return text.replace(pattern, (_match, ten, one, teen, single) => {
    if (ten)
      return String(
        tens[ten.toLowerCase()] + (one ? ones[one.toLowerCase()] : 0),
      );
    if (teen) return String(teens[teen.toLowerCase()]);
    return String(ones[single.toLowerCase()]);
  });
}
