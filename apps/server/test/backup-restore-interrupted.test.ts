import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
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

describe("a restore interrupted by a power cut", () => {
  for (const [label, layout] of Object.entries(LAYOUTS)) {
    it(`finishes on the next start, whichever step it stopped after (${label})`, () => {
      let steps = 0;
      const whole = setUp(layout);
      expect(applyPendingRestore(whole, undefined, { onStep: () => (steps += 1) })).toBe(true);
      expectRestored(whole, layout);
      expect(steps).toBeGreaterThan(4);

      for (let stop = 1; stop <= steps; stop += 1) {
        const data = setUp(layout);
        let taken = 0;
        expect(() =>
          applyPendingRestore(data, undefined, {
            onStep: () => {
              taken += 1;
              if (taken === stop) throw new Error("power cut");
            },
          }),
        ).toThrow("power cut");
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
      ] as const) {
        const data = setUp(layout);
        for (const stop of [first, second]) {
          let taken = 0;
          try {
            applyPendingRestore(data, undefined, {
              onStep: () => {
                taken += 1;
                if (taken === stop) throw new Error("power cut");
              },
            });
          } catch {}
        }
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
    const data = setUp({ current: {}, staged: {} });
    // Staged, then lost (a damaged card, a person tidying up): nothing to put in its place.
    fs.rmSync(path.join(data, "restore-pending", "outpost.db"));
    fs.mkdirSync(path.join(data, "restore-pending", "attachments"));
    applyPendingRestore(data);
    expect(fs.readFileSync(path.join(data, "outpost.db"), "utf8")).toBe("OLD");
  });
});
