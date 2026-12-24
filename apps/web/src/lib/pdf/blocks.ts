/**
 * The old page model: a paper as blocks of text, tables and drawings in reading order,
 * written out as Markdown (which must read well as plain text, tables and all) or as the
 * pages of a PDF lettered with Outpost's own writer (pdf.ts). The print kit takes the same
 * blocks (print-kit/blocks.ts), so a paper written this way can be printed with it too.
 */
import { monoWidth } from "./courier";
import { encodeWinAnsi, wrapText } from "./helvetica";
import { PAPERS } from "./paper";
import { INK, MUTED, type Sheet, type SheetItem } from "./sheet";

export type Block =
  | { kind: "title"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "para"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; head: string[]; rows: string[][]; right?: number[] }
  /**
   * Something that is not words: a picture with what is drawn over it, a legend's
   * swatches. `draw` is given the top-left corner of a box as wide as the page's text and
   * `height` tall, and answers with what goes in it. `words` says the same thing for
   * Markdown, which has no pictures.
   */
  | { kind: "drawing"; height: number; draw: (x: number, y: number, width: number) => SheetItem[]; words?: string };

// ── Markdown ────────────────────────────────────────────────────────────────

const width = (text: string) => [...text].length;
const pad = (text: string, to: number, right: boolean) =>
  right ? " ".repeat(to - width(text)) + text : text + " ".repeat(to - width(text));

/** The widths that make a table's columns line up, and whether each is set to the right. */
function columns(block: Extract<Block, { kind: "table" }>) {
  return block.head.map((head, index) => ({
    width: Math.max(3, width(head), ...block.rows.map((row) => width(row[index] ?? ""))),
    right: block.right?.includes(index) ?? false,
  }));
}

/**
 * Markdown that is also plain text: tables are padded so that their columns stand in
 * line in any fixed-width view, and a pipe inside a cell is written so that it does not
 * end the cell.
 */
export function toMarkdown(blocks: Block[]): string {
  const out: string[] = [];
  const cell = (text: string) => text.replace(/\|/g, "\\|");
  for (const block of blocks) {
    if (block.kind === "title") out.push(`# ${block.text}`, "");
    else if (block.kind === "heading") out.push(`## ${block.text}`, "");
    else if (block.kind === "para") out.push(block.text, "");
    else if (block.kind === "list") out.push(...block.items.map((item) => `- ${item}`), "");
    else if (block.kind === "drawing") {
      if (block.words) out.push(block.words, "");
    } else {
      const escaped = { ...block, head: block.head.map(cell), rows: block.rows.map((row) => row.map(cell)) };
      const cols = columns(escaped);
      const line = (cells: string[]) => `| ${cols.map((col, index) => pad(cells[index] ?? "", col.width, col.right)).join(" | ")} |`;
      out.push(line(escaped.head));
      out.push(`| ${cols.map((col) => (col.right ? `${"-".repeat(col.width - 1)}:` : "-".repeat(col.width))).join(" | ")} |`);
      out.push(...escaped.rows.map(line), "");
    }
  }
  return `${out.join("\n").trimEnd()}\n`;
}

// ── PDF ─────────────────────────────────────────────────────────────────────

const MARGIN = 42;
const BODY = 9.5;
const LEADING = 13;
const TABLE = 7.6;
const TABLE_LEADING = 10.4;

/**
 * The plan as pages, A4 unless another paper is asked for: headings and prose in
 * Helvetica, tables in Courier so that their columns stand in line. A table is never
 * split across pages unless it is taller than a page; a heading is never left at the
 * foot of one.
 */
export function toSheets(blocks: Block[], footer: string, paper: "a4" | "letter" = "a4"): Sheet[] {
  const { width: pageWidth, height: pageHeight } = PAPERS[paper];
  const inner = pageWidth - 2 * MARGIN;
  const bottom = pageHeight - MARGIN - 16;
  const pages: SheetItem[][] = [[]];
  let y = MARGIN;
  const page = () => pages[pages.length - 1]!;
  const fresh = () => {
    pages.push([]);
    y = MARGIN;
  };
  const room = (height: number) => {
    if (y + height > bottom && y > MARGIN) fresh();
  };
  const text = (line: string, size: number, options: { bold?: boolean; mono?: boolean; x?: number; muted?: boolean } = {}) =>
    page().push({
      kind: "text",
      x: options.x ?? MARGIN,
      y,
      text: line,
      size,
      bold: options.bold,
      mono: options.mono,
      color: options.muted ? MUTED : INK,
    });

  for (const [index, block] of blocks.entries()) {
    if (block.kind === "title") {
      for (const line of wrapText(block.text, 17, inner, true)) {
        y += 18;
        text(line, 17, { bold: true });
      }
      y += 8;
    } else if (block.kind === "heading") {
      // Kept with at least the start of what it heads.
      const next = blocks[index + 1];
      room(40 + (next?.kind === "table" ? TABLE_LEADING * Math.min(next.rows.length + 2, 12) : LEADING * 2));
      y += 20;
      text(block.text, 11.5, { bold: true });
      y += 5;
    } else if (block.kind === "para") {
      const lines = wrapText(block.text, BODY, inner);
      room(Math.min(lines.length, 3) * LEADING);
      for (const line of lines) {
        room(LEADING);
        y += LEADING;
        text(line, BODY);
      }
      y += 5;
    } else if (block.kind === "list") {
      for (const item of block.items) {
        const lines = wrapText(item, BODY, inner - 12);
        room(Math.min(lines.length, 2) * LEADING);
        for (const [at, line] of lines.entries()) {
          room(LEADING);
          y += LEADING;
          if (at === 0) text("-", BODY);
          text(line, BODY, { x: MARGIN + 12 });
        }
        y += 2;
      }
      y += 3;
    } else if (block.kind === "drawing") {
      room(block.height);
      page().push(...block.draw(MARGIN, y, inner));
      y += block.height + 6;
    } else {
      const cols = columns(block);
      const gap = "  ";
      const line = (cells: string[]) => cols.map((col, at) => pad(cells[at] ?? "", col.width, col.right)).join(gap);
      // A table too wide for the page is set smaller, down to a size that can still be read.
      const natural = monoWidth(line(block.head), TABLE);
      const size = natural > inner ? Math.max(5.6, (TABLE * inner) / natural) : TABLE;
      const leading = (TABLE_LEADING * size) / TABLE;
      room(leading * Math.min(block.rows.length + 2, 40));
      const head = () => {
        y += leading;
        text(line(block.head), size, { mono: true, bold: true });
        y += 3;
        page().push({
          kind: "line",
          x1: MARGIN,
          y1: y,
          x2: MARGIN + Math.min(inner, monoWidth(line(block.head), size)),
          y2: y,
          color: MUTED,
          width: 0.5,
        });
        y += 1;
      };
      head();
      for (const row of block.rows) {
        if (y + leading > bottom) {
          fresh();
          head();
        }
        y += leading;
        text(line(row), size, { mono: true });
      }
      y += 7;
    }
  }
  return pages.map((items, index) => ({
    width: pageWidth,
    height: pageHeight,
    items: [
      ...items,
      {
        kind: "line",
        x1: MARGIN,
        y1: pageHeight - MARGIN - 4,
        x2: pageWidth - MARGIN,
        y2: pageHeight - MARGIN - 4,
        color: MUTED,
        width: 0.4,
      },
      { kind: "text", x: MARGIN, y: pageHeight - MARGIN + 8, text: footer, size: 7.5, color: MUTED },
      {
        kind: "text",
        x: pageWidth - MARGIN,
        y: pageHeight - MARGIN + 8,
        text: `Page ${index + 1} of ${pages.length}`,
        size: 7.5,
        color: MUTED,
        anchor: "end",
      },
    ],
  }));
}

/** The words of the blocks that the PDF's typeface cannot write, each once. They are printed as "?". */
export function unwritable(blocks: Block[]): string[] {
  const found = new Set<string>();
  const check = (line: string) => {
    for (const character of line) if (!encodeWinAnsi(character)) found.add(character);
  };
  for (const block of blocks) {
    if (block.kind === "list") block.items.forEach(check);
    else if (block.kind === "drawing") continue;
    else if (block.kind === "table") [block.head, ...block.rows].flat().forEach(check);
    else check(block.text);
  }
  return [...found];
}

/** Hands a file to the browser to save. */
export function saveFile(name: string, type: string, content: Uint8Array | string): void {
  const url = URL.createObjectURL(new Blob([content as BlobPart], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // The browser has taken the bytes by the time the click returns; the address is given back a little later to be safe.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
