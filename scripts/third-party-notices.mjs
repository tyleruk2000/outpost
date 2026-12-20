/**
 * The parts of THIRD-PARTY-LICENSES.txt that scripts/build-app.mjs cannot read from a
 * package's own files: the licence of a package whose package.json names none, and the
 * notices of the fonts built into the print kit, which are files of this repository and
 * not packages. Kept apart from build-app.mjs so that a test can read them
 * (apps/server/test/third-party-notices.test.ts).
 */
import fs from "node:fs";
import path from "node:path";

/**
 * Packages whose package.json names no licence, with the licence their own licence file
 * gives. Read the file before adding one.
 */
export const KNOWN_LICENCES = {
  // khroma 2.1.0 (a dependency of Mermaid): its `license` file is the MIT licence.
  khroma: "MIT",
};

/** The licence a package states, as one line; undefined when it states none and none is known. */
export function licenceOf(manifest) {
  const stated = manifest.license ?? manifest.licenses;
  const licence =
    typeof stated === "string" ? stated : Array.isArray(stated) ? stated.map((item) => item.type ?? item).join(" OR ") : stated?.type;
  return licence ?? KNOWN_LICENCES[manifest.name];
}

/** The copyright line a TrueType font carries in its `name` table (name 0), or undefined. */
export function fontCopyright(file) {
  const data = fs.readFileSync(file);
  const tables = data.readUInt16BE(4);
  for (let index = 0; index < tables; index += 1) {
    const record = 12 + index * 16;
    if (data.toString("latin1", record, record + 4) !== "name") continue;
    const table = data.readUInt32BE(record + 8);
    const count = data.readUInt16BE(table + 2);
    const strings = table + data.readUInt16BE(table + 4);
    for (let entry = table + 6; entry < table + 6 + count * 12; entry += 12) {
      if (data.readUInt16BE(entry + 6) !== 0) continue;
      const start = strings + data.readUInt16BE(entry + 10);
      const bytes = Buffer.from(data.subarray(start, start + data.readUInt16BE(entry + 8)));
      // Platform 1 (Macintosh) is one byte a letter; the others are UTF-16, big end first.
      const text = data.readUInt16BE(entry) === 1 ? bytes.toString("latin1") : bytes.swap16().toString("utf16le");
      if (text.trim()) return text.trim();
    }
  }
  return undefined;
}

/**
 * One section for each folder of print fonts: the fonts by file name, each one's own
 * copyright line as the font itself gives it, and the folder's OFL.txt. The copyright is
 * read from the fonts because one folder holds fonts of several projects (the Noto
 * subsets), and its OFL.txt begins with the line of only one. A font folder with no
 * OFL.txt, or a font with no copyright line, stops the build.
 */
export function printFontNotices(fontsDir) {
  const sections = [];
  const folders = [fontsDir];
  for (const folder of folders) {
    const entries = fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) if (entry.isDirectory()) folders.push(path.join(folder, entry.name));
    const fonts = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".ttf")).map((entry) => entry.name);
    if (fonts.length === 0) continue;
    const licenceFile = path.join(folder, "OFL.txt");
    if (!fs.existsSync(licenceFile))
      throw new Error(`${folder} holds print fonts but no OFL.txt; refusing to ship them without their licence.`);
    const lines = fonts.map((name) => {
      const copyright = fontCopyright(path.join(folder, name));
      if (!copyright) throw new Error(`${path.join(folder, name)} carries no copyright line; refusing to ship it without one.`);
      return `${path.basename(name, ".ttf")}: ${copyright}`;
    });
    const rule = "=".repeat(78);
    sections.push(
      [
        rule,
        `Print fonts: ${fonts.map((name) => path.basename(name, ".ttf")).join(", ")}`,
        "Licence: OFL-1.1",
        "Built into the web app, for the pages Outpost prints.",
        rule,
        "",
        ...lines,
        "",
        fs.readFileSync(licenceFile, "utf8").trim(),
        "",
      ].join("\n"),
    );
  }
  return sections;
}
