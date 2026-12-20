/**
 * For tests only: a made-up map picture for a frame, as a PNG, so that a journey's map can be
 * looked at and measured without a browser. Pale ground, a lattice of "roads" along round
 * degrees, and a dark cross at each position asked for, each placed by this file's own
 * Web Mercator arithmetic and not the book's, so that a mark the book draws off its cross
 * shows. Nothing in it is copied from any real map.
 */
import zlib from "node:zlib";
import type { DrawMap } from "@/features/nuclear/print-maps";

const mx = (lon: number) => (lon + 180) / 360;
const my = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;

function crc32(bytes: Uint8Array): number {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function png(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const raw = new Uint8Array(height * (width * 3 + 1));
  for (let row = 0; row < height; row += 1) raw.set(rgb.subarray(row * width * 3, (row + 1) * width * 3), row * (width * 3 + 1) + 1);
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", new Uint8Array(zlib.deflateSync(raw))),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The made-up picture for a view, with a cross at each of `crosses`. */
export function fixtureMapPng(
  frame: { center: { lat: number; lon: number }; zoom: number },
  pixels: { width: number; height: number },
  crosses: ReadonlyArray<{ lat: number; lon: number }>,
): Uint8Array {
  const { width, height } = pixels;
  const world = 512 * 2 ** frame.zoom;
  const rgb = new Uint8Array(width * height * 3);
  const set = (x: number, y: number, colour: readonly [number, number, number]) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    rgb.set(colour, (Math.round(y) * width + Math.round(x)) * 3);
  };
  for (let index = 0; index < width * height; index += 1) rgb.set([240, 236, 226], index * 3);
  const xOf = (lon: number) => width / 2 + (mx(lon) - mx(frame.center.lon)) * world;
  const yOf = (lat: number) => height / 2 + (my(lat) - my(frame.center.lat)) * world;
  // Roads every round step of degrees, about eighty pixels apart.
  const degreesAcross = (width / world) * 360;
  const step = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5].find((each) => degreesAcross / each <= 10) ?? 10;
  const west = frame.center.lon - degreesAcross / 2;
  for (let lon = Math.floor(west / step) * step; lon < west + degreesAcross + step; lon += step)
    for (let y = 0; y < height; y += 1)
      for (const dx of [-1, 0, 1]) set(Math.round(xOf(lon)) + dx, y, dx === 0 ? [255, 255, 255] : [200, 196, 186]);
  for (let lat = Math.floor((frame.center.lat - 40) / step) * step; lat < frame.center.lat + 40; lat += step) {
    const y = Math.round(yOf(lat));
    if (y < -2 || y > height + 2) continue;
    for (let x = 0; x < width; x += 1) for (const dy of [-1, 0, 1]) set(x, y + dy, dy === 0 ? [255, 255, 255] : [200, 196, 186]);
  }
  // A lake a little off the middle.
  for (let y = Math.round(height * 0.62); y < height * 0.74; y += 1)
    for (let x = Math.round(width * 0.4); x < width * 0.52; x += 1) set(x, y, [170, 205, 228]);
  for (const cross of crosses) {
    const x = Math.round(xOf(cross.lon));
    const y = Math.round(yOf(cross.lat));
    for (let d = -14; d <= 14; d += 1)
      for (const w of [-1, 0, 1]) {
        set(x + d, y + w, [20, 110, 60]);
        set(x + w, y + d, [20, 110, 60]);
      }
  }
  return png(width, height, rgb);
}

/** A stand-in for the off-screen map that draws the made-up picture, and keeps each view it was asked for. */
export function fixtureDraw(crosses: ReadonlyArray<{ lat: number; lon: number }>) {
  const asked: Array<{ frame: { center: { lat: number; lon: number }; zoom: number }; pixels: { width: number; height: number } }> = [];
  const draw: DrawMap = async (_style, frame, pixels) => {
    asked.push({ frame, pixels });
    // Named a JPEG by the type; the book reads only its bytes.
    return {
      pieces: [{ x: 0, y: 0, width: pixels.width, height: pixels.height, pixels, jpeg: fixtureMapPng(frame, pixels, crosses) }],
      reduced: false,
    };
  };
  return { asked, draw };
}
