/**
 * Every name under which this app keeps something in the browser: localStorage,
 * sessionStorage and IndexedDB. A person's choices, unfinished games and recordings sit
 * under these names on their own device, so a name that changes is a setting lost with
 * nothing to say why. This guard reads the source and fails when a name here is gone
 * from it, or when the source keeps something under a name that is not here.
 *
 * NEVER rename or remove a line of these lists to make the test pass. A new key is added
 * to the list (and follows `outpost.<feature>.<name>`, docs/development/web-screens.md);
 * a key that is truly retired stays readable for as long as devices may still hold it.
 *
 * `<>` stands for a part worked out as the app runs (a note's id, a household's).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

/** Written whole in the source: `"outpost.maps.view"`. Both stores; the ones kept for the tab only are marked in SESSION. */
const WHOLE = [
  "outpost.audiobooks.places",
  "outpost.audiobooks.speed",
  "outpost.board.channel",
  "outpost.board.name",
  "outpost.board.seenAt",
  "outpost.chat.draft.<>",
  "outpost.clock",
  "outpost.compass.from",
  "outpost.document.details",
  "outpost.encryption.checked.v1",
  "outpost.encryption.paper",
  "outpost.encryption.private-keys.v1",
  "outpost.epub.places",
  "outpost.firstUse.<>",
  "outpost.games.",
  "outpost.games.<>",
  "outpost.grabCards.formats",
  "outpost.grabCards.size",
  "outpost.heights",
  "outpost.kept.draft",
  "outpost.learning.learner",
  "outpost.learning.recording",
  "outpost.library.madeCategory",
  "outpost.maps.contours",
  "outpost.maps.coordinates",
  "outpost.maps.directions.kept",
  "outpost.maps.directions.lastPoint",
  "outpost.maps.directions.recent.<>",
  "outpost.maps.downloadLocation",
  "outpost.maps.firstUseDismissed",
  "outpost.maps.food-nearest-from",
  "outpost.maps.greyLine",
  "outpost.maps.heard.<>",
  "outpost.maps.heard.mesh",
  "outpost.maps.hiddenTracks",
  "outpost.maps.hillshade",
  "outpost.maps.leftAt",
  "outpost.maps.locatorGrid",
  "outpost.maps.magneticLines",
  "outpost.maps.nearest.from",
  "outpost.maps.nearest.kind",
  "outpost.maps.panel",
  "outpost.maps.pointRange",
  "outpost.maps.print",
  "outpost.maps.print.magnetic",
  "outpost.maps.reach",
  "outpost.maps.recording",
  "outpost.maps.reference-layers",
  "outpost.maps.relay",
  "outpost.maps.repeaters",
  "outpost.maps.repeaters.range",
  "outpost.maps.resection.north",
  "outpost.maps.roadNumbers",
  "outpost.maps.roadRoute.mode",
  "outpost.maps.roadRoute.units",
  "outpost.maps.routeDraft",
  "outpost.maps.routeSource",
  "outpost.maps.satellite",
  "outpost.maps.satellites",
  "outpost.maps.sight",
  "outpost.maps.style",
  "outpost.maps.sun.clock",
  "outpost.maps.sun.open",
  "outpost.maps.sun.span",
  "outpost.maps.utmGrid",
  "outpost.maps.view",
  "outpost.maps.walk",
  "outpost.morse.prefs",
  "outpost.notes.draft.<>",
  "outpost.notes.expanded",
  "outpost.nuclear.pdfMaps",
  "outpost.ocr.hidden",
  "outpost.propagation.coverage.v1",
  "outpost.propagation.form.v1",
  "outpost.propagation.log.ssn.v1",
  "outpost.radio.coverage.greyLine",
  "outpost.radio.log.station",
  "outpost.reader.added.<>",
  "outpost.readiness.drill",
  "outpost.reading",
  "outpost.repeaters.from",
  "outpost.repeaters.view",
  "outpost.satellites.chosen",
  "outpost.sidebar",
  "outpost.sidebar.groups",
  "outpost.spacing",
  "outpost.supplies.last.v1",
  "outpost.textSize",
  "outpost.theme",
  "outpost.tools.",
  "outpost.weather.barometerHeight",
  "outpost.weather.temp",
  "outpost.weather.wind",
  "outpost.weather.zambrettiWind",
];

/** Of these, the ones in sessionStorage: kept for the tab only. */
const SESSION = [
  "outpost.chat.draft.<>",
  "outpost.maps.directions.kept",
  "outpost.maps.leftAt",
  "outpost.maps.routeDraft",
  "outpost.notes.draft.<>",
];

/** Kept by the calculators under `outpost.tools.` (`lib/tool-kit/device-pref.ts`). */
const TOOLS = [
  "<>.weights",
  "celnav.plot",
  "celnav.run",
  "celnav.sights",
  "choice.<>",
  "cooking.timer",
  "input.<>",
  "rations.people",
  "rations.store.shares",
  "solar-clock.declination-model",
  "solar-clock.place",
  "solar-clock.zone",
  "text.<>",
];

/** Kept by the games under `outpost.games.` (`features/games/kit/device-save.ts`). */
const GAMES = [
  "chess",
  "draughts",
  "fishing",
  "fishing-prefs",
  "fishing-session",
  "fishing-visits",
  "pairs",
  "peg-solitaire",
  "skerry",
  "snake",
  "solitaire",
  "solitaire-tap",
  "sudoku",
];

/** IndexedDB: the database of map recordings and its two stores (`features/maps/recording/store.ts`). */
const INDEXED_DB = { database: "outpost-recordings", stores: ["recordings", "points"] };

/**
 * The files that may call localStorage or sessionStorage themselves: the ones that did
 * when the list was made, and `lib/device-storage.ts`, which new code keeps things through.
 * The list should only shrink.
 */
const DIRECT = [
  "components/app-shell.tsx",
  "components/sidebar.tsx",
  "features/audiobooks/place.ts",
  "features/board/data.ts",
  "features/chat/conversation-screen.tsx",
  "features/encryption/device-keys.ts",
  "features/games/kit/device-save.ts",
  "features/help/first-use.tsx",
  "features/learning/device.ts",
  "features/library/document-ocr.tsx",
  "features/library/document-page.tsx",
  "features/library/epub-data.ts",
  "features/maps/back/use-back.ts",
  "features/maps/directions/kept.ts",
  "features/maps/directions/recent.ts",
  "features/maps/draw/use-draw.ts",
  "features/maps/reach/reach-tool.tsx",
  "features/mesh/data.ts",
  "features/morse/prefs.ts",
  "features/notes/page-tree.tsx",
  "features/notes/use-page-saver.ts",
  "features/nuclear/pdf-export.tsx",
  "features/propagation/coverage-map/data.ts",
  "features/propagation/data.ts",
  "features/propagation/log/data.ts",
  "features/reader/add-all.tsx",
  "features/readiness/drill-steps.tsx",
  "features/supplies/item-form.tsx",
  "features/weather/barometer-view.tsx",
  "features/weather/weather-page.tsx",
  "features/weather/zambretti-view.tsx",
  "lib/clock.ts",
  "lib/device-storage.ts",
  "lib/heights.ts",
  "lib/map/view.ts",
  "lib/pdf/made-pdf.ts",
  "lib/theme.tsx",
  "lib/tool-kit/device-pref.ts",
];

interface Source {
  file: string;
  text: string;
}

function sources(dir: string): Source[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry): Source[] => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(file);
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.(test|testing)\.(ts|tsx)$/.test(entry.name)) return [];
    // Comments name keys too ("kept under `outpost.board.name`"); only the code counts.
    const code = fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
      .join("\n");
    return [{ file: path.relative(root, file).split(path.sep).join("/"), text: code }];
  });
}

const all = sources(root);
const placeholders = (text: string) => text.replace(/\$\{[^}]*\}/g, "<>");
const sorted = (found: Iterable<string>) => [...new Set(found)].sort();

/** Every string in the code that begins "outpost." */
function wholeKeys(): string[] {
  const found: string[] = [];
  for (const { text } of all) {
    for (const match of text.matchAll(/(["'`])(outpost\.[^"'`\s]*)\1/g)) found.push(placeholders(match[2]!));
  }
  return sorted(found);
}

/** What a named constant is set to, looked for in the file itself and then in the file it is imported from. */
function constant(name: string, from: Source): string | null {
  const setting = new RegExp(`\\bconst ${name} = "([^"]*)"`);
  const here = setting.exec(from.text);
  if (here) return here[1]!;
  const imported = new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*"([^"]+)"`).exec(from.text);
  if (!imported) return null;
  const target = imported[1]!.startsWith("@/") ? imported[1]!.slice(2) : path.posix.join(path.posix.dirname(from.file), imported[1]!);
  const there = all.find((source) => source.file === `${target}.ts` || source.file === `${target}.tsx`);
  return there ? (setting.exec(there.text)?.[1] ?? null) : null;
}

/** The keys handed to a prefixing wrapper: `readPref("rations.people")`, `useDeviceSave(SAVE_KEY, …)`. */
function wrapped(functions: string): { keys: string[]; unknown: string[] } {
  const keys: string[] = [];
  const unknown: string[] = [];
  for (const source of all) {
    for (const match of source.text.matchAll(new RegExp(`\\b(?:${functions})\\(\\s*([^,)]+)`, "g"))) {
      const argument = match[1]!.trim();
      const literal = /^(["'`])(.*)\1$/.exec(argument);
      if (literal) keys.push(placeholders(literal[2]!));
      else if (/^[A-Z][A-Z_]*$/.test(argument)) {
        const value = constant(argument, source);
        if (value === null) unknown.push(`${source.file}: ${argument}`);
        else keys.push(value);
      }
      // Anything else is a wrapper's own parameter (`key`, `key: string`), passed a key counted where it is written.
      else if (!/^key\b/.test(argument)) unknown.push(`${source.file}: ${argument}`);
    }
  }
  return { keys: sorted(keys), unknown };
}

describe("the names this app keeps things under in the browser", () => {
  it("are the ones written whole in the source, none renamed, none unlisted", () => {
    expect(wholeKeys()).toEqual(sorted(WHOLE));
    for (const key of SESSION) expect(WHOLE).toContain(key);
  });

  it("are the same under the calculators' prefix", () => {
    const found = wrapped("readPref|writePref");
    expect(found.unknown).toEqual([]);
    expect(found.keys).toEqual(sorted(TOOLS));
    expect(all.find((source) => source.file === "lib/tool-kit/device-pref.ts")?.text).toContain('const PREFIX = "outpost.tools.";');
  });

  it("are the same under the games' prefix", () => {
    const found = wrapped("readDeviceSave|writeDeviceSave|clearDeviceSave|useDeviceSave");
    expect(found.unknown).toEqual([]);
    expect(found.keys).toEqual(sorted(GAMES));
    expect(all.find((source) => source.file === "features/games/kit/device-save.ts")?.text).toContain('const PREFIX = "outpost.games.";');
  });

  it("are the same in IndexedDB, the only database the app opens", () => {
    const opening = all
      .filter((source) => /\.createObjectStore\(|indexedDB\.open\(|factory\.open\(/.test(source.text))
      .map((source) => source.file);
    expect(opening).toEqual(["features/maps/recording/store.ts"]);
    const store = all.find((source) => source.file === "features/maps/recording/store.ts")!.text;
    expect(store).toContain(`const DATABASE = "${INDEXED_DB.database}";`);
    expect(store).toContain(`const RECORDINGS = "${INDEXED_DB.stores[0]}";`);
    expect(store).toContain(`const POINTS = "${INDEXED_DB.stores[1]}";`);
    expect(store).toContain("factory.open(DATABASE, 1)");
  });

  it("reach the browser's stores only from files that are known to", () => {
    // A key built some new way, in some new place, would slip past the lists above: say here where storage is touched.
    const touching = all
      .filter((source) => /\b(localStorage|sessionStorage)\s*\.\s*(getItem|setItem|removeItem)\b/.test(source.text))
      .map((source) => source.file);
    expect(touching.filter((file) => !DIRECT.includes(file))).toEqual([]);
  });
});
