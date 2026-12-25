/**
 * The route card's first page on either paper: an overview map across the measure, its scale and north clear of each
 * other and inside the picture, and the notice under it on the same page, so no page is left with the notice alone.
 */
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import type { DrawMap } from "@/features/nuclear/print-maps";
import { renderPdf } from "@/lib/print-kit";
import { measureOf } from "@/lib/print-kit/tokens";
import { routeCardDocument } from "./route-card";
import { routeOverviewMap } from "./route-map";
import { HILLY_WALK, WALK } from "./test-streets";

/** An 8 × 4 pixel JPEG, as lib/pdf/pdf.test.ts has it: the map as drawn, stretched over the frame. */
const JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAACKADAAQAAAABAAAABAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgABAAIAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMABAQEBAQEBgQEBgkGBgYJDAkJCQkMDwwMDAwMDxIPDw8PDw8SEhISEhISEhUVFRUVFRkZGRkZHBwcHBwcHBwcHP/bAEMBBAUFBwcHDAcHDB0UEBQdHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHf/dAAQAAf/aAAwDAQACEQMRAD8A+rKKKK6jyz//2Q==",
  ),
  (character) => character.charCodeAt(0),
);
const draw: DrawMap = async (_style, _frame, pixels) => ({
  pieces: [{ x: 0, y: 0, width: pixels.width, height: pixels.height, pixels, jpeg: JPEG }],
  reduced: false,
});
const input = { sources: undefined, regions: [], cacheKey: "k", origin: "http://outpost.test" };

/** The words of each page. */
async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: bytes.slice() }).promise;
  const pages: string[] = [];
  for (let page = 1; page <= pdf.numPages; page += 1)
    pages.push((await (await pdf.getPage(page)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" "));
  return pages;
}

/** The frame of the picture in the overview's drawing: its first rectangle at the origin. */
const frameWidth = (svg: string) => Number(/<rect x="0" y="0" width="([\d.]+)"/.exec(svg)?.[1]);

describe("the route card's overview map", () => {
  it("for a walk running north and south, is as wide as the text, not a third of it", async () => {
    for (const paper of ["a4", "letter"] as const) {
      const map = await routeOverviewMap(WALK, input, paper, { draw });
      expect(frameWidth(map.svg)).toBeGreaterThan(measureOf(paper) * 0.9);
      // Nothing is drawn left of the picture, where the drawing is cut: the "0" of the scale bars is whole.
      for (const match of map.svg.matchAll(/<text[^>]* x="(-?[\d.]+)"[^>]*text-anchor="middle"[^>]*>0<\/text>/g))
        expect(Number(match[1])).toBeGreaterThan(2);
    }
  });

  it("leaves the notice on the first page with the map, on US Letter as on A4", async () => {
    for (const paper of ["a4", "letter"] as const) {
      const map = await routeOverviewMap(HILLY_WALK, input, paper, { draw });
      const printed = await renderPdf(
        routeCardDocument({ route: HILLY_WALK, name: "Leatherhead to Box Hill", paper, map, made: new Date(HILLY_WALK.plannedAt) }),
      );
      const pages = await pageTexts(printed.bytes);
      expect(pages[0]).toContain("Planned in advance, not live");
      expect(pages).toHaveLength(2);
      expect(pages[1]).toContain("Turns");
    }
  }, 60_000);
});
