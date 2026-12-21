/** Test-only: a map tile of the vector format, written by hand. */

function varint(value: number): number[] {
  const bytes: number[] = [];
  while (value > 127) {
    bytes.push((value & 127) | 128);
    value = Math.floor(value / 128);
  }
  bytes.push(value);
  return bytes;
}
const field = (number: number, wire: number) => varint(number * 8 + wire);
const bytesField = (number: number, payload: number[]) => [...field(number, 2), ...varint(payload.length), ...payload];
const text = (value: string) => [...new TextEncoder().encode(value)];
const zigzag = (value: number) => (value < 0 ? -2 * value - 1 : 2 * value);

export interface Drawn {
  type: 2 | 3;
  properties: Record<string, string | boolean>;
  /** Points in tile units; a polygon's ring is closed by the format. */
  points: Array<[number, number]>;
}

/** A tile of the vector format with the layers given: just what the walk and a radio's surroundings read. */
export function encodeTile(layers: Record<string, Drawn[]>): Buffer {
  const out: number[] = [];
  for (const [name, features] of Object.entries(layers)) {
    const keys: string[] = [];
    const values: Array<string | boolean> = [];
    const index = <T>(list: T[], value: T) => {
      const found = list.indexOf(value);
      if (found !== -1) return found;
      list.push(value);
      return list.length - 1;
    };
    const encoded = features.map((feature) => {
      const tags = Object.entries(feature.properties).flatMap(([key, value]) => [index(keys, key), index(values, value)]);
      const geometry: number[] = [];
      let [x, y] = [0, 0];
      feature.points.forEach(([px, py], at) => {
        if (at === 0) geometry.push(1 | (1 << 3));
        else if (at === 1) geometry.push(2 | ((feature.points.length - 1) << 3));
        geometry.push(zigzag(px - x), zigzag(py - y));
        [x, y] = [px, py];
      });
      if (feature.type === 3) geometry.push(7 | (1 << 3));
      return [...bytesField(2, tags.flatMap(varint)), ...field(3, 0), ...varint(feature.type), ...bytesField(4, geometry.flatMap(varint))];
    });
    const layer = [
      ...field(15, 0),
      ...varint(2),
      ...bytesField(1, text(name)),
      ...encoded.flatMap((feature) => bytesField(2, feature)),
      ...keys.flatMap((key) => bytesField(3, text(key))),
      ...values.flatMap((value) => bytesField(4, typeof value === "string" ? bytesField(1, text(value)) : [...field(7, 0), value ? 1 : 0])),
      ...field(5, 0),
      ...varint(4096),
    ];
    out.push(...bytesField(3, layer));
  }
  return Buffer.from(out);
}
