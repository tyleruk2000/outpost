/**
 * A printed document from its parts: a cover with nothing round it, sections that each
 * start on a new page with a running header on every page after their first, and plain
 * pages with only the footer. Pure: parts in, pdfmake's document definition out.
 */
import type { Content, ContentSection, DynamicContent, TDocumentDefinitions } from "pdfmake/interfaces";
import { footer, runningHeader } from "./components";
import { PRINT_COLOURS, PRINT_FONT, PRINT_MARGINS, PRINT_PAPERS, PRINT_TYPE, type PrintPaper } from "./tokens";

export interface PrintPart {
  /** cover: no header or footer. section: the running header and the footer. plain: the footer only. */
  kind: "cover" | "section" | "plain";
  content: Content[];
  /** The running header's words: "3 · Water". */
  running?: string;
  /** Drawn behind every page of the part, from the page's top-left corner, ignoring the margins: a cover's band. */
  background?: Content;
  /** Landscape pages, for things laid out across (A6 cards two to a sheet). */
  orientation?: "portrait" | "landscape";
  /** Margins of its own: left, top, right, bottom. */
  margins?: [number, number, number, number];
}

export interface PrintBook {
  paper: PrintPaper;
  /** The file's title, as a PDF reader shows it. */
  title: string;
  subject?: string;
  /** When it was made: the file's creation date, so that the same book made twice is dated the same. */
  made: Date;
  /** The footer: the book's name on the left, and the words on the right (a date). */
  footerName: string;
  footerRight: string;
  parts: PrintPart[];
}

/**
 * Which page is a section's first, for its running header. pdfmake lays a document out
 * and then calls each section's header for its pages in order, once a pass, and may make
 * more than one pass; the first page a section's header is asked about in a pass is its
 * first page. A page lower than the last one asked about starts a new pass.
 */
function firstPages() {
  const first = new Map<number, number>();
  let last = 0;
  return (part: number) => (page: number) => {
    if (page < last) first.clear();
    last = page;
    if (!first.has(part)) first.set(part, page);
    return first.get(part) === page;
  };
}

/** Room what a heading heads needs on the heading's page to start there: a table's head and a row or two, points. */
const HEADING_ROOM = 48;

/**
 * A heading (`heading`, `label`, anything with a headlineLevel) goes over to the next page
 * rather than be left at the foot of one: when nothing but headings follows it on its page, or what it
 * heads starts on its page with less than `HEADING_ROOM` left and runs over.
 * pdfmake gives each node's following nodes on its page, a node that runs over among them.
 */
const keepHeadingsWithWhatFollows: NonNullable<TDocumentDefinitions["pageBreakBefore"]> = (node, nodes) => {
  if (node.headlineLevel === undefined) return false;
  if (nodes.getNodesOnNextPage().length === 0 || nodes.getPreviousNodesOnPage().length === 0) return false;
  // Headings straight after it ("General advice" over "Power cut") go over with it.
  const after = nodes.getFollowingNodesOnPage().filter((each) => each.headlineLevel === undefined);
  if (after.length === 0) return true;
  // Measured from where what it heads starts, so that every heading over it decides alike.
  const { verticalRatio, pageInnerHeight, pageNumber } = after[0]!.startPosition;
  return (
    after[0]!.pageNumbers.length > 1 && pageNumber === node.startPosition.pageNumber && (1 - verticalRatio) * pageInnerHeight < HEADING_ROOM
  );
};

/**
 * The content as `keepHeadingsWithWhatFollows` reads it. pdfmake lists a stack's lines straight
 * after the stack, so a heading made of a stack of lines gives its lines its headlineLevel and
 * they count as heading, not as what it heads. A heading inside a column or a table cell loses its
 * headlineLevel: a page break there would move that column alone and leave the others behind.
 */
function forBreaking(content: unknown, inside = false, level?: number): unknown {
  if (Array.isArray(content)) return content.map((each) => forBreaking(each, inside, level));
  if (!content || typeof content !== "object") return content;
  const node = { ...(content as Record<string, unknown>) };
  if (inside) delete node.headlineLevel;
  else if (level !== undefined) node.headlineLevel = level;
  const own = node.headlineLevel as number | undefined;
  if (node.stack !== undefined) node.stack = forBreaking(node.stack, inside, own);
  if (node.columns !== undefined) node.columns = forBreaking(node.columns, true);
  if (node.table && typeof node.table === "object") {
    const table = node.table as Record<string, unknown>;
    node.table = { ...table, body: forBreaking(table.body, true) };
  }
  return node;
}

export function printDocument(book: PrintBook): TDocumentDefinitions {
  const paper = PRINT_PAPERS[book.paper];

  const isFirst = firstPages();
  const foot = footer(book.footerName, book.footerRight, PRINT_MARGINS);
  const sections: ContentSection[] = book.parts.map((part, index) => {
    const across = part.orientation === "landscape";
    const margins = part.margins ?? PRINT_MARGINS;
    const width = across ? paper.height : paper.width;
    return {
      section: forBreaking(part.content) as Content,
      header:
        part.kind === "section" && part.running
          ? runningHeader(part.running, margins, width - margins[0] - margins[2], isFirst(index))
          : null,
      footer: part.kind === "cover" ? null : part.margins ? footer(book.footerName, book.footerRight, margins) : foot,
      ...(across ? { pageSize: { width: paper.height, height: paper.width } } : {}),
      ...(part.margins ? { pageMargins: part.margins } : {}),
      ...(part.background ? { background: part.background } : {}),
    } as ContentSection;
  });
  return {
    pageSize: { width: paper.width, height: paper.height },
    pageMargins: PRINT_MARGINS,
    content: sections,
    defaultStyle: { font: PRINT_FONT, fontSize: PRINT_TYPE.body, lineHeight: PRINT_TYPE.leading, color: PRINT_COLOURS.ink },
    info: { title: book.title, subject: book.subject, author: "Outpost", creator: "Outpost", producer: "Outpost", creationDate: book.made },
    language: "en-GB",
    pageBreakBefore: keepHeadingsWithWhatFollows,
  } as TDocumentDefinitions;
}

/** Every dynamic header and footer in a document, wrapped to note the page count pdfmake gives them. */
export function countingPages(doc: TDocumentDefinitions): { doc: TDocumentDefinitions; pages: () => number } {
  let pages = 0;
  const wrap = (getter: unknown) =>
    typeof getter === "function"
      ? (((page: number, count: number, size: never) => {
          pages = Math.max(pages, count);
          return (getter as DynamicContent)(page, count, size);
        }) as DynamicContent)
      : getter;
  const content = Array.isArray(doc.content)
    ? (doc.content as Content[]).map((part) =>
        part && typeof part === "object" && "section" in part
          ? { ...part, header: wrap((part as ContentSection).header), footer: wrap((part as ContentSection).footer) }
          : part,
      )
    : doc.content;
  return {
    doc: { ...doc, content: content as Content, header: wrap(doc.header) as never, footer: wrap(doc.footer) as never },
    pages: () => pages,
  };
}
