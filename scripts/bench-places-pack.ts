/**
 * Where the server's thread is held while a country-sized set of nearby places is installed
 * and removed (outpost-g1h3). Run by hand; it is not part of the test suite, since timings
 * vary from one machine to another, and the full size writes about half a gigabyte:
 *
 *   node scripts/bench-places-pack.ts                         England's size (523,614 records)
 *   node scripts/bench-places-pack.ts --records 50000 --old 9000 --shared 7000
 *   node scripts/bench-places-pack.ts --dir /some/folder      where the throwaway server lives
 *
 * Nothing is fetched. A throwaway server (the tests' own, test/helpers.ts) imports two CSV
 * files through the import route a person uses, and so through the same installation code
 * as a country file (layers/service.ts `ingest`): an older set (England's Pi run had one of
 * 89,326 records), then the large one, which shares `--shared` records with it (72,900 on
 * the Pi) and is checked for duplicates against it. Each record carries a note of about
 * 300 characters, so that a row is about the size of a right of way with its line. Then the
 * large set is removed, then the older one.
 *
 * A timer ticks every 5 ms; every gap of more than `--over` ms (default 200) is a stretch in
 * which the thread answered nothing, and is listed with the steps it fell in. Each step of
 * the store is timed by wrapping it (`adopt`, the publication; `findDuplicates`; the
 * removals; the counts behind the list of sets); what falls outside them is the reading and
 * the writing of batches. The checkpoint of the write-ahead log is timed on its own with
 * `--checkpoint-apart`, which turns SQLite's automatic checkpoint off and runs one after
 * each step, the way it would otherwise run inside that step's commit.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { createTestApp } from "../apps/server/test/helpers.ts";

const { values: options } = parseArgs({
  options: {
    records: { type: "string", default: "523614" },
    old: { type: "string", default: "89326" },
    shared: { type: "string", default: "72900" },
    over: { type: "string", default: "200" },
    dir: { type: "string" },
    "checkpoint-apart": { type: "boolean", default: false },
    json: { type: "string" },
  },
});
const RECORDS = Number(options.records);
const OLD = Number(options.old);
const SHARED = Math.min(Number(options.shared), OLD, RECORDS);
const OVER = Number(options.over);

const own = !options.dir;
const dir = options.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "outpost-bench-places-"));
const app = await createTestApp({}, dir, { voacapData: false });

// ── Steps, timed ────────────────────────────────────────────────────────────

interface Span {
  name: string;
  start: number;
  end: number;
}
const spans: Span[] = [];
let stage = "setup";
const sqlite = app.ctx.sqlite;
const store = app.ctx.services.layers.store as unknown as Record<string, (...args: unknown[]) => unknown>;
for (const name of ["adopt", "findDuplicates", "removeRows", "removeRowsNow", "releaseDuplicates", "countsOf", "layersOf"]) {
  const real = store[name]!.bind(store);
  store[name] = (...args: unknown[]) => {
    const start = performance.now();
    const done = (value: unknown) => {
      spans.push({ name: `${stage}: ${name}`, start, end: performance.now() });
      return value;
    };
    // With --checkpoint-apart the publication's commit does not copy the log into the database itself: that is timed after it.
    const apart = options["checkpoint-apart"] && name === "adopt";
    if (apart) sqlite.pragma("wal_autocheckpoint = 0");
    const result = real(...args);
    if (apart) {
      done(undefined);
      checkpoint(`${stage}: after adopt`);
      sqlite.pragma("wal_autocheckpoint = 1000");
      return result;
    }
    return result instanceof Promise ? result.then(done) : done(result);
  };
}

const walFile = path.join(app.ctx.config.dataDir, "outpost.db-wal");
const walBytes = () => (fs.existsSync(walFile) ? fs.statSync(walFile).size : 0);
function checkpoint(label: string) {
  if (!options["checkpoint-apart"]) return;
  const start = performance.now();
  const [result] = sqlite.pragma("wal_checkpoint(PASSIVE)") as Array<{ log: number; checkpointed: number }>;
  const pageSize = sqlite.pragma("page_size", { simple: true }) as number;
  spans.push({
    name: `${label}: WAL checkpoint (${(((result?.checkpointed ?? 0) * pageSize) / 1e6).toFixed(0)} MB of a ${(walBytes() / 1e6).toFixed(0)} MB log)`,
    start,
    end: performance.now(),
  });
}

// ── The probe ───────────────────────────────────────────────────────────────

interface Gap {
  ms: number;
  /** This thread's own working time in the gap: on a machine busy with other work the clock runs on without it. */
  cpuMs: number;
  at: number;
  stage: string;
}
const gaps: Gap[] = [];
const threadMs = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};
let last = performance.now();
let lastCpu = threadMs();
const ticker = setInterval(() => {
  const now = performance.now();
  const cpu = threadMs();
  if (now - last > OVER) gaps.push({ ms: now - last, cpuMs: cpu - lastCpu, at: last, stage });
  last = now;
  lastCpu = cpu;
}, 5);
const delay = monitorEventLoopDelay({ resolution: 10 });
delay.enable();

// ── The files ───────────────────────────────────────────────────────────────

const location = app.ctx.services.storage.getDefault();
const root = app.ctx.services.storage.resolve(location.id, "");
fs.mkdirSync(path.join(root, "imports"), { recursive: true });
const LAYERS = ["shelters", "hospitals", "emergency", "military", "towns"];
const NOTE = "A footpath across the fields from the lane to the church, stiles at each end, muddy in winter. ".repeat(3).slice(0, 300);

function writeCsv(relPath: string, count: number, firstShared: number, sharedCount: number, seed: number): void {
  const out = fs.openSync(path.join(root, relPath), "w");
  let state = seed >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  let chunk = "name,lat,lon,layer,kind,country,provenance,publisher,license,accuracy,source_id,notes\n";
  for (let i = 0; i < count; i += 1) {
    // The shared records have the same source ids in both files: the same object read twice.
    const id = i < sharedCount ? `shared-${firstShared + i}` : `own-${seed}-${i}`;
    const lat = (50.1 + random() * 5.6).toFixed(5);
    const lon = (-5.6 + random() * 7.3).toFixed(5);
    chunk += `Place ${seed}-${i},${lat},${lon},${LAYERS[i % LAYERS.length]},Bench place,GB,public-record,Bench,ODbL 1.0,As made up,${id},${NOTE}\n`;
    if (chunk.length > 1 << 20) {
      fs.writeSync(out, chunk);
      chunk = "";
    }
  }
  fs.writeSync(out, chunk);
  fs.closeSync(out);
}

async function importPack(relPath: string, title: string): Promise<{ id: string; ms: number }> {
  const start = performance.now();
  const started = await app.api("POST", "/api/reference/imports/from-storage", {
    format: "features-csv",
    locationId: location.id,
    relPath,
    title,
    options: {},
  });
  if (started.status !== 200) throw new Error(JSON.stringify(started.body));
  // Asked a few times a second, as the screen does; whenIdle can come back while a long import is still starting.
  for (;;) {
    const job = (await app.api("GET", `/api/jobs/${started.body.jobId}/detail`)).body.job as { state: string };
    if (job.state !== "queued" && job.state !== "running") break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const ms = performance.now() - start;
  const packs = (await app.api("GET", "/api/reference/packs")).body.packs as Array<{ id: string; title: string }>;
  const pack = packs.find((entry) => entry.title === title);
  if (!pack) {
    const job = (await app.api("GET", `/api/jobs/${started.body.jobId}/detail`)).body;
    throw new Error(`"${title}" was not installed: ${JSON.stringify(job).slice(0, 2000)}`);
  }
  return { id: pack.id, ms };
}

async function timed<T>(name: string, work: () => Promise<T>): Promise<T> {
  const start = performance.now();
  const value = await work();
  spans.push({ name, start, end: performance.now() });
  return value;
}

const load = (await import("node:os")).loadavg()[0]!;
const report: Record<string, unknown> = {
  loadAverage: Number(load.toFixed(1)),
  records: RECORDS,
  old: OLD,
  shared: SHARED,
  over: OVER,
  checkpointApart: options["checkpoint-apart"],
};
try {
  writeCsv("imports/older.csv", OLD, 0, SHARED, 1);
  writeCsv("imports/large.csv", RECORDS, 0, SHARED, 2);

  stage = "older set";
  const older = await importPack("imports/older.csv", "Older set");
  stage = "large set";
  const large = await importPack("imports/large.csv", "Large set");
  const dbBytes = fs.statSync(path.join(app.ctx.config.dataDir, "outpost.db")).size;
  stage = "list of sets";
  await timed("list of sets: GET /api/reference/packs", () => app.api("GET", "/api/reference/packs"));
  stage = "remove large set";
  const removedLarge = await timed("remove large set: DELETE", () => app.api("DELETE", `/api/reference/packs/${large.id}`));
  if (removedLarge.status !== 200) throw new Error(JSON.stringify(removedLarge.body));
  await app.ctx.jobs.whenIdle();
  stage = "remove older set";
  await timed("remove older set: DELETE", () => app.api("DELETE", `/api/reference/packs/${older.id}`));
  await app.ctx.jobs.whenIdle();
  stage = "done";
  Object.assign(report, {
    olderInstallS: older.ms / 1000,
    largeInstallS: large.ms / 1000,
    databaseMB: dbBytes / 1e6,
    removedLargeStatus: removedLarge.status,
  });
} finally {
  clearInterval(ticker);
  delay.disable();
  await app.close();
  if (own) fs.rmSync(dir, { recursive: true, force: true });
}

// ── What it found ───────────────────────────────────────────────────────────

const within = (gap: Gap) =>
  spans
    .filter((span) => span.start <= gap.at + gap.ms && span.end >= gap.at)
    .map((span) => span.name)
    .filter((name, index, all) => all.indexOf(name) === index);
console.log(
  `\n${RECORDS.toLocaleString("en-GB")} records (older set ${OLD.toLocaleString("en-GB")}, ${SHARED.toLocaleString("en-GB")} shared)${options["checkpoint-apart"] ? ", checkpoint apart" : ""}`,
);
console.log(JSON.stringify(report));
console.log(`\nSteps (ms):`);
const totals = new Map<string, { ms: number; calls: number; longest: number }>();
for (const span of spans) {
  const total = totals.get(span.name) ?? { ms: 0, calls: 0, longest: 0 };
  total.ms += span.end - span.start;
  total.calls += 1;
  total.longest = Math.max(total.longest, span.end - span.start);
  totals.set(span.name, total);
}
for (const [name, total] of totals)
  console.log(`  ${name}: ${total.ms.toFixed(0)} in ${total.calls} call(s), longest ${total.longest.toFixed(0)}`);
console.log(`\nThe thread held for more than ${OVER} ms: ${gaps.length} time(s); longest ${(delay.max / 1e6).toFixed(0)} ms`);
for (const gap of gaps)
  console.log(
    `  ${gap.ms.toFixed(0)} ms (this thread working ${gap.cpuMs.toFixed(0)} ms) in "${gap.stage}"; steps: ${within(gap).join(", ") || "reading and writing batches"}`,
  );
if (options.json)
  fs.writeFileSync(
    options.json,
    JSON.stringify(
      {
        ...report,
        spans: [...totals].map(([name, total]) => ({ name, ...total })),
        gaps: gaps.map((gap) => ({ ...gap, steps: within(gap) })),
      },
      null,
      2,
    ),
  );
process.exit(0);
