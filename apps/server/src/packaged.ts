/**
 * Where the packaged server starts (`server/outpost.mjs`; scripts/build-app.mjs). From source
 * the server starts at index.ts, and this file is not used.
 *
 * It is small, and the server itself is a second file that it loads, so that Node's compile
 * cache can be switched on in between: Node keeps what it made of each file it compiles and
 * reads that back at the next start, in place of compiling 8 MB of source again. The cache
 * can only serve files loaded after it is switched on, which is why the switch cannot be
 * inside the file it is meant to spare.
 *
 * The cache is kept in the data folder (`cache/compile`), not beside the app: the app's own
 * folder may not be writable (a container's image, a drive's app folder), and the data
 * folder is. Node names each entry by the file's content and its own version, so a new
 * release, or the same drive on another computer, compiles once and is cached beside the
 * old. If the folder cannot be written the server starts as it did before, compiling. The
 * folder holds nothing of a person's and can be deleted at any time.
 */
// First, before any other module is loaded: see each file for why.
import "./core/node-version.ts";
import "./core/threadpool.ts";
import "./core/v8-flags.ts";
import nodeModule from "node:module";
import path from "node:path";

// The data folder as config.ts has it, which cannot be asked: loading it is loading the server.
nodeModule.enableCompileCache(path.resolve(process.env.OUTPOST_DATA_DIR ?? "./data", "cache/compile"));

await import("./index.ts");

// Written now, the server being ready, and not left to the moment the process ends: a
// server that only ever loses its power would never keep one.
nodeModule.flushCompileCache();
