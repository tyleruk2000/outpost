/**
 * The system calls a propagation engine makes, answered from memory.
 *
 * Both engines (VOACAP and the ITU's ITURHFProp) are WebAssembly modules built for WASI,
 * the standard way for such a module to ask for files and the time. Node has a WASI
 * implementation, but it is marked experimental, prints a warning, and would hand the
 * engine a real folder. The engines need very little, so the calls are implemented here,
 * over a map of file names to bytes. An engine therefore cannot see or touch anything on
 * the computer: there is no real folder behind any of this, and the only files it can
 * read are the ones Outpost put in the map.
 *
 * One module serves both, so that a fix reaches both. What differs between them is said
 * by each engine where it makes its own (`voacap/instance.ts`, `p533/program.ts`):
 *
 * - `calls`: the calls it is given, and no others. VOACAP gets no seek, no command line
 *   and nothing it may write; ITURHFProp gets no environment and no file sizes.
 * - `parent`: what ".." means. ITURHFProp is a command-line program whose own input says
 *   `DataFilePath "../Data/"`, so for it ".." at the top of the tree stays at the top, as
 *   it does on a real disk. VOACAP never asks, and a path with ".." in it is refused.
 * - `output`: the one file the program may create and write, held in memory up to a fixed
 *   size. Without it nothing can be made or emptied.
 * - `consoleLimit`: how much of what it prints is kept, only ever to explain a failure.
 *
 * Numbers and layouts are from the WASI preview 1 specification
 * (https://github.com/WebAssembly/WASI/blob/main/legacy/preview1/docs.md).
 */

import type { WasmMemory } from "./voacap/wasm-types.ts";

const ERRNO_SUCCESS = 0;
const ERRNO_BADF = 8;
const ERRNO_FBIG = 22;
const ERRNO_INVAL = 28;
const ERRNO_NOENT = 44;
const ERRNO_ROFS = 69;

const FILETYPE_CHARACTER_DEVICE = 2;
const FILETYPE_DIRECTORY = 3;
const FILETYPE_REGULAR_FILE = 4;

const OFLAGS_CREAT = 1;
const OFLAGS_DIRECTORY = 2;
const OFLAGS_TRUNC = 8;

const WHENCE_SET = 0;
const WHENCE_CUR = 1;
const WHENCE_END = 2;

/** The clock that tells the time of day; every other clock only measures how long something took. */
const CLOCKID_REALTIME = 0;

/** The one folder the program is given, as file descriptor 3. */
const ROOT_FD = 3;
const ROOT_NAME = "/";

/** Every call this module can answer. An engine is given the ones it names. */
export const WASI_CALLS = [
  "args_sizes_get",
  "args_get",
  "environ_sizes_get",
  "environ_get",
  "clock_time_get",
  "fd_prestat_get",
  "fd_prestat_dir_name",
  "fd_fdstat_get",
  "fd_fdstat_set_flags",
  "fd_filestat_get",
  "path_open",
  "fd_read",
  "fd_seek",
  "fd_write",
  "fd_close",
  "proc_exit",
] as const;
export type WasiCall = (typeof WASI_CALLS)[number];

interface OpenFile {
  /** Read-only files share the bytes they were given. The file that may be written has none of its own. */
  bytes: Uint8Array;
  position: number;
  writable: boolean;
}

/** Thrown when the program ends, normally or not (a Rust panic ends this way); `code` is its exit status. */
export class WasiExit extends Error {
  readonly code: number;
  constructor(code: number) {
    super(`The program ended with code ${code}.`);
    this.name = "WasiExit";
    this.code = code;
  }
}

export interface MemoryWasiOptions {
  /** The calls the program is given. Its imports are exactly these. */
  calls: readonly WasiCall[];
  /** "stays": ".." at the top of the tree stays at the top. "refused": a path with ".." in it names nothing. */
  parent: "stays" | "refused";
  /** How many characters of what the program prints are kept. */
  consoleLimit: number;
  /** The command line, program name first. None when left out. */
  args?: string[];
  /** The one path it may create and write, and the largest it may make it, in bytes. */
  output?: { path: string; limit: number };
}

export interface MemoryWasi {
  /** The functions to hand to WebAssembly as `wasi_snapshot_preview1`. */
  imports: Record<string, (...args: never[]) => number>;
  /** Must be called once the module is instantiated, before anything runs. */
  bind(memory: WasmMemory): void;
  /** Adds or replaces a file the program may read. Paths need no leading slash: "data/coeffs/coeff01w.bin". */
  writeFile(path: string, bytes: Uint8Array): void;
  hasFile(path: string): boolean;
  /** What the program wrote to the one file it may write, or null if it never opened it. */
  output(): Uint8Array | null;
  /** What it printed (standard output and error together), up to the limit. */
  console(): string;
}

/**
 * The name a path has in the map: "a//b/./c" and "/a/b/c" both name "a/b/c". With `parent` "stays",
 * "../a/b/c" names it too; with "refused", a path with ".." in it names nothing (null).
 */
export function normalisePath(path: string, parent: "stays" | "refused"): string | null {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parent === "refused") return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

export function createMemoryWasi(options: MemoryWasiOptions): MemoryWasi {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const files = new Map<string, Uint8Array>();
  const outputPath = options.output ? normalisePath(options.output.path, options.parent) : null;
  const outputLimit = options.output?.limit ?? 0;
  const args = (options.args ?? []).map((arg) => encoder.encode(`${arg}\0`));

  const open = new Map<number, OpenFile>();
  let nextFd = ROOT_FD + 1;
  let memory: WasmMemory | undefined;
  let consoleText = "";
  /** The written file so far: chunks, and its length. */
  let written: { chunks: Uint8Array[]; length: number } | null = null;

  const view = () => new DataView(memory!.buffer);
  const bytes = (pointer: number, length: number) => new Uint8Array(memory!.buffer, pointer, length);

  const writtenBytes = (): Uint8Array => {
    if (!written) return new Uint8Array(0);
    if (written.chunks.length === 1) return written.chunks[0]!;
    const joined = new Uint8Array(written.length);
    let at = 0;
    for (const chunk of written.chunks) {
      joined.set(chunk, at);
      at += chunk.length;
    }
    written.chunks = [joined];
    return joined;
  };

  const sizeOf = (file: OpenFile) => (file.writable ? (written?.length ?? 0) : file.bytes.length);

  const isDirectory = (path: string) => {
    if (path === "") return true;
    const prefix = `${path}/`;
    for (const name of files.keys()) if (name.startsWith(prefix)) return true;
    return false;
  };

  const all: Record<WasiCall, (...args: never[]) => number> = {
    args_sizes_get(countPointer: number, sizePointer: number): number {
      view().setUint32(countPointer, args.length, true);
      view().setUint32(
        sizePointer,
        args.reduce((sum, arg) => sum + arg.length, 0),
        true,
      );
      return ERRNO_SUCCESS;
    },
    args_get(argvPointer: number, bufferPointer: number): number {
      let at = bufferPointer;
      args.forEach((arg, i) => {
        view().setUint32(argvPointer + i * 4, at, true);
        bytes(at, arg.length).set(arg);
        at += arg.length;
      });
      return ERRNO_SUCCESS;
    },
    environ_sizes_get(countPointer: number, sizePointer: number): number {
      view().setUint32(countPointer, 0, true);
      view().setUint32(sizePointer, 0, true);
      return ERRNO_SUCCESS;
    },
    environ_get(): number {
      return ERRNO_SUCCESS;
    },
    clock_time_get(clock: number, _precision: bigint, timePointer: number): number {
      // The time of day when that is what is asked for (ITURHFProp prints it, as when the analysis was
      // prepared); otherwise a clock that only runs forward.
      const now = clock === CLOCKID_REALTIME ? BigInt(Date.now()) * 1_000_000n : process.hrtime.bigint();
      view().setBigUint64(timePointer, now, true);
      return ERRNO_SUCCESS;
    },
    fd_prestat_get(fd: number, pointer: number): number {
      if (fd !== ROOT_FD) return ERRNO_BADF;
      view().setUint8(pointer, 0);
      view().setUint32(pointer + 4, encoder.encode(ROOT_NAME).length, true);
      return ERRNO_SUCCESS;
    },
    fd_prestat_dir_name(fd: number, pointer: number, length: number): number {
      if (fd !== ROOT_FD) return ERRNO_BADF;
      bytes(pointer, length).set(encoder.encode(ROOT_NAME).subarray(0, length));
      return ERRNO_SUCCESS;
    },
    fd_fdstat_get(fd: number, pointer: number): number {
      const type = fd <= 2 ? FILETYPE_CHARACTER_DEVICE : fd === ROOT_FD ? FILETYPE_DIRECTORY : open.has(fd) ? FILETYPE_REGULAR_FILE : -1;
      if (type < 0) return ERRNO_BADF;
      bytes(pointer, 24).fill(0);
      view().setUint8(pointer, type);
      // Every right: what may be done is decided by the calls below, not by these bits.
      view().setBigUint64(pointer + 8, 0xffff_ffff_ffff_ffffn, true);
      view().setBigUint64(pointer + 16, 0xffff_ffff_ffff_ffffn, true);
      return ERRNO_SUCCESS;
    },
    fd_fdstat_set_flags(fd: number): number {
      return fd <= 2 || open.has(fd) ? ERRNO_SUCCESS : ERRNO_BADF;
    },
    fd_filestat_get(fd: number, pointer: number): number {
      const file = open.get(fd);
      if (!file && fd !== ROOT_FD) return ERRNO_BADF;
      bytes(pointer, 64).fill(0);
      view().setUint8(pointer + 16, file ? FILETYPE_REGULAR_FILE : FILETYPE_DIRECTORY);
      view().setBigUint64(pointer + 24, 1n, true);
      view().setBigUint64(pointer + 32, BigInt(file ? sizeOf(file) : 0), true);
      return ERRNO_SUCCESS;
    },
    path_open(
      dirFd: number,
      _dirFlags: number,
      pathPointer: number,
      pathLength: number,
      openFlags: number,
      _rights: bigint,
      _inheriting: bigint,
      _fdFlags: number,
      fdPointer: number,
    ): number {
      if (dirFd !== ROOT_FD) return ERRNO_BADF;
      const path = normalisePath(decoder.decode(bytes(pathPointer, pathLength)), options.parent);
      if (path === null) return ERRNO_NOENT;
      // A folder is never opened, whatever else is asked of it.
      if (openFlags & OFLAGS_DIRECTORY || isDirectory(path)) return ERRNO_NOENT;
      let file: OpenFile;
      if (path === outputPath) {
        // Made empty when opened for writing, as "w" does.
        if (openFlags & (OFLAGS_CREAT | OFLAGS_TRUNC) || !written) written = { chunks: [], length: 0 };
        file = { bytes: new Uint8Array(0), position: 0, writable: true };
      } else {
        // Nothing else can be made or emptied.
        if (openFlags & (OFLAGS_CREAT | OFLAGS_TRUNC)) return ERRNO_ROFS;
        const found = files.get(path);
        if (!found) return ERRNO_NOENT;
        file = { bytes: found, position: 0, writable: false };
      }
      const fd = nextFd++;
      open.set(fd, file);
      view().setUint32(fdPointer, fd, true);
      return ERRNO_SUCCESS;
    },
    fd_read(fd: number, iovsPointer: number, iovsLength: number, readPointer: number): number {
      const file = open.get(fd);
      if (!file) return ERRNO_BADF;
      const source = file.writable ? writtenBytes() : file.bytes;
      let total = 0;
      for (let i = 0; i < iovsLength; i++) {
        const pointer = view().getUint32(iovsPointer + i * 8, true);
        const length = view().getUint32(iovsPointer + i * 8 + 4, true);
        const chunk = source.subarray(file.position, file.position + length);
        bytes(pointer, chunk.length).set(chunk);
        file.position += chunk.length;
        total += chunk.length;
        if (chunk.length < length) break;
      }
      view().setUint32(readPointer, total, true);
      return ERRNO_SUCCESS;
    },
    fd_seek(fd: number, offset: bigint, whence: number, resultPointer: number): number {
      const file = open.get(fd);
      if (!file) return ERRNO_BADF;
      const size = sizeOf(file);
      const base = whence === WHENCE_SET ? 0 : whence === WHENCE_CUR ? file.position : whence === WHENCE_END ? size : -1;
      if (base < 0) return ERRNO_INVAL;
      const position = base + Number(offset);
      // The written file is only ever added to at its end.
      if (position < 0 || (file.writable && position !== size)) return ERRNO_INVAL;
      file.position = position;
      view().setBigUint64(resultPointer, BigInt(position), true);
      return ERRNO_SUCCESS;
    },
    fd_write(fd: number, iovsPointer: number, iovsLength: number, writtenPointer: number): number {
      // The program's screen (standard output and error), or the one file it may write: nothing else.
      const screen = fd === 1 || fd === 2;
      const file = screen ? undefined : open.get(fd);
      if (!screen && !file?.writable) return ERRNO_BADF;
      let total = 0;
      for (let i = 0; i < iovsLength; i++) {
        const pointer = view().getUint32(iovsPointer + i * 8, true);
        const length = view().getUint32(iovsPointer + i * 8 + 4, true);
        if (file && written) {
          if (written.length + length > outputLimit) return ERRNO_FBIG;
          written.chunks.push(bytes(pointer, length).slice());
          written.length += length;
          file.position = written.length;
        } else if (consoleText.length < options.consoleLimit) {
          consoleText += decoder.decode(bytes(pointer, length));
        }
        total += length;
      }
      view().setUint32(writtenPointer, total, true);
      return ERRNO_SUCCESS;
    },
    fd_close(fd: number): number {
      return open.delete(fd) ? ERRNO_SUCCESS : ERRNO_BADF;
    },
    proc_exit(code: number): number {
      throw new WasiExit(code);
    },
  };

  const imports: MemoryWasi["imports"] = {};
  for (const call of options.calls) imports[call] = all[call];

  return {
    imports,
    bind(bound) {
      memory = bound;
    },
    writeFile(path, content) {
      const name = normalisePath(path, options.parent);
      if (name === null || name === "") throw new Error(`Not a file name the engine can be given: ${path}`);
      files.set(name, content);
    },
    hasFile(path) {
      const name = normalisePath(path, options.parent);
      return name !== null && files.has(name);
    },
    output() {
      return written ? writtenBytes() : null;
    },
    console() {
      return consoleText;
    },
  };
}
