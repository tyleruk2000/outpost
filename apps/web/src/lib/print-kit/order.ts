/**
 * Right-to-left words (Arabic, Hebrew) put in the order they are drawn.
 *
 * pdfmake lays a line out left to right, a word at a time. pdfkit's font engine (fontkit)
 * shapes each word, joining Arabic letters, and turns an Arabic or Hebrew word round, but
 * it never moves one word past another. So a line holding right-to-left words is put in
 * visual order here, with the Unicode Bidirectional Algorithm (bidi-js), and cut into
 * pieces: each Arabic or Hebrew word on its own, in the order its letters are written, for
 * fontkit to join and turn; everything else (spaces, figures, brackets mirrored, Latin) in
 * the order it is drawn.
 *
 * A passage that fits on one line, or is set in a narrow space (a table cell, a column), is
 * ordered as one line. A long one across the page's measure is broken into lines here first
 * (`visualLines`, with lines.ts measuring as pdfmake will), and each line is ordered on its
 * own with the levels of the whole paragraph, so a wrapped Arabic or Hebrew paragraph reads
 * its lines top to bottom in the right order (owner's decision, 6 December 2026).
 *
 * Why the kit breaks those lines itself: the algorithm's levels and mirroring belong to the
 * paragraph, but its reordering (rules L1 and L2) belongs to each line, so it must run after
 * the lines are broken and before they are drawn. pdfmake 0.3.15's browser build gives no hook
 * there: its Line, LayoutBuilder and ElementWriter are inside the bundle, and nothing it calls
 * back (pageBreakBefore, header, footer, background) is handed the lines. The other ways were
 * a patch to pdfmake's build, building pdfmake from its sources, or waiting for pdfmake to
 * support right to left; the owner chose this one, with no patched pdfmake. Where the width is
 * known (a paragraph across the measure) the kit breaks the lines with the same fonts and the
 * same line-breaking rules (UAX #14, the linebreak package pdfmake uses) and gives pdfmake one
 * line at a time. Inside a table cell or a column the width is only worked out inside
 * pdfmake, so a passage there is ordered as one line, as before: the kit is for names and
 * short phrases there.
 */
import type { Bidi } from "bidi-js";

/** Letters fontkit lays out right to left: Arabic and Hebrew, its figures and marks included. */
const RTL_SCRIPT = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
/** Marks, joiners and the kashida, which belong to the letters beside them. */
const joins = (unit: string) => /\p{Mn}/u.test(unit) || unit === "\u200c" || unit === "\u200d" || unit === "\u0640";

/** Whether some text has a letter written right to left. */
export const hasRightToLeft = (text: string): boolean => RTL_SCRIPT.test(text);

/**
 * Whether a passage reads right to left: its first letter with a direction of its own is Arabic or Hebrew (the
 * Unicode Bidirectional Algorithm's rule P2, with letters as the strong characters). Figures and punctuation have
 * none, so "123 שלום" reads right to left and "Tel Aviv שלום" left to right.
 */
export function startsRightToLeft(text: string): boolean {
  for (const character of text) {
    if (!/\p{L}/u.test(character)) continue;
    return RTL_SCRIPT.test(character);
  }
  return false;
}

export interface OrderedPiece {
  text: string;
  /** An Arabic or Hebrew word, in written order: fontkit turns it round. Otherwise the text is in drawn order. */
  rtl: boolean;
}

/** A unit of text as drawn: a character (or a surrogate pair), its embedding level, and the style of the run it came from. */
interface DrawnUnit {
  unit: string;
  level: number;
  style: number;
}

/** Pieces from units in drawn order: each Arabic or Hebrew word on its own in written order, the rest as drawn. */
function piecesOf(units: DrawnUnit[]): Array<OrderedPiece & { style: number }> {
  // A letter outside the basic plane is two code units, and a reversed span turns them round: put them back.
  for (let index = 0; index + 1 < units.length; index += 1) {
    const here = units[index]!.unit.charCodeAt(0);
    const next = units[index + 1]!.unit.charCodeAt(0);
    if (here >= 0xdc00 && here <= 0xdfff && next >= 0xd800 && next <= 0xdbff) {
      [units[index], units[index + 1]] = [units[index + 1]!, units[index]!];
      index += 1;
    }
  }
  const pieces: Array<OrderedPiece & { style: number }> = [];
  let word: string[] = [];
  let wordLevel = -1;
  let wordStyle = 0;
  let plain = "";
  let plainStyle = 0;
  const endWord = () => {
    if (word.length) pieces.push({ text: word.reverse().join(""), rtl: true, style: wordStyle });
    word = [];
    wordLevel = -1;
  };
  const endPlain = () => {
    if (plain) pieces.push({ text: plain, rtl: false, style: plainStyle });
    plain = "";
  };
  for (const { unit, level, style } of units) {
    const inWord = RTL_SCRIPT.test(unit) || (joins(unit) && level % 2 === 1);
    if (inWord) {
      if (word.length && (level !== wordLevel || style !== wordStyle)) endWord();
      endPlain();
      word.push(unit);
      wordLevel = level;
      wordStyle = style;
    } else {
      endWord();
      if (plain && style !== plainStyle) endPlain();
      plain += unit;
      plainStyle = style;
    }
  }
  endWord();
  endPlain();
  return pieces;
}

/** A line as pieces, left to right as drawn. */
export function visualPieces(bidi: Bidi, text: string): OrderedPiece[] {
  const levels = bidi.getEmbeddingLevels(text);
  const order = bidi.getReorderedIndices(text, levels);
  const mirrored = bidi.getMirroredCharactersMap(text, levels.levels);
  return piecesOf(order.map((index) => ({ unit: mirrored.get(index) ?? text[index]!, level: levels.levels[index]!, style: 0 }))).map(
    ({ text, rtl }) => ({ text, rtl }),
  );
}

/** Whether a paragraph's own direction is right to left (rule P2/P3 as bidi-js applies it). */
export function paragraphIsRightToLeft(bidi: Bidi, text: string): boolean {
  return (bidi.getEmbeddingLevels(text).paragraphs[0]?.level ?? 0) % 2 === 1;
}

/**
 * A paragraph already broken into lines (`starts`: where each line begins in `text`), each
 * line as pieces left to right as drawn. The levels and mirroring are the whole paragraph's;
 * the reordering is each line's own (rules L1 and L2), so its lines read in order. Spaces at
 * the end of a line, where it was broken, are left out. `styleAt` tells runs of different
 * style (bold) apart, so a piece never spans two.
 */
export function visualLines(
  bidi: Bidi,
  text: string,
  starts: readonly number[],
  styleAt: (index: number) => number = () => 0,
): Array<Array<OrderedPiece & { style: number }>> {
  const levels = bidi.getEmbeddingLevels(text);
  const mirrored = bidi.getMirroredCharactersMap(text, levels.levels);
  return starts.map((start, line) => {
    let end = (starts[line + 1] ?? text.length) - 1;
    while (end >= start && /\s/.test(text[end]!)) end -= 1;
    if (end < start) return [];
    const order = bidi.getReorderedIndices(text, levels, start, end).slice(start, end + 1);
    return piecesOf(
      order.map((index) => ({ unit: mirrored.get(index) ?? text[index]!, level: levels.levels[index]!, style: styleAt(index) })),
    );
  });
}
