/**
 * The pyramid of map tiles of an area, made a piece at a time.
 *
 * An area is too large to hold as one picture at its deepest zoom, so it is drawn in
 * pieces: each piece is one tile at the "chunk zoom", drawn at the deepest zoom as a square
 * of `side` pixels. From that square come the piece's tiles at the deepest zoom and, halved
 * again and again, at each zoom down to the chunk's own tile, which is kept. The zooms
 * above that are made at the end, each tile from the four beneath it.
 *
 * What differs between kinds of imagery is how a piece is drawn (the source's projection,
 * its bands, its stretch); that stays with each (aerial.ts, sentinel.ts). Cutting, writing
 * and counting tiles is here, once.
 */
import type { Bbox } from "@outpost/shared";
import type { ImageArchiveWriter } from "./pmtiles-writer.ts";
import { TILE_SIZE, tileRect, worldPixelToLonLat } from "./projection.ts";
import { cut, encodeTile, halve, isEmpty, type Picture, parentOf } from "./render.ts";

/** How many zooms of the deepest are made at once from one piece of the source. */
const CHUNK_DEPTH = 3;

export interface BuildProgress {
  tilesWritten: number;
  tilesTotal: number;
  message: string;
}

export interface TilePyramid {
  /** The zoom at which one tile is one piece of the work. */
  chunkZoom: number;
  /** Pixels along a piece's picture at the deepest zoom. */
  side: number;
  /** Says where the work has got to, with the count of tile positions made so far. */
  report(message: string): void;
  /** The part of the area inside the piece at tile `cx`, `cy` of the chunk zoom, or null when none of it is. */
  partOf(cx: number, cy: number): Bbox | null;
  /**
   * Writes a piece's tiles from its picture: the deepest zoom, then each coarser one down
   * to the chunk's own tile. Only tiles the part touches are made. `message` is reported
   * after each zoom.
   */
  writePiece(picture: Picture, cx: number, cy: number, part: Bbox, message: string): Promise<void>;
  /** Writes the zooms above the chunk zoom, from the pieces' own tiles. Returns the number of tile positions made in all. */
  finish(): Promise<number>;
}

export function tilePyramid(
  area: { bbox: Bbox; minZoom: number; maxZoom: number; outputTiles: number },
  writer: Pick<ImageArchiveWriter, "addTile">,
  onProgress?: (progress: BuildProgress) => void,
): TilePyramid {
  const { bbox, minZoom, maxZoom } = area;
  const chunkZoom = Math.max(minZoom, maxZoom - CHUNK_DEPTH);
  const side = TILE_SIZE * 2 ** (maxZoom - chunkZoom);
  const kept = new Map<string, Picture>();
  let done = 0;
  const report = (message: string) => onProgress?.({ tilesWritten: done, tilesTotal: area.outputTiles, message });

  return {
    chunkZoom,
    side,
    report,
    partOf(cx, cy) {
      const [cw, cn] = worldPixelToLonLat(cx * TILE_SIZE, cy * TILE_SIZE, chunkZoom);
      const [ce, cs] = worldPixelToLonLat((cx + 1) * TILE_SIZE, (cy + 1) * TILE_SIZE, chunkZoom);
      const part: Bbox = [Math.max(bbox[0], cw), Math.max(bbox[1], cs), Math.min(bbox[2], ce), Math.min(bbox[3], cn)];
      return part[0] >= part[2] || part[1] >= part[3] ? null : part;
    },
    async writePiece(picture, cx, cy, part, message) {
      let level = picture;
      for (let z = maxZoom; z >= chunkZoom; z -= 1) {
        const across = level.width / TILE_SIZE;
        const rect = tileRect(part, z);
        const firstX = cx * across;
        const firstY = cy * across;
        for (let row = 0; row < across; row += 1) {
          for (let column = 0; column < across; column += 1) {
            const tx = firstX + column;
            const ty = firstY + row;
            if (tx < rect.x0 || tx > rect.x1 || ty < rect.y0 || ty > rect.y1) continue;
            const tile = cut(level, column, row);
            if (z === chunkZoom) kept.set(`${tx}/${ty}`, tile);
            if (!isEmpty(tile)) await writer.addTile(z, tx, ty, await encodeTile(tile));
            done += 1;
          }
        }
        report(message);
        if (z > chunkZoom) level = halve(level);
      }
    },
    async finish() {
      let below = kept;
      for (let z = chunkZoom - 1; z >= minZoom; z -= 1) {
        const rect = tileRect(bbox, z);
        const above = new Map<string, Picture>();
        for (let ty = rect.y0; ty <= rect.y1; ty += 1) {
          for (let tx = rect.x0; tx <= rect.x1; tx += 1) {
            const children = [0, 1, 2, 3].map((k) => below.get(`${tx * 2 + (k % 2)}/${ty * 2 + Math.floor(k / 2)}`));
            const tile = parentOf(children);
            above.set(`${tx}/${ty}`, tile);
            if (!isEmpty(tile)) await writer.addTile(z, tx, ty, await encodeTile(tile));
            done += 1;
          }
        }
        below = above;
      }
      report("Finishing");
      return done;
    },
  };
}
