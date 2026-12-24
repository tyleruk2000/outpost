/**
 * A person's own file, moved into the library or recorded where it is, is never lost,
 * replaced or followed through a link: not when a link is swapped in for it, not when it
 * cannot be put back, not when it changes while it is copied between drives.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { identityOf, moveOriginal, readHead, stageStream } from "../src/core/ingest/staging.ts";
import { NETWORK_BLOCK_BYTES } from "../src/core/synced-write.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await app.close();
});

const exdev = () => Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" });
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** A share that stores zeros for what it is sent, for the files `wanted` picks (the first Pi's NAS lost the tail of a page so). */
function zeroingShare(wanted: (file: string) => boolean): void {
  const create = fs.createWriteStream;
  vi.spyOn(fs, "createWriteStream").mockImplementation(((file: fs.PathLike, options?: never) => {
    const real = create(file, options);
    if (!wanted(String(file))) return real;
    const write = real.write.bind(real);
    real.write = ((chunk: Buffer, ...rest: never[]) => write(Buffer.alloc(chunk.length), ...rest)) as never;
    return real;
  }) as never);
}
const documentFolders = (root: string) => fs.readdirSync(path.join(root, "documents")).filter((name) => name !== ".incoming");

describe("putting back what was swapped in", () => {
  it("never replaces what has since been saved at the old name", async () => {
    const { documents, storage } = app.ctx.services;
    const location = storage.getDefault();
    const secret = path.join(app.dir, "private-notes.txt");
    fs.writeFileSync(secret, "Someone else's notes.");
    const moving = path.join(location.path, "moving.txt");
    fs.writeFileSync(moving, "Read and checked as this.");
    const rename = fs.promises.rename;
    vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (String(from) !== moving) return rename(from, to);
      fs.rmSync(moving);
      fs.symlinkSync(secret, moving);
      await rename(from, to);
      // A newer save lands at the old name before anything is put back.
      fs.writeFileSync(moving, "A newer save.");
    });
    const error = await documents.ingestFile({ sourcePath: moving, originalName: "moving.txt", move: true }).catch((e: unknown) => e);
    expect(error).toMatchObject({
      code: "conflict",
      message: expect.stringMatching(/left at .*documents\/.*moving\.txt.*Nothing was added/s),
    });
    expect(fs.readFileSync(moving, "utf8")).toBe("A newer save.");
    // What was swapped in stays where it was moved to, untouched, in a folder that was not removed.
    const [folder] = documentFolders(location.path);
    expect(fs.lstatSync(path.join(location.path, "documents", folder!, "moving.txt")).isSymbolicLink()).toBe(true);
    expect(documents.list().total).toBe(0);
  });

  it("leaves it where it is, and says where, when it cannot be put back", async () => {
    const { documents, storage } = app.ctx.services;
    const location = storage.getDefault();
    const moving = path.join(location.path, "moving.txt");
    fs.writeFileSync(moving, "Read and checked as this.");
    const rename = fs.promises.rename;
    vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (String(from) === moving) {
        // Replaced by another file of the same name in the instant before the rename.
        fs.rmSync(moving);
        fs.writeFileSync(moving, "Another file altogether.");
      }
      return rename(from, to);
    });
    // A drive with no hard links (FAT, exFAT): the safe way back is not there.
    vi.spyOn(fs.promises, "link").mockRejectedValue(Object.assign(new Error("operation not permitted"), { code: "EPERM" }));
    const error = await documents.ingestFile({ sourcePath: moving, originalName: "moving.txt", move: true }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "conflict", message: expect.stringContaining("left at") });
    const [folder] = documentFolders(location.path);
    expect(fs.readFileSync(path.join(location.path, "documents", folder!, "moving.txt"), "utf8")).toBe("Another file altogether.");
    expect(documents.list().total).toBe(0);
  });
});

describe("moving between drives", () => {
  it("keeps the original when it was replaced while it was being copied, and says so", async () => {
    const { documents, storage } = app.ctx.services;
    const location = storage.getDefault();
    const source = path.join(app.dir, "from-a-stick.txt");
    fs.writeFileSync(source, "The version that was read.");
    const incoming = path.join(location.path, "documents", ".incoming");
    const stat = fs.promises.stat;
    vi.spyOn(fs.promises, "stat").mockImplementation((async (file: fs.PathLike, ...rest: unknown[]) => {
      const result = await stat(file, ...(rest as []));
      // The source is on another drive.
      if (String(file) === incoming) return Object.assign(result, { dev: result.dev + 1 });
      // Copied: a newer version is saved over the original before it would be removed.
      if (String(file).endsWith(".part")) {
        fs.writeFileSync(`${source}.new`, "A newer version.");
        fs.renameSync(`${source}.new`, source);
      }
      return result;
    }) as typeof fs.promises.stat);
    const outcome = await documents.ingestFile({ sourcePath: source, originalName: "from-a-stick.txt", move: true });
    expect(outcome.status).toBe("created");
    expect(outcome.note).toMatch(/left where it was/);
    expect(fs.readFileSync(source, "utf8")).toBe("A newer version.");
    expect(fs.readFileSync(path.join(location.path, outcome.document.relPath), "utf8")).toBe("The version that was read.");
  });

  it("keeps the original, and adds nothing, when the copy into the library does not read back as it was written", async () => {
    const { documents, storage } = app.ctx.services;
    const location = storage.getDefault();
    const source = path.join(app.dir, "from-a-stick.txt");
    fs.writeFileSync(source, "The only copy of these notes.");
    const incoming = path.join(location.path, "documents", ".incoming");
    const stat = fs.promises.stat;
    vi.spyOn(fs.promises, "stat").mockImplementation((async (file: fs.PathLike, ...rest: unknown[]) => {
      const result = await stat(file, ...(rest as []));
      // The source is on another drive.
      return String(file) === incoming ? Object.assign(result, { dev: result.dev + 1 }) : result;
    }) as typeof fs.promises.stat);
    zeroingShare((file) => file.startsWith(incoming));
    const error = await documents.ingestFile({ sourcePath: source, originalName: "from-a-stick.txt", move: true }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "conflict", message: expect.stringMatching(/did not read back the same/) });
    expect(fs.readFileSync(source, "utf8")).toBe("The only copy of these notes.");
    expect(documents.list().total).toBe(0);
    expect(fs.readdirSync(incoming)).toEqual([]);
  });
});

describe("uploading to a network share", () => {
  it("writes what arrives in whole blocks", async () => {
    const share = path.join(app.dir, "storage", "nas");
    fs.mkdirSync(share, { recursive: true });
    const nas = await app.ctx.services.storage.add({ name: "NAS", path: share, kind: "network" });
    const incoming = path.join(share, "documents", ".incoming");
    const files = new Map<number, number[]>();
    const open = fs.open;
    vi.spyOn(fs, "open").mockImplementation(((file: fs.PathLike, ...rest: unknown[]) => {
      const done = rest.pop() as (error: NodeJS.ErrnoException | null, fd?: number) => void;
      return (open as (...args: unknown[]) => void)(file, ...rest, (error: NodeJS.ErrnoException | null, fd?: number) => {
        if (!error && fd !== undefined && String(file).startsWith(incoming)) files.set(fd, []);
        done(error, fd);
      });
    }) as never);
    const write = fs.write;
    vi.spyOn(fs, "write").mockImplementation(((fd: number, buffer: Buffer, ...rest: unknown[]) => {
      const ends = files.get(fd);
      if (ends) ends.push((ends.at(-1) ?? 0) + buffer.length);
      return (write as (...args: unknown[]) => void)(fd, buffer, ...rest);
    }) as never);
    const line = Buffer.from("The tide came in at noon and went out again.\n");
    const pieces = Array.from({ length: 60_000 }, () => line);
    const staged = await stageStream(
      (async function* () {
        yield* pieces;
      })(),
      { location: nas, incoming, originalName: "log.txt", maxBytes: 10 ** 9 },
    );
    const total = line.length * pieces.length;
    expect(staged.sizeBytes).toBe(total);
    expect(fs.readFileSync(staged.partPath).length).toBe(total);
    const ends = [...files.values()].filter((list) => list.length > 0);
    expect(ends).toHaveLength(1);
    expect(ends[0]!.filter((end) => end % NETWORK_BLOCK_BYTES !== 0)).toEqual([total]);
  });
});

describe("moveOriginal across drives", () => {
  const files = () => {
    const dir = path.join(app.dir, "move");
    fs.mkdirSync(dir, { recursive: true });
    const from = path.join(dir, "original.txt");
    fs.writeFileSync(from, "The original.");
    return { from, to: path.join(dir, "copy.txt"), identity: identityOf(fs.lstatSync(from, { bigint: true })) };
  };

  it("copies through the file it opened and removes the original by name only while it is still that file", async () => {
    const { from, to, identity } = files();
    vi.spyOn(fs.promises, "rename").mockRejectedValueOnce(exdev());
    expect(
      await moveOriginal(from, to, identity, "original.txt", "the test folder", {
        sha256: sha256("The original."),
        place: { kind: "internal" },
      }),
    ).toEqual({ leftAtSource: false });
    expect(fs.readFileSync(to, "utf8")).toBe("The original.");
    expect(fs.existsSync(from)).toBe(false);
  });

  it("keeps the original when it changed after it was copied", async () => {
    const { from, to, identity } = files();
    vi.spyOn(fs.promises, "rename").mockRejectedValueOnce(exdev());
    const lstat = fs.promises.lstat;
    vi.spyOn(fs.promises, "lstat").mockImplementation((async (file: fs.PathLike, ...rest: unknown[]) => {
      if (String(file) === from && fs.existsSync(to)) fs.writeFileSync(from, "Saved again, longer than before.");
      return lstat(file, ...(rest as []));
    }) as typeof fs.promises.lstat);
    expect(
      await moveOriginal(from, to, identity, "original.txt", "the test folder", {
        sha256: sha256("The original."),
        place: { kind: "internal" },
      }),
    ).toEqual({ leftAtSource: true });
    expect(fs.readFileSync(from, "utf8")).toBe("Saved again, longer than before.");
    expect(fs.readFileSync(to, "utf8")).toBe("The original.");
  });

  it("keeps the original when the copy does not read back as it was written, and removes only that copy", async () => {
    const { from, to, identity } = files();
    vi.spyOn(fs.promises, "rename").mockRejectedValueOnce(exdev());
    zeroingShare((file) => file === to);
    await expect(
      moveOriginal(from, to, identity, "original.txt", "the test folder", { sha256: sha256("The original."), place: { kind: "network" } }),
    ).rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/did not read back the same/) });
    expect(fs.readFileSync(from, "utf8")).toBe("The original.");
    expect(fs.existsSync(to)).toBe(false);
  });

  it("refuses a link in the original's place, copying nothing", async () => {
    const { from, to, identity } = files();
    fs.rmSync(from);
    fs.symlinkSync(path.join(app.dir, "elsewhere.txt"), from);
    vi.spyOn(fs.promises, "rename").mockRejectedValueOnce(exdev());
    await expect(
      moveOriginal(from, to, identity, "original.txt", "the test folder", { sha256: sha256("The original."), place: { kind: "internal" } }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(fs.existsSync(to)).toBe(false);
    expect(fs.lstatSync(from).isSymbolicLink()).toBe(true);
  });
});

describe("a document kept where it is, swapped for a link later", () => {
  async function keptInPlace(name: string, text: string) {
    const { documents, storage } = app.ctx.services;
    const file = path.join(storage.getDefault().path, name);
    fs.writeFileSync(file, text);
    const { document } = await documents.ingestFile({ sourcePath: file, originalName: name, inPlace: true });
    await app.ctx.jobs.whenIdle();
    const secret = path.join(app.dir, "someone-elses.txt");
    fs.writeFileSync(secret, "Quartermaster passwords for the boathouse.");
    fs.rmSync(file);
    fs.symlinkSync(secret, file);
    return { document, file };
  }
  const serve = (id: string) => app.app.inject({ method: "GET", url: `/api/documents/${id}/file`, headers: { host: "localhost" } });

  it("is not served through the link, nor through a pipe put in its place", async () => {
    const { document, file } = await keptInPlace("kept.txt", "Kept where it was put.");
    const served = await serve(document.id);
    expect(served.statusCode).toBe(409);
    expect(served.body).toContain("This file has been replaced by a link, so Outpost will not open it.");
    expect(served.body).not.toContain("Quartermaster");

    // A pipe answers at once, rather than holding the request until something writes to it.
    fs.rmSync(file);
    execFileSync("mkfifo", [file]);
    const piped = await serve(document.id);
    expect(piped.statusCode).toBe(409);
    expect(piped.body).toContain("not a file");
  });

  it("does not have its text read through the link", async () => {
    const { document } = await keptInPlace("kept-too.txt", "Kept where it was put.");
    app.ctx.services.documents.reextract(document.id);
    await app.ctx.jobs.whenIdle();
    const now = app.ctx.services.documents.get(document.id);
    expect(now.extraction).toBe("failed");
    expect(now.extractionDetail).toContain("replaced by a link");
    expect((await app.api("GET", "/api/search?q=quartermaster")).body.results).toEqual([]);
  });
});

describe("the first bytes of a file", () => {
  it("are read by its own name, never through a link or a pipe put there", async () => {
    const dir = path.join(app.dir, "heads");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "secret.txt"), "Quartermaster");
    fs.writeFileSync(path.join(dir, "real.mp3"), "ID3 real");
    expect((await readHead(path.join(dir, "real.mp3"))).toString()).toBe("ID3 real");
    fs.symlinkSync(path.join(dir, "secret.txt"), path.join(dir, "linked.mp3"));
    await expect(readHead(path.join(dir, "linked.mp3"))).rejects.toThrow(/replaced by a link/);
    execFileSync("mkfifo", [path.join(dir, "piped.mp3")]);
    await expect(readHead(path.join(dir, "piped.mp3"))).rejects.toThrow(/not a file/);
  });
});
