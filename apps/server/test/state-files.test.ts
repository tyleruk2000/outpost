/**
 * Small files of Outpost's own state are written whole or not at all: under a temporary
 * name, handed to the disk, then renamed over the old (`writeOwnFile` in core/fs-safe.ts).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ownTemporaryFor, writeOwnFile, writeOwnFileSync } from "../src/core/fs-safe.ts";
import { readerSecret } from "../src/modules/kiwix/index.ts";
import { tempDir } from "./temp.ts";

const src = path.join(import.meta.dirname, "../src");

describe("a state file", () => {
  it("replaces the old one whole, leaves no temporary file, and keeps the mode asked for", async () => {
    const dir = tempDir("outpost-state-");
    const file = path.join(dir, "last.json");
    fs.writeFileSync(file, "old");
    writeOwnFileSync(file, '{"a":1}');
    expect(fs.readFileSync(file, "utf8")).toBe('{"a":1}');
    await writeOwnFile(file, '{"a":2}');
    expect(fs.readFileSync(file, "utf8")).toBe('{"a":2}');
    expect(fs.readdirSync(dir)).toEqual(["last.json"]);

    writeOwnFileSync(path.join(dir, "token"), "secret\n", 0o600);
    if (process.platform !== "win32") expect(fs.statSync(path.join(dir, "token")).mode & 0o777).toBe(0o600);
  });

  it("narrows 0644 by the umask where no mode is asked for, and keeps the mode where one is", () => {
    if (process.platform === "win32") return;
    for (const [umask, plain] of [
      [0o077, 0o600],
      [0o022, 0o644],
      [0o000, 0o644],
    ] as const) {
      const dir = tempDir("outpost-state-");
      // In a process of its own: a worker cannot set the umask.
      const script = `import { writeOwnFile, writeOwnFileSync } from ${JSON.stringify(path.join(src, "core/fs-safe.ts"))};
process.umask(${umask});
const dir = ${JSON.stringify(dir)};
writeOwnFileSync(dir + "/sync.json", "{}");
await writeOwnFile(dir + "/async.json", "{}");
await writeOwnFile(dir + "/launcher.sh", "#!/bin/sh\\n", 0o755);
writeOwnFileSync(dir + "/token", "secret", 0o600);`;
      const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
      expect(run.status, run.stderr).toBe(0);
      const mode = (name: string) => fs.statSync(path.join(dir, name)).mode & 0o777;
      const under = `umask ${umask.toString(8)}`;
      expect(mode("sync.json"), under).toBe(plain);
      expect(mode("async.json"), under).toBe(plain);
      expect(mode("launcher.sh"), under).toBe(0o755);
      expect(mode("token"), under).toBe(0o600);
    }
  });

  it("removes its temporary file when the new one cannot be put in place, and leaves what was there", () => {
    const dir = tempDir("outpost-state-");
    // A folder with something in it where the file should go cannot be replaced by a rename.
    const target = path.join(dir, "last.json");
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, "kept"), "kept");
    expect(() => writeOwnFileSync(target, "new")).toThrow();
    expect(fs.readFileSync(path.join(target, "kept"), "utf8")).toBe("kept");
    expect(fs.readdirSync(dir).filter((name) => ownTemporaryFor(name))).toEqual([]);
    expect(fs.readdirSync(dir)).toEqual(["last.json"]);
  });

  it("is how the reader's token is kept, and the token survives a restart", () => {
    const dir = tempDir("outpost-state-");
    const made = readerSecret(dir);
    expect(readerSecret(dir)).toBe(made);
    if (process.platform !== "win32") expect(fs.statSync(path.join(dir, "reader-token")).mode & 0o777).toBe(0o600);
  });

  it("is written through the helper wherever Outpost keeps one", () => {
    // Each of these files keeps a record of Outpost's own that is rewritten in place.
    const files = ["modules/update/index.ts", "modules/kiwix/index.ts", "modules/propagation/solar.ts", "core/instance-lock.ts"];
    for (const file of files) {
      const text = fs.readFileSync(path.join(src, file), "utf8");
      expect(text.match(/\bfs\.(promises\.)?writeFile(Sync)?\(/g) ?? [], file).toEqual([]);
    }
    // The coefficient tables are written into a folder of their own and renamed into place whole;
    // only their record, which is changed where it is, goes through the helper.
    const coefficients = fs.readFileSync(path.join(src, "modules/propagation/voacap/coefficients.ts"), "utf8");
    expect(coefficients).toMatch(/writeOwnFileSync\(path\.join\(dir, INFO\)/);
  });
});
