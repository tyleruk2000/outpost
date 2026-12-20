/**
 * Whether a passage says what to do.
 *
 * Asked what to do for a burn, the words like best the passage that says "burn" most: a textbook's page on how deep
 * burns are and how many people have them. The passage wanted is the one that tells its reader what to do: "Cool the
 * affected part with cold water… Do not use creams." Such a passage is told by its instructions, whatever it is
 * about: sentences that begin with a verb telling someone to act ("Cool…", "Keep…", "Call…", ", seek medical help")
 * and the words instructions are given in ("do not", "immediately", "should", "make sure"). Two of them near a word
 * the question is about make a passage one that says what to do about it; one "should" in a description does not, and
 * neither do instructions about something else further down the page.
 *
 * Nothing here knows an injury from another: the verbs are those of acting on a person or a thing, and the subject is
 * the question's.
 */
import { stem } from "./stem.ts";

/** Verbs an instruction begins with: acting on a casualty, a wound, or anything else to be dealt with. */
const VERBS =
  "apply ask avoid begin call check clean continue cool cover dial drink elevate encourage flood flush get give hold immobilise " +
  "immobilize keep lay lean lie lift loosen lower monitor move obtain open phone pinch place pour press protect put raise reassure " +
  "remove rest rinse roll seek send shout sit soak splint squeeze start stay stop support take tell tie tilt turn use wash watch " +
  "wear wrap";

/**
 * A verb of `VERBS` where a clause begins: at the start, after a full stop, a colon, a bullet or a list's number, or
 * after a comma, "then", "and", "not", "immediately" and the like ("if in doubt, seek…", "Do not apply…").
 * The bullets are • ■ ▪ ● ◦, then the en and em dashes.
 */
const IMPERATIVE = new RegExp(
  String.raw`(?:^|[.!?:;,\u2022\u25a0\u25aa\u25cf\u25e6\u2013\u2014\n]|\b\d+[.)]|\b(?:then|and|or|not|never|always|immediately|gently|quickly|carefully|first|next|now|please))\s*(${VERBS.split(" ").join("|")})\b`,
  "giu",
);

/** The words instructions are given in. */
const DIRECTIVE =
  /\b(?:do not|don['\u2019]t|never|immediately|at once|straight away|as soon as possible|make sure|if in doubt|should|must|seek (?:medical|urgent|immediate|emergency|expert)|call (?:for|999|911|112|000|an ambulance|the emergency))\b/giu;

/** How far before and after a word of the subject an instruction may be, in characters: its own sentence and the few after it. */
const BEFORE = 160;
const AFTER = 480;
/** Instructions near the subject, at least, for a passage to say what to do about it. */
const ENOUGH = 2;

const WORD = /[\p{L}\p{N}]+/gu;

/** Where the instructions of `text` are, in the order found. */
function instructionsIn(text: string): number[] {
  const marks = new Set<number>();
  for (const match of text.matchAll(DIRECTIVE)) marks.add(match.index);
  // The verb's own place, so that "seek medical help" is one instruction and not one for each way of finding it.
  for (const match of text.matchAll(IMPERATIVE)) marks.add(match.index + match[0].length - match[1]!.length);
  return [...marks];
}

/**
 * Where `text` begins to tell its reader what to do about `subject` (the stems of what the question is about,
 * intent.ts `Intent.subject`): the place of the first of at least `ENOUGH` instructions within a few sentences of one
 * of its words. Null when it does not.
 */
export function whereItSays(text: string, subject: ReadonlySet<string>): number | null {
  if (subject.size === 0 || !text) return null;
  const marks = instructionsIn(text);
  if (marks.length < ENOUGH) return null;
  // Only words that could be the subject's are stemmed: a passage is a few hundred words, and most are not.
  const starts = new Set([...subject].map((word) => word.slice(0, 3)));
  const places: number[] = [];
  for (const match of text.matchAll(WORD)) {
    const word = match[0].toLowerCase();
    if (starts.has(word.slice(0, 3)) && subject.has(stem(word))) places.push(match.index);
  }
  if (places.length === 0) return null;
  const near = new Set<number>();
  for (const mark of marks) {
    if (places.some((place) => mark - place <= AFTER && place - mark <= BEFORE)) near.add(mark);
  }
  return near.size >= ENOUGH ? Math.min(...near) : null;
}

/** True when `text` tells its reader what to do about `subject` (`whereItSays`). */
export function saysWhatToDo(text: string, subject: ReadonlySet<string>): boolean {
  return whereItSays(text, subject) !== null;
}

/** Words of a passage shown where it says what to do: about what the index's own snippet shows. */
const WORDS_SHOWN = 40;

/**
 * The part of a passage to show when it says what to do about `subject`: from the start of the sentence its first
 * instruction is in, `WORDS_SHOWN` words on, with "…" where it is cut. The index's own snippet is the stretch that
 * holds the question's words most, which in such a passage is as often the end of the advice as its beginning.
 * `marked` is the passage with the question's words between `open` and `close`, which are kept. Null when the passage
 * holds too few instructions to.
 */
export function instructionsShown(marked: string, subject: ReadonlySet<string>, open: string, close: string): string | null {
  // The same text without the marks, and for each of its characters where it is in `marked`.
  const at: number[] = [];
  let plain = "";
  for (let index = 0; index < marked.length; index += 1) {
    const char = marked[index]!;
    if (char === open || char === close) continue;
    at.push(index);
    plain += char;
  }
  // Under a heading that names the subject ("Burns"), the text may never say it: then from its first instruction.
  const all = instructionsIn(plain);
  const first = whereItSays(plain, subject) ?? (all.length >= ENOUGH ? Math.min(...all) : null);
  if (first === null) return null;
  // Back to where its sentence begins, if that is near.
  let start = first;
  while (start > 0 && first - start < 240 && !/[.!?\u2022\u25a0\u25aa\u25cf\u25e6\n]/u.test(plain[start - 1]!)) start -= 1;
  if (start > 0 && !/[.!?\u2022\u25a0\u25aa\u25cf\u25e6\n]/u.test(plain[start - 1]!)) start = first;
  while (start < first && /\s/.test(plain[start]!)) start += 1;
  let end = start;
  let words = 0;
  for (const match of plain.slice(start).matchAll(/\S+/g)) {
    end = start + match.index + match[0].length;
    words += 1;
    if (words >= WORDS_SHOWN) break;
  }
  // Marks around the first and last words shown are kept with them.
  const from = marked[at[start]! - 1] === open ? at[start]! - 1 : at[start]!;
  const to = end < plain.length ? at[end]! : marked.length;
  const shown = marked.slice(from, to).trimEnd();
  const whole = shown.split(open).length === shown.split(close).length ? shown : `${shown}${close}`;
  return `${start > 0 ? "…" : ""}${whole}${end < plain.length ? "…" : ""}`;
}

/**
 * What the full-text index is asked for beside the question's words, to find an item's passages that may say what to
 * do when its best passages by words do not (keyword.ts): any of the commonest words of `DIRECTIVE` and `VERBS`. The
 * index only chooses what is read; `saysWhatToDo` decides.
 */
export const INSTRUCTION_MATCH = `{text}: (${['"do not"', "immediately", "should", "must", "never", ...VERBS.split(" ")]
  .map((word) => (word.startsWith('"') ? word : `"${word}"`))
  .join(" OR ")})`;
