/**
 * What the packaged app says about other people's work beyond the packages' own licence
 * files (scripts/third-party-notices.mjs, used by scripts/build-app.mjs): the print kit's
 * fonts, which are files of this repository, and a package that names no licence.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain JavaScript module shared with scripts/build-app.mjs
import { fontCopyright, KNOWN_LICENCES, licenceOf, printFontNotices } from "../../../scripts/third-party-notices.mjs";

const fontsDir = path.resolve(import.meta.dirname, "../../web/src/features/print-kit/fonts");

function fontFiles(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? fontFiles(path.join(dir, entry.name)) : entry.name.endsWith(".ttf") ? [path.join(dir, entry.name)] : [],
    );
}

describe("the notices of the print kit's fonts", () => {
  const notices: string = (printFontNotices(fontsDir) as string[]).join("\n");

  it("names every font that is built in, with the copyright line the font itself carries", () => {
    const fonts = fontFiles(fontsDir);
    expect(fonts.length).toBeGreaterThanOrEqual(14);
    for (const font of fonts) {
      const copyright = fontCopyright(font) as string | undefined;
      expect(copyright, font).toMatch(/Copyright|\(c\)/i);
      expect(notices).toContain(`${path.basename(font, ".ttf")}: ${copyright}`);
    }
    expect(notices).toContain("The Atkinson Hyperlegible Next Project Authors");
    // The Noto subsets come from several projects, and the Chinese and Korean ones carry Adobe's line.
    for (const project of ["latin-greek-cyrillic", "arabic", "hebrew", "devanagari", "thai"]) {
      expect(notices).toContain(`The Noto Project Authors (https://github.com/notofonts/${project})`);
    }
    expect(notices).toMatch(/NotoSansSC-Regular: .*Adobe/);
    expect(notices).toMatch(/NotoSansKR-Regular: .*Adobe/);
  });

  it("carries the whole Open Font License once for each folder of fonts", () => {
    expect(notices.match(/SIL OPEN FONT LICENSE Version 1\.1 - 26 February 2007/g)).toHaveLength(2);
    expect(notices.match(/^Licence: OFL-1\.1$/gm)).toHaveLength(2);
    expect(notices).toContain("OTHER DEALINGS IN THE FONT SOFTWARE.");
  });
});

describe("the licence a package is listed under", () => {
  it("is the one its package.json names, in any of the forms packages use", () => {
    expect(licenceOf({ name: "a", license: "ISC" })).toBe("ISC");
    expect(licenceOf({ name: "a", license: { type: "MIT" } })).toBe("MIT");
    expect(licenceOf({ name: "a", licenses: [{ type: "MIT" }, "GPL-3.0"] })).toBe("MIT OR GPL-3.0");
  });

  it("is the known one for a package that names none, and is never a guess", () => {
    expect(KNOWN_LICENCES.khroma).toBe("MIT");
    expect(licenceOf({ name: "khroma" })).toBe("MIT");
    expect(licenceOf({ name: "a-package-nobody-has-read" })).toBeUndefined();
  });
});
