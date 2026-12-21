const MAX_TAG_LENGTH = 200;

/**
 * Text from a publisher's data (an OpenStreetMap tag, a column of a file) made fit to show a person: no control
 * characters, no characters that change the direction of the text around them, runs of white space made one space,
 * cut to length.
 */
export function cleanText(value: unknown, max = MAX_TAG_LENGTH): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
  return cleaned || null;
}
