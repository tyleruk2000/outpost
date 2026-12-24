/**
 * The pixel size of an image file, read from its first bytes without decoding it, so
 * that a picture too large to read safely is turned away before any memory is spent.
 */

export interface ImageSize {
  width: number;
  height: number;
}

function png(bytes: Uint8Array, view: DataView): ImageSize | undefined {
  if (bytes.length < 24 || view.getUint32(12) !== 0x49484452) return undefined;
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * The logical screen, or the largest frame when one is larger: the decoder allocates each
 * frame at the size its own descriptor gives, whatever the screen says.
 */
function gif(bytes: Uint8Array, view: DataView): ImageSize | undefined {
  if (bytes.length < 13) return undefined;
  let width = view.getUint16(6, true);
  let height = view.getUint16(8, true);
  const flags = bytes[10] ?? 0;
  let at = 13 + (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  /** Past a run of data sub-blocks, each a length byte and that many bytes, ended by a zero. */
  const skipBlocks = () => {
    while (at < bytes.length && (bytes[at] ?? 0) > 0) at += (bytes[at] ?? 0) + 1;
    at += 1;
  };
  while (at < bytes.length) {
    const block = bytes[at];
    if (block === 0x3b) break;
    if (block === 0x21) {
      at += 2;
      skipBlocks();
    } else if (block === 0x2c) {
      if (at + 10 > bytes.length) return undefined;
      const frameWidth = view.getUint16(at + 5, true);
      const frameHeight = view.getUint16(at + 7, true);
      if (frameWidth * frameHeight > width * height) {
        width = frameWidth;
        height = frameHeight;
      }
      const local = bytes[at + 9] ?? 0;
      at += 10 + (local & 0x80 ? 3 * 2 ** ((local & 7) + 1) : 0) + 1;
      skipBlocks();
    } else return undefined;
  }
  return { width, height };
}

/**
 * The size the first frame header states, found the way libjpeg finds markers: anything
 * that is not 0xFF before a marker is skipped (it warns of "extraneous bytes" and goes on),
 * then any run of 0xFF fill bytes, and a stuffed zero (FF 00) is not a marker at all. Reading
 * more strictly than the decoder would let a stray byte hide a size the decoder then uses.
 */
function jpeg(bytes: Uint8Array, view: DataView): ImageSize | undefined {
  let at = 2;
  while (at < bytes.length) {
    while (at < bytes.length && bytes[at] !== 0xff) at += 1;
    while (at < bytes.length && bytes[at] === 0xff) at += 1;
    if (at >= bytes.length) return undefined;
    const marker = bytes[at] ?? 0;
    at += 1;
    // A stuffed zero, and markers that stand alone with no length after them.
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    // The end of the image, or a scan, before any frame: the decoder stops there with no size.
    if (marker === 0xd9 || marker === 0xda) return undefined;
    if (at + 2 > bytes.length) return undefined;
    // Start-of-frame markers carry the size; C4, C8 and CC are other things.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (at + 7 > bytes.length) return undefined;
      const height = view.getUint16(at + 3);
      const width = view.getUint16(at + 5);
      // A height of 0 is given later (DNL), which this cannot check: unknown.
      return width > 0 && height > 0 ? { height, width } : undefined;
    }
    const length = view.getUint16(at);
    if (length < 2) return undefined;
    at += length;
  }
  return undefined;
}

function webp(bytes: Uint8Array, view: DataView): ImageSize | undefined {
  if (bytes.length < 30) return undefined;
  const chunk = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);
  if (chunk === "VP8X") {
    return {
      width: 1 + ((bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16)),
      height: 1 + ((bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16)),
    };
  }
  if (chunk === "VP8 ") return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  if (chunk === "VP8L") {
    const bits = view.getUint32(21, true);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  return undefined;
}

/**
 * Undefined when the bytes are not a PNG, JPEG, GIF or WebP file that states its size. A
 * caller must treat that as "too large to know", never as "small enough".
 */
export function imageSize(bytes: Uint8Array): ImageSize | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return png(bytes, view);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg(bytes, view);
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return gif(bytes, view);
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return webp(bytes, view);
  } catch {
    // Cut short: a damaged file, which the engine will report in its own way.
  }
  return undefined;
}
