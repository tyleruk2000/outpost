/**
 * Breaking a paragraph into lines as pdfmake 0.3.15 would (its TextBreaker and Line): at the
 * places the Unicode line-breaking algorithm allows, with the linebreak package pdfmake uses,
 * and each line as full as fits, a line's spaces at its end not counted. order.ts uses this
 * for right-to-left paragraphs across the page, which it then orders line by line.
 */
import { LineBreaker } from "linebreak";

export interface Segment {
  /** Width of the piece of text, its spaces at the end included. */
  width: number;
  /** Width of its spaces at the end. */
  trailing: number;
}

/**
 * Where each line of `text` starts. `measure(start, end)` gives a piece's widths, in the
 * fonts and sizes pdfmake will set it in. A line is broken a little early (`slack`, in
 * points) rather than late: should pdfmake measure a line a hair wider than this did, it
 * would wrap the line again, and its last word would stand on a line of its own.
 */
export function lineStarts(text: string, width: number, measure: (start: number, end: number) => Segment, slack = 0.5): number[] {
  const starts = [0];
  const breaker = new LineBreaker(text);
  let last = 0;
  let lineWidth = 0;
  let empty = true;
  for (let found = breaker.nextBreak(); found; found = breaker.nextBreak()) {
    const piece = measure(last, found.position);
    if (!empty && lineWidth + piece.width - piece.trailing > width - slack) {
      starts.push(last);
      lineWidth = 0;
    }
    lineWidth += piece.width;
    empty = false;
    last = found.position;
    if (found.required && last < text.length) {
      starts.push(last);
      lineWidth = 0;
      empty = true;
    }
  }
  return starts;
}
