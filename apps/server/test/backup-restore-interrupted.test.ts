import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";
import { applyPendingRestore } from "../src/modules/backup/restore.ts";
import { tempDir } from "./temp.ts";

/**
 * A power cut can stop applying a restore after any one of its steps. Whatever step it
 * stopped after, the next start must finish the restore: the restored database in place,
 * the data it replaced kept whole in one folder beside it, and nothing still staged.
 */

interface Layout {
  /** Folders the data directory has before the restore (attachments, covers, ...). */
  current: Record<string, string>;
  /** Folders the backup brings (besides its database). */
  staged: Record<string, string>;
  wal?: boolean;
}

function setUp({ current, staged, wal }: Layout): string {
  const data = tempDir("restore-interrupted-");
  fs.writeFileSync(path.join(data, "outpost.db"), "OLD");
  if (wal) fs.writeFileSync(path.join(data, "outpost.db-wal"), "OLD WAL");
  for (const [folder, text] of Object.entries(current)) {
    fs.mkdirSync(path.join(data, folder));
    fs.writeFileSync(path.join(data, folder, "file.bin"), text);
  }
  const pending = path.join(data, "restore-pending");
  fs.mkdirSync(pending);
  fs.writeFileSync(path.join(pending, "outpost.db"), "RESTORED");
  for (const [folder, text] of Object.entries(staged)) {
    fs.mkdirSync(path.join(pending, folder));
    fs.writeFileSync(path.join(pending, folder, "file.bin"), text);
  }
  fs.writeFileSync(path.join(pending, "READY"), "2026-11-29T10:00:00.000Z");
  return data;
}

function asides(data: string): string[] {
  return fs.readdirSync(data).filter((name) => name.startsWith("before-restore-"));
}

function expectRestored(data: string, layout: Layout): void {
  expect(fs.readFileSync(path.join(data, "outpost.db"), "utf8")).toBe("RESTORED");
  expect(fs.existsSync(path.join(data, "outpost.db-wal"))).toBe(false);
  expect(fs.existsSync(path.join(data, "restore-pending"))).toBe(false);
  for (const [folder, text] of Object.entries(layout.staged)) {
    expect(fs.readFileSync(path.join(data, folder, "file.bin"), "utf8")).toBe(text);
  }
  // What the backup did not have is not kept beside a database that knows nothing of it.
  for (const folder of Object.keys(layout.current)) {
    if (!(folder in layout.staged)) expect(fs.existsSync(path.join(data, folder))).toBe(false);
  }
  // The data replaced is kept, whole, in one folder.
  const kept = asides(data);
  expect(kept).toHaveLength(1);
  const aside = path.join(data, kept[0]!);
  expect(fs.readFileSync(path.join(aside, "outpost.db"), "utf8")).toBe("OLD");
  if (layout.wal) expect(fs.readFileSync(path.join(aside, "outpost.db-wal"), "utf8")).toBe("OLD WAL");
  for (const [folder, text] of Object.entries(layout.current)) {
    expect(fs.readFileSync(path.join(aside, folder, "file.bin"), "utf8")).toBe(text);
  }
}

const LAYOUTS: Record<string, Layout> = {
  "folders on both sides": {
    current: { attachments: "old", board: "old board" },
    staged: { attachments: "new", covers: "new covers" },
    wal: true,
  },
  // Covers the backup brings where there were none: once in place, they must not be taken for this machine's.
  "folders only in the backup": { current: {}, staged: { covers: "new covers", attachments: "new" } },
};

/** Calls that change the disk: a power cut can come after any one of them. */
const CHANGES = ["renameSync", "rmSync", "mkdirSync", "writeFileSync", "unlinkSync", "rmdirSync"] as const;

/**
 * Runs `work` with the disk cut off after the `stop`th change it makes (0: never), as a power
 * cut would: that change is made, and nothing after it. Says how many changes were made.
 */
function cutAfter(stop: number, work: () => void): { changes: number; cut: boolean } {
  let changes = 0;
  let cut = false;
  const spies = CHANGES.map((name) => {
    const real = fs[name] as (...args: unknown[]) => unknown;
    return vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      if (cut) throw new Error("power cut");
      const result = real.apply(fs, args);
      changes += 1;
      if (changes === stop) {
        cut = true;
        throw new Error("power cut");
      }
      return result;
    }) as never);
  });
  try {
    work();
  } catch (error) {
    if (!cut) throw error;
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return { changes, cut };
}

describe("a restore interrupted by a power cut", () => {
  for (const [label, layout] of Object.entries(LAYOUTS)) {
    it(`finishes on the next start, whichever change it stopped after (${label})`, () => {
      const whole = setUp(layout);
      const { changes } = cutAfter(0, () => expect(applyPendingRestore(whole)).toBe(true));
      expectRestored(whole, layout);

      for (let stop = 1; stop <= changes; stop += 1) {
        const data = setUp(layout);
        expect(cutAfter(stop, () => applyPendingRestore(data)).cut).toBe(true);
        applyPendingRestore(data);
        expectRestored(data, layout);
        // And a third start, as after a cut during the second, changes nothing.
        expect(applyPendingRestore(data)).toBe(false);
        expectRestored(data, layout);
      }
    });

    it(`survives two cuts in a row (${label})`, () => {
      for (const [first, second] of [
        [2, 1],
        [3, 2],
        [5, 1],
        [4, 3],
      ] as const) {
        const data = setUp(layout);
        cutAfter(first, () => applyPendingRestore(data));
        cutAfter(second, () => applyPendingRestore(data));
        applyPendingRestore(data);
        expectRestored(data, layout);
      }
    });
  }

  it("puts back the database it replaced with its write-ahead log, when the backup's went missing", () => {
    const data = tempDir("restore-interrupted-");
    const live = new Database(path.join(data, "outpost.db"));
    live.pragma("journal_mode = WAL");
    live.pragma("wal_autocheckpoint = 0");
    live.exec("CREATE TABLE t (v TEXT)");
    live.pragma("wal_checkpoint(TRUNCATE)");
    const insert = live.prepare("INSERT INTO t VALUES (?)");
    for (let index = 0; index < 500; index += 1) insert.run(`row ${index}`);
    // As a power cut leaves them: the rows only in the log.
    const copy = tempDir("restore-interrupted-");
    for (const suffix of ["", "-wal", "-shm"])
      fs.copyFileSync(path.join(data, `outpost.db${suffix}`), path.join(copy, `outpost.db${suffix}`));
    live.close();
    fs.mkdirSync(path.join(copy, "restore-pending", "attachments"), { recursive: true });
    fs.writeFileSync(path.join(copy, "restore-pending", "READY"), "2026");
    applyPendingRestore(copy);
    const back = new Database(path.join(copy, "outpost.db"));
    expect(back.prepare("SELECT count(*) FROM t").pluck().get()).toBe(500);
    back.close();
  });

  for (const [label, text] of [
    ["empty", ""],
    ["cut short", '{"aside":"before-restore-2026","sta'],
    ["with nothing staged", '{"aside":"before-restore-x"}'],
    ["naming a place outside", '{"aside":"before-restore-x","staged":["../../etc"]}'],
    ["naming an aside outside", '{"aside":"before-restore-x/../..","staged":["outpost.db"]}'],
  ] as const) {
    it(`starts, and finishes the restore, when its plan is damaged (${label})`, () => {
      const layout = LAYOUTS["folders on both sides"]!;
      const data = setUp(layout);
      fs.writeFileSync(path.join(data, "restore-pending", "PLAN.json"), text);
      const said: string[] = [];
      expect(applyPendingRestore(data, (message) => said.push(message))).toBe(true);
      expectRestored(data, layout);
      expect(said.join(" ")).toContain("plan was damaged");
    });
  }

  it("reads what is on disk when its plan is damaged after moving had begun", () => {
    const layout = LAYOUTS["folders on both sides"]!;
    const data = setUp(layout);
    // Cut once the restored database had been moved in, then the plan damaged.
    let moved = 0;
    for (let stop = 1; moved === 0; stop += 1) {
      const trial = setUp(layout);
      cutAfter(stop, () => applyPendingRestore(trial));
      if (!fs.existsSync(path.join(trial, "restore-pending", "outpost.db"))) moved = stop;
    }
    cutAfter(moved, () => applyPendingRestore(data));
    fs.writeFileSync(path.join(data, "restore-pending", "PLAN.json"), "{");
    applyPendingRestore(data);
    expectRestored(data, layout);
  });

  // A folder the backup brought that this machine did not have has nothing set aside to show it was restored.
  for (const [label, layout] of Object.entries({
    ...LAYOUTS,
    "a folder only in the backup beside one on both sides": {
      current: { attachments: "old" },
      staged: { attachments: "new", extracted: "new text" },
      wal: true,
    },
  })) {
    it(`keeps every restored folder in place when its plan is damaged after any step of moving (${label})`, () => {
      const { changes } = cutAfter(0, () => applyPendingRestore(setUp(layout)));
      for (let stop = 1; stop < changes; stop += 1) {
        const data = setUp(layout);
        cutAfter(stop, () => applyPendingRestore(data));
        const pending = path.join(data, "restore-pending");
        if (fs.existsSync(path.join(pending, "outpost.db")) || !fs.existsSync(path.join(pending, "READY"))) continue;
        fs.writeFileSync(path.join(pending, "PLAN.json"), "{");
        applyPendingRestore(data);
        expectRestored(data, layout);
      }
    });
  }

  it("does not move the restored database aside when the cut came after it was moved in by an earlier version", () => {
    // What the review found (29 Nov 2026): the old database aside, the restored one in place,
    // the folders and READY not yet dealt with, and no record of the plan.
    const data = tempDir("restore-interrupted-");
    fs.mkdirSync(path.join(data, "before-restore-A"));
    fs.writeFileSync(path.join(data, "before-restore-A", "outpost.db"), "OLD");
    fs.writeFileSync(path.join(data, "outpost.db"), "RESTORED");
    fs.mkdirSync(path.join(data, "attachments"));
    fs.writeFileSync(path.join(data, "attachments", "old.bin"), "old");
    fs.mkdirSync(path.join(data, "restore-pending", "attachments"), { recursive: true });
    fs.writeFileSync(path.join(data, "restore-pending", "attachments", "new.bin"), "new");
    fs.writeFileSync(path.join(data, "restore-pending", "READY"), "2026");

    expect(applyPendingRestore(data)).toBe(true);
    expect(fs.readFileSync(path.join(data, "outpost.db"), "utf8")).toBe("RESTORED");
    expect(fs.readFileSync(path.join(data, "attachments", "new.bin"), "utf8")).toBe("new");
    expect(fs.existsSync(path.join(data, "restore-pending"))).toBe(false);
  });

  it("never starts on no database while the one it replaced is still on disk", () => {
    const data = setUp({ current: { attachments: "mine" }, staged: { attachments: "theirs" } });
    // Staged, then lost (a damaged card, a person tidying up): nothing to put in its place.
    fs.rmSync(path.join(data, "restore-pending", "outpost.db"));
    expect(applyPendingRestore(data)).toBe(false);
    expect(fs.readFileSync(path.join(data, "outpost.db"), "utf8")).toBe("OLD");
    // Nor are the folders that go with it replaced: they would not match the database.
    expect(fs.readFileSync(path.join(data, "attachments", "file.bin"), "utf8")).toBe("mine");
    expect(fs.existsSync(path.join(data, "restore-pending"))).toBe(false);

    // And when it was lost after the database here had already been set aside, both come back.
    const later = setUp({ current: { attachments: "mine" }, staged: { attachments: "theirs" } });
    let stop = 1;
    for (; ; stop += 1) {
      const trial = setUp({ current: { attachments: "mine" }, staged: { attachments: "theirs" } });
      cutAfter(stop, () => applyPendingRestore(trial));
      if (!fs.existsSync(path.join(trial, "outpost.db"))) break;
    }
    cutAfter(stop, () => applyPendingRestore(later));
    fs.rmSync(path.join(later, "restore-pending", "outpost.db"));
    applyPendingRestore(later);
    expect(fs.readFileSync(path.join(later, "outpost.db"), "utf8")).toBe("OLD");
    expect(fs.readFileSync(path.join(later, "attachments", "file.bin"), "utf8")).toBe("mine");
  });
});
