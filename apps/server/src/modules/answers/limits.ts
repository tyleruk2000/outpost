/** How much of the library one answer is written from, and how long an answer may be. */
/**
 * Most passages handed to the model for one question. Eight were handed over at first;
 * with five, chosen passage by passage, both small models that were tried answered more
 * questions rightly and the smaller one made up fewer answers (docs/ai.md, "Measured
 * with a real model").
 */
export const ANSWER_PASSAGES = 5;
/** The longest answer asked for, in tokens (about 750 words). A model that reaches it is reported as cut short. */
export const ANSWER_MAX_TOKENS = 1024;
/**
 * The longest answer accepted, in characters, whatever the server does with the limit
 * above: several times what 1,024 tokens come to. Past it the model is stopped and the
 * answer is reported as cut short.
 */
export const ANSWER_MAX_CHARS = 24_000;
