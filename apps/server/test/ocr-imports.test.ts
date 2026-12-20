/**
 * `documents` uses the OCR module (its host, languages and limits); OCR must not use
 * `documents` in return, or the two import each other. What both need, such as reading a
 * PDF in pieces, belongs in `core/`. This reads the import statements of every OCR file.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const OCR = path.resolve(import.meta.dirname, "../src/modules/ocr");
const MODULES = path.dirname(OCR);

test("the OCR module imports nothing from documents", () => {
  const files = fs.readdirSync(OCR).filter((name) => name.endsWith(".ts"));
  expect(files).toContain("pdf-pages.ts");
  const fromOtherModules: string[] = [];
  for (const name of files) {
    const source = fs.readFileSync(path.join(OCR, name), "utf8");
    for (const match of source.matchAll(/\bfrom\s+["'](\.[^"']+)["']|\bimport\(\s*["'](\.[^"']+)["']\s*\)/g)) {
      const target = path.resolve(OCR, match[1] ?? match[2]!);
      const inModules = path.relative(MODULES, target);
      if (inModules.startsWith("..") || inModules.startsWith(`ocr${path.sep}`)) continue;
      fromOtherModules.push(`${name} -> ${inModules}`);
    }
  }
  expect(fromOtherModules.filter((line) => line.includes(` -> documents${path.sep}`))).toEqual([]);
});
