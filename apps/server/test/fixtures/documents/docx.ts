/**
 * Small Word documents for the DOCX tests, built in memory from XML written for these
 * tests: the parts Word itself writes for headings, lists and a table, and nothing else.
 */
import { buildZip } from "./builders.ts";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

export const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

export const PACKAGE_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`;

const DOCUMENT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/picture.png"/>
</Relationships>`;

const styles = (extra = "") => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}>${extra}
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
  <w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/></w:style>
</w:styles>`;

const NUMBERING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering ${W}>
  <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
  <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

const core = (title: string, author: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>en-GB</dc:language>
</cp:coreProperties>`;

/** One paragraph, optionally in a style or a list (`numId` 1 is bullets, 2 is numbers). */
export const para = (text: string, options: { style?: string; numId?: number } = {}) => {
  const props = [
    options.style ? `<w:pStyle w:val="${options.style}"/>` : "",
    options.numId ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${options.numId}"/></w:numPr>` : "",
  ].join("");
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
};

export const table = (rows: string[][]) =>
  `<w:tbl>${rows.map((row) => `<w:tr>${row.map((cell) => `<w:tc>${para(cell)}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`;

/** A picture, as Word places one: the run names an image part through the document's relationships. */
export const picture = `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:docPr id="1" name="Picture 1" descr="A water butt"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId3"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

export const documentXml = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`;

/** The water notes: a heading per topic, a bulleted and a numbered list, a table and a picture. */
export const WATER_BODY = [
  para("Water at the cabin", { style: "Heading1" }),
  para("Rain is collected from the roof."),
  para("Storing", { style: "Heading2" }),
  para("Keep the butt covered", { style: "ListParagraph", numId: 1 }),
  para("Rinse it each spring", { style: "ListParagraph", numId: 1 }),
  picture,
  para("Treating", { style: "Heading2" }),
  para("Filter through cloth", { style: "ListParagraph", numId: 2 }),
  para("Boil for one minute", { style: "ListParagraph", numId: 2 }),
  table([
    ["Method", "Time"],
    ["Rolling boil", "1 minute"],
    ["Chlorine tablet", "30 minutes"],
  ]),
].join("");

export interface DocxOptions {
  body?: string;
  title?: string;
  author?: string;
  /** Extra entries, added after the document's own. */
  extra?: Array<{ name: string; content: string | Buffer }>;
  /** More style definitions. */
  styles?: string;
  /** Replaces word/document.xml with this content as it is (not wrapped). */
  documentXml?: string | Buffer;
}

export function buildDocx(options: DocxOptions = {}): Promise<Buffer> {
  return buildZip([
    { name: "[Content_Types].xml", content: CONTENT_TYPES },
    { name: "_rels/.rels", content: PACKAGE_RELS },
    { name: "docProps/core.xml", content: core(options.title ?? "Water notes", options.author ?? "Ada Moss") },
    { name: "word/_rels/document.xml.rels", content: DOCUMENT_RELS },
    { name: "word/styles.xml", content: styles(options.styles) },
    { name: "word/numbering.xml", content: NUMBERING },
    { name: "word/media/picture.png", content: Buffer.alloc(64, 1) },
    { name: "word/document.xml", content: options.documentXml ?? documentXml(options.body ?? WATER_BODY) },
    ...(options.extra ?? []),
  ]);
}
