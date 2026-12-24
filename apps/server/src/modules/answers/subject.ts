/**
 * What a question is about: the words search should look for, without the small words that only
 * make it a question. Chat asks the same of each message.
 */
/**
 * Words that say a sentence is a question without saying what it is about. Search
 * treats every word as something a passage must contain, so "how long should I boil
 * water" finds nothing with all seven words and falls back to passages with any of
 * them, including ones that merely contain "I" or "how". Searching for "long boil
 * water" finds the passages that are about the subject. English only: a question in
 * another language is searched for as typed.
 */
const SMALL_WORDS = new Set(
  "a an and are as at be been but by can could did do does for from had has have how i if in into is it its me my of on or our shall should so than that the their them then there these they this those to us was we were what when where which who whom whose why will with would you your about tell explain please".split(
    " ",
  ),
);

/** The words of a question that say what it is about. The same text back when nothing can be dropped. */
export function subjectOf(question: string): string {
  // Quoted phrases and excluded words are search syntax the person meant; leave such a question alone.
  if (/["\u201c\u201d]/.test(question) || /(^|\s)-\S/.test(question)) return question;
  // "How long", "how many": the second word asks for an amount, it does not name the subject.
  const words = question
    .replace(/\bhow\s+(long|much|many|often|far|big|old)\b/gi, " ")
    .split(/\s+/)
    .filter(Boolean);
  const kept = words
    .filter((word) => !SMALL_WORDS.has(word.toLowerCase().replace(/[^\p{L}\p{N}'\u2019-]/gu, "")))
    // "The generator's oil" is about the generator: the index holds no word "generator's".
    .map((word) => word.replace(/(\p{L})['\u2019]s(?=$|[^\p{L}])/giu, "$1"));
  const subject = kept.join(" ").replace(/[?!.,;:]+$/g, "");
  return subject && subject !== question ? subject : question;
}

/**
 * True for a message made only of words that name no subject: "Why?", "And then?",
 * "Can you explain that?". Searching the library for such a message finds nothing of
 * its own, because there is nothing in it to search for.
 */
export function namesNoSubject(question: string): boolean {
  const words = question.split(/\s+/).map((word) => word.toLowerCase().replace(/[^\p{L}\p{N}'\u2019-]/gu, ""));
  return words.filter(Boolean).every((word) => SMALL_WORDS.has(word) || FOLLOW_UP_WORDS.has(word));
}

/** Words of a follow-up that point back at what was said, in addition to the small words above. */
const FOLLOW_UP_WORDS = new Set(
  "again also else more now ok okay really say said sure then too yes no not go on continue it's that's mean".split(" "),
);
