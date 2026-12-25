/**
 * A reader for the PNG images a terrain archive may hold instead of WebP: 8-bit RGB or
 * RGBA, not interlaced, which is how elevation tiles are written. Anything else is
 * refused rather than guessed at.
 *
 * It is here, and takes the unpacking of the image's data as a function, so that a phone
 * out of reach reads the PNG terrain it kept as the server reads it: the server unpacks
 * with zlib, the service worker with the browser's DecompressionStream ("deflate", the
 * same zlib stream). The server's own reader (`modules/maps/terrain/png.ts`) does the same sums.
 */
import { type DecodedImage, ImageDecodeError } from "./webp-lossless.ts";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_DIMENSION = 4096;

/** The predictor PNG calls Paeth: whichever neighbour is closest to left + up − upper-left. */
function paeth(left: number, up: number, upperLeft: number): number {
  const estimate = left + up - upperLeft;
  const fromLeft = Math.abs(estimate - left);
  const fromUp = Math.abs(estimate - up);
  const fromUpperLeft = Math.abs(estimate - upperLeft);
  if (fromLeft <= fromUp && fromLeft <= fromUpperLeft) return left;
  return fromUp <= fromUpperLeft ? up : upperLeft;
}

/** Unpacks zlib data to at most `maxLength` bytes. */
export type PngInflate = (data: Uint8Array, maxLength: number) => Uint8Array | Promise<Uint8Array>;

export async function decodePngWith(file: Uint8Array, inflate: PngInflate): Promise<DecodedImage> {
  if (file.length < 33 || SIGNATURE.some((byte, index) => file[index] !== byte)) throw new ImageDecodeError("This is not a PNG image.");
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const latin = (from: number, to: number) => String.fromCharCode(...file.subarray(from, to));

  let width = 0;
  let height = 0;
  let channels = 0;
  const data: Uint8Array[] = [];
  let offset = 8;
  while (offset + 12 <= file.length) {
    const length = view.getUint32(offset);
    const kind = latin(offset + 4, offset + 8);
    const start = offset + 8;
    if (start + length + 4 > file.length) throw new ImageDecodeError("The PNG image is cut short.");
    if (kind === "IHDR") {
      width = view.getUint32(start);
      height = view.getUint32(start + 4);
      const depth = file[start + 8];
      const colourType = file[start + 9];
      const interlaced = file[start + 12] !== 0;
      if (depth !== 8 || (colourType !== 2 && colourType !== 6) || interlaced) {
        throw new ImageDecodeError("Only 8-bit RGB or RGBA PNG images that are not interlaced can be read as terrain.");
      }
      channels = colourType === 6 ? 4 : 3;
    } else if (kind === "IDAT") {
      data.push(file.subarray(start, start + length));
    } else if (kind === "IEND") {
      break;
    }
    offset = start + length + 4;
  }
  if (width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION) {
    throw new ImageDecodeError("The PNG image has no usable size.");
  }

  const stride = width * channels;
  const expected = (stride + 1) * height;
  const packed = new Uint8Array(data.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of data) {
    packed.set(part, at);
    at += part.length;
  }
  let raw: Uint8Array;
  try {
    raw = await inflate(packed, expected);
  } catch {
    throw new ImageDecodeError("The PNG image's data could not be unpacked.");
  }
  if (raw.length !== expected) throw new ImageDecodeError("The PNG image did not unpack to its stated size.");

  // Each row is stored as differences from its neighbours, by one of five rules.
  const argb = new Uint32Array(width * height);
  let previous: Uint8Array = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!;
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let index = 0; index < stride; index += 1) {
      const left = index >= channels ? row[index - channels]! : 0;
      const up = previous[index]!;
      const upperLeft = index >= channels ? previous[index - channels]! : 0;
      let predicted: number;
      if (filter === 0) predicted = 0;
      else if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) predicted = paeth(left, up, upperLeft);
      else throw new ImageDecodeError("The PNG image uses a row filter that does not exist.");
      row[index] = (row[index]! + predicted) & 0xff;
    }
    for (let x = 0; x < width; x += 1) {
      const pixel = x * channels;
      const alpha = channels === 4 ? row[pixel + 3]! : 0xff;
      argb[y * width + x] = ((alpha << 24) | (row[pixel]! << 16) | (row[pixel + 1]! << 8) | row[pixel + 2]!) >>> 0;
    }
    previous = row;
  }
  return { width, height, argb };
}
