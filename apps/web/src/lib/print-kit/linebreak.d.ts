/** linebreak 2 (MIT): the Unicode line-breaking algorithm (UAX #14), as pdfmake uses it to break its lines (lines.ts). */
declare module "linebreak" {
  export class LineBreaker {
    constructor(text: string);
    nextBreak(): { position: number; required: boolean } | null;
  }
}
