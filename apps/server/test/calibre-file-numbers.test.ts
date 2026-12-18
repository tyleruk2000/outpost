import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readOrdinaryFile } from "../src/modules/calibre/scan.ts";

/**
 * macOS's exFAT numbers files from the top of the 64-bit range down and SMB shares give
 * numbers past 2^53: read as JavaScript numbers, neighbouring files compare equal, and a
 * file swapped between the check and the open would pass as the one checked.
 */
describe("Calibre library files where file numbers pass 2^53", () => {
  const dirs: string[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const library = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outpost-calibre-numbers-"));
    dirs.push(dir);
    fs.writeFileSync(path.join(dir, "metadata.opf"), "the file that was checked");
    fs.writeFileSync(path.join(dir, "swapped.opf"), "another file put in its place");
    return dir;
  };

  /** Gives each named file a number too large for a JavaScript number, as those file systems do. */
  const renumber = (numbers: Map<string, bigint>) => {
    const numbered = <T extends fs.Stats | fs.BigIntStats>(stat: T, ino: bigint, big: boolean | undefined): T =>
      Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { ino: big ? ino : Number(ino) });
    const realLstat = fs.promises.lstat.bind(fs.promises) as (
      file: fs.PathLike,
      options?: { bigint?: boolean },
    ) => Promise<fs.Stats | fs.BigIntStats>;
    vi.spyOn(fs.promises, "lstat").mockImplementation((async (file: fs.PathLike, options?: { bigint?: boolean }) => {
      const stat = await realLstat(file, options);
      const ino = numbers.get(fs.realpathSync(String(file)));
      return ino === undefined ? stat : numbered(stat, ino, options?.bigint);
    }) as typeof fs.promises.lstat);
    const realOpen = fs.promises.open.bind(fs.promises);
    return (openInstead?: (file: string) => string) =>
      vi.spyOn(fs.promises, "open").mockImplementation((async (file: fs.PathLike, flags?: string | number) => {
        const opened = openInstead ? openInstead(String(file)) : String(file);
        const handle = await realOpen(opened, flags);
        const ino = numbers.get(fs.realpathSync(opened));
        if (ino === undefined) return handle;
        const realStat = handle.stat.bind(handle) as (options?: { bigint?: boolean }) => Promise<fs.Stats | fs.BigIntStats>;
        handle.stat = (async (options?: { bigint?: boolean }) =>
          numbered(await realStat(options), ino, options?.bigint)) as typeof handle.stat;
        return handle;
      }) as typeof fs.promises.open);
  };

  it("refuses a neighbouring file put in place of the one checked", async () => {
    const dir = library();
    const checked = fs.realpathSync(path.join(dir, "metadata.opf"));
    const swapped = fs.realpathSync(path.join(dir, "swapped.opf"));
    // As JavaScript numbers both are 18446744073709552000.
    const open = renumber(
      new Map([
        [checked, 2n ** 64n - 2n],
        [swapped, 2n ** 64n - 9n],
      ]),
    );
    open((file) => (fs.realpathSync(file) === checked ? swapped : file));
    await expect(readOrdinaryFile(dir, "metadata.opf", 1024)).rejects.toThrow(/now a link or not an ordinary file/);
  });

  it("still reads the file that was checked", async () => {
    const dir = library();
    const open = renumber(new Map([[fs.realpathSync(path.join(dir, "metadata.opf")), 2n ** 64n - 2n]]));
    open();
    expect((await readOrdinaryFile(dir, "metadata.opf", 1024)).toString("utf8")).toBe("the file that was checked");
  });
});
