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
    let piece = measure(last, found.position);
    if (!empty && lineWidth + piece.width - piece.trailing > width - slack) {
      starts.push(last);
      lineWidth = 0;
    }
    // A word wider than the whole measure (a long address) is broken where the measure ends, a character at a time,
    // as pdfmake would otherwise do after the lines were ordered.
    while (piece.width - piece.trailing > width - slack && found.position - last > 1) {
      let cut = last + 1;
      for (let next = cut + 1; next < found.position; next += 1) {
        if (/[\udc00-\udfff]/.test(text[next]!)) continue;
        if (measure(last, next).width > width - slack) break;
        cut = next;
      }
      if (cut >= found.position) break;
      starts.push(cut);
      lineWidth = 0;
      last = cut;
      piece = measure(last, found.position);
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
