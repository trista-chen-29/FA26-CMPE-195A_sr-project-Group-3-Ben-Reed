import { cleanCaption } from '../transcription/hallucination';

// An extractive suggestion: reuse the speaker's words without loading a model.
// Inspect only the opening of a lecture so this stays cheap for long recordings.
export function suggestRecordingTitle(transcript: string): string | null {
  const opening = cleanCaption(transcript.slice(0, 12_000));
  const sentences = opening.split(/(?<=[.!?])\s+/);
  const topicIntro =
    /^(?:today[, ]+)?(?:we(?:['’]ll| will| are going to)|let['’]s)\s+(?:talk about|discuss|explore|cover|study|look at|learn about)\s+/i;
  const clean = (text: string) =>
    text
      .replace(
        /^(?:(?:hello|hi|good morning|good afternoon)\b(?:[, ]+(?:class|everyone)\b)?[,!. ]*|welcome\b(?: back)?(?: to (?:class|the lecture))?[,!. ]*)+/i,
        '',
      )
      .trim();
  const useful = (text: string, minimumWords = 3) =>
    (text.match(/\p{L}[\p{L}\p{N}'’-]*/gu)?.length ?? 0) >= minimumWords &&
    !/^(?:thank you|thanks|see you|okay|ok|all right|can you hear|testing|test test)\b/i.test(
      text,
    );
  const candidates = sentences.map(clean).filter(Boolean);
  const topic = candidates
    .filter((text) => topicIntro.test(text))
    .map((text) => text.replace(topicIntro, ''))
    .find(
      (text) => useful(text, 1) && text.replace(/[^\p{L}]/gu, '').length >= 4,
    );
  const phrase = topic ?? candidates.find((text) => useful(text));
  if (!phrase) return null;
  const words = phrase.split(/\s+/).slice(0, 10);
  while (words.join(' ').length > 80) words.pop();
  const title = words.join(' ').replace(/[^\p{L}\p{N}]+$/u, '');
  return title ? title[0].toLocaleUpperCase() + title.slice(1) : null;
}
