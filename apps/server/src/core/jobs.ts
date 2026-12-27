/**
 * Persistent background jobs.
 *
 * Every long-running operation (downloads, text extraction, imports, moving a
 * collection, building an index) is a row in `jobs`. Rows survive restarts: whatever
 * was running when the process stopped is queued again and its handler decides how to
 * pick up where it left off.
 *
 * Work runs inside the server process, one named queue per kind of work, each with its
 * own concurrency limit so that, say, three downloads do not starve text extraction.
 */
import { formatBytes, type JobDetail, type JobEventKind, type JobRef, type JobWaiting } from "@outpost/shared";
import { and, asc, eq, gt, inArray, isNotNull, lt, lte, ne, notInArray, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../db/client.ts";
import { jobEvents, jobSamples, jobs } from "../db/schema.ts";
import { AppError, classifyNetworkError, messageOf, networkSentence } from "./errors.ts";
import type { EventBus } from "./events.ts";
import { newId } from "./ids.ts";
import type { RequestOrigin } from "./local.ts";
import { HEAVY_JOB_TYPES, lowMemoryBytes, MEMORY_RECHECK_MS, type MemoryReading, memorySource } from "./memory.ts";
import { writesHeldBack } from "./wal-checkpoint.ts";

/** How a queued job waiting for memory begins its message; the message is cleared when it starts. */
export const MEMORY_WAIT_PREFIX = "Waiting for memory: ";

/** What the runner knows about memory. The server reads the computer's; tests give their own. */
export interface MemoryWatch {
  /** Memory free now, and the container's limit (see `core/memory.ts`). */
  read(): MemoryReading;
  /** Below how many free bytes a heavy job waits while another heavy job runs. */
  low(reading: MemoryReading): number;
  /** Job types that may be heavy (a handler can say one job of its type is not). */
  heavy: ReadonlySet<string>;
  /** How often a waiting job looks again. */
  recheckMs: number;
}

const defaultMemoryWatch = (): MemoryWatch => ({
  read: () => memorySource.read(),
  low: lowMemoryBytes,
  heavy: HEAVY_JOB_TYPES,
  recheckMs: MEMORY_RECHECK_MS,
});

export type JobRow = typeof jobs.$inferSelect;
export type JobState = JobRow["state"];

export interface JobProgress {
  current?: number;
  total?: number | null;
  message?: string | null;
  /** What `current` and `total` count: "bytes", "passages", "pages". Kept until it is changed. */
  unit?: string | null;
  /** A stage the job has moved on to ("Reading the roads"). Each new one is a step in its history. */
  stage?: string;
}

export interface JobRun<P> {
  job: JobRow;
  payload: P;
  /** Aborted when the job is paused or cancelled, or the server is shutting down. */
  signal: AbortSignal;
  /** Record progress. Writes are throttled; call as often as is convenient. */
  progress(update: JobProgress): void;
  log: FastifyBaseLogger;
}

/**
 * Who may start a job of a type, and so pause, resume or cancel one through the API.
 * "anyone": every device that may use Outpost. Otherwise a check that throws an `AppError`
 * ("forbidden"), saying why and what to do, when the request may not start a job of this
 * type with this payload. The route that starts the job asks it too (`JobQueue.assertMay`),
 * so starting a job and acting on one later follow one rule.
 */
export type JobAccess<P> = "anyone" | ((origin: RequestOrigin, payload: P) => void);

export interface JobHandler<P = Record<string, unknown>> {
  queue: string;
  /** Required, so that every new type says who may start it and act on it. */
  access: JobAccess<P>;
  run(run: JobRun<P>): Promise<Record<string, unknown> | undefined>;
  /** Called once when a job reaches a final state, including after the last retry. */
  onSettled?(job: JobRow): void | Promise<void>;
  /**
   * For a type in `HEAVY_JOB_TYPES`: whether this one job is heavy after all. Left out, every
   * job of the type is. Reading the text of a note is not reading a large PDF.
   */
  heavy?(payload: P): boolean;
  /**
   * Asked before a job that failed or was paused is queued again (Resume, Try again): throws
   * an `AppError` to refuse it in words, as when the same work is already under way.
   */
  beforeResume?(job: JobRow): void;
}

/** Heavy work running outside Outpost's own process, as the memory gate counts it. */
export type OutsideWork = () => JobRef[];

export interface EnqueueOptions {
  title: string;
  subject?: string;
  maxAttempts?: number;
  /** Start in the paused state; `resume` queues it. */
  paused?: boolean;
}

/** Thrown by handlers to fail a job without retrying, whatever attempts remain. */
export class PermanentJobError extends Error {
  readonly kind: string;
  constructor(message: string, kind = "permanent") {
    super(message);
    this.name = "PermanentJobError";
    this.kind = kind;
  }
}

/**
 * Thrown by a handler that was stopped part of the way through work that cannot be
 * undone, to say what it had done by then. A cancelled job keeps this as its result, so
 * "stopped" never means "nobody knows what happened". Pausing and shutting down ignore
 * it: the job runs again and picks up from what is left.
 */
export class StoppedWithResult extends Error {
  readonly result: Record<string, unknown>;
  constructor(result: Record<string, unknown>) {
    super("Stopped");
    this.name = "StoppedWithResult";
    this.result = result;
  }
}

type StopReason = "paused" | "cancelled" | "shutdown";

const PROGRESS_WRITE_INTERVAL_MS = 500;
/** The least time between two recorded samples of a job's progress, at first; it doubles each time they are thinned. */
const SAMPLE_EVERY_MS = 2_000;
/** Past this many samples of one job, every other one is dropped: the history stays bounded however long it runs. */
export const MAX_JOB_SAMPLES = 200;
/** Past this many steps in one job's history, the oldest after the first are dropped. */
export const MAX_JOB_EVENTS = 100;
/** How long the samples and history of a finished job are kept. */
export const JOB_HISTORY_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;
/** How many of the jobs queued ahead of one are named in its details. */
const AHEAD_NAMED = 5;
/** How far back a running job's rate is judged over: long enough to smooth out work done in batches. */
export const RATE_WINDOW_MS = 3 * 60 * 1000;
/** Less than this much time measured is too little to give a rate. */
const LEAST_RATE_SPAN_MS = 5_000;

type PacePoint = { at: number; current: number; unit: string | null };

/**
 * A running job's rate, in what its progress counts each second: over the last few
 * minutes in which it counted the same thing and the count did not start again. Null
 * until there is enough to go on.
 */
export function paceOf(points: readonly PacePoint[]): number | null {
  const last = points[points.length - 1];
  const first = points[0];
  if (!first || !last || last.at - first.at < LEAST_RATE_SPAN_MS) return null;
  return Math.max(0, (last.current - first.current) / ((last.at - first.at) / 1000));
}
/** The longest a timer may be set for; a job due later than this is looked at again then. */
const LONGEST_WAIT_MS = 2 ** 31 - 1;

/** How many times in a row the server may stop while a job runs, with no orderly stop, before it is not started again. */
export const MAX_INTERRUPTIONS = 3;

/**
 * When the database is busy (another connection holds its write lock for longer than this
 * one waits, such as an erase in the database worker on a slow SD card), how long before the
 * runner tries again to write what it could not: 100 ms, doubling, at most 5 s. It also tries
 * on every other occasion it looks at the queue.
 */
export function busyRetryMs(round: number): number {
  return Math.min(100 * 2 ** Math.max(0, round - 1), 5_000);
}

/** How a job ended, kept in memory until it is written (see `JobQueue.writeEnds`). */
interface JobEnd {
  patch: Partial<typeof jobs.$inferInsert>;
  event?: { kind: JobEventKind; message?: string | null };
  /** Written without announcing it, as a stop for shutdown is: put back in the queue for the next start. */
  quiet?: boolean;
  /** How many times writing it has failed. */
  failures: number;
}

/** Delay before retry `attempt` (1-based): 2s, 4s, 8s … capped at 5 minutes, with jitter. */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(2_000 * 2 ** (attempt - 1), 300_000);
  return Math.round(base * (0.75 + random() * 0.5));
}

export class JobQueue {
  private readonly handlers = new Map<string, JobHandler<never>>();
  private readonly limits = new Map<string, number>();
  private readonly running = new Map<string, { controller: AbortController; queue: string; type: string; title: string; heavy: boolean }>();
  /** Heavy jobs held back because memory is low, with what their record says about it. Rebuilt on every pump. */
  private memoryWaits = new Map<string, string>();
  /** Since when each of those has waited for memory: the one that has waited longest goes first, whatever its queue. */
  private memoryWaitSince = new Map<string, number>();
  private memoryTimer: NodeJS.Timeout | undefined;
  private readonly memory: MemoryWatch;
  /** Readers of heavy work done outside Outpost (see `addOutsideWork`). */
  private readonly outside: OutsideWork[] = [];
  /** Where each running job's progress stood over the last few minutes, for its rate. In memory only. */
  private readonly paces = new Map<string, PacePoint[]>();
  /** `onSettled` hooks under way: a job's work is not over until its hook has finished too. */
  private settling = 0;
  /** Set only while a queued job is waiting for a time in the future: its `runAfter`. */
  private timer: { at: number; handle: NodeJS.Timeout } | undefined;
  /**
   * Jobs that have ended (their handler returned or threw, their slot is free) whose end
   * could not yet be written: the database was busy. Written as soon as it can be, and
   * until then the runner is not idle. A process that stops first leaves the row
   * "running", and the next start takes it up as it does after a power cut (`start`).
   */
  private readonly unrecorded = new Map<string, JobEnd>();
  /** Set while something could not be written because the database was busy: when to try again. */
  private busyTimer: NodeJS.Timeout | undefined;
  /** How many looks in a row found the database busy, for the wait before the next. */
  private busyRounds = 0;
  private writingEnds = false;
  private started = false;
  private closing = false;
  private closed = false;
  private prunedAt = 0;
  /** While set, only this queue starts work; what is queued on the others waits (see `holdFor`). */
  private held: { queue: string; reason: string } | null = null;
  private readonly idleWaiters: Array<() => void> = [];
  private readonly db: Db;
  private readonly events: EventBus;
  private readonly log: FastifyBaseLogger;

  constructor(db: Db, events: EventBus, log: FastifyBaseLogger, options: { memory?: Partial<MemoryWatch> } = {}) {
    this.db = db;
    this.events = events;
    this.log = log;
    this.memory = { ...defaultMemoryWatch(), ...options.memory };
  }

  register<P>(type: string, handler: JobHandler<P>): void {
    if (this.handlers.has(type)) throw new Error(`Job type "${type}" is already registered.`);
    this.handlers.set(type, handler as JobHandler<never>);
    if (!this.limits.has(handler.queue)) this.limits.set(handler.queue, 1);
  }

  /**
   * Heavy work that runs outside Outpost's own process but on the same computer, such as
   * the streets service building walking and cycling (another container, 2.3 GB for Great
   * Britain): the memory gate counts what `read` returns as heavy jobs running, so that a
   * heavy job does not start beside it while memory is low. Read on every look at memory;
   * a reader that throws counts as nothing running.
   */
  addOutsideWork(read: OutsideWork): void {
    this.outside.push(read);
  }

  /** The heavy work running outside Outpost now, as the memory gate sees it. */
  outsideHeavy(): JobRef[] {
    return this.outside.flatMap((read) => {
      try {
        return read();
      } catch (error) {
        this.log.warn({ err: error }, "heavy work outside Outpost could not be read");
        return [];
      }
    });
  }

  /**
   * Throws, as the route that starts it would, when `origin` may not start a job of `type`
   * with `payload`. Pausing, resuming and cancelling a job through the API ask the same.
   * A type nothing registers any more cannot run, and is open to cancelling.
   */
  assertMay(type: string, payload: unknown, origin: RequestOrigin): void {
    const access = this.handlers.get(type)?.access;
    if (typeof access === "function") (access as (origin: RequestOrigin, payload: unknown) => void)(origin, payload);
  }

  /** Every job type registered, for the test that each has a name in words. */
  registeredTypes(): string[] {
    return [...this.handlers.keys()];
  }

  /** Every queue with work registered and how many of its jobs run at once, for the test that the module guide lists them. */
  queues(): Map<string, number> {
    return new Map(this.limits);
  }

  setConcurrency(queue: string, limit: number): void {
    this.limits.set(queue, Math.max(1, Math.floor(limit)));
    this.pump();
  }

  /**
   * Lets only `queue` start work until `release()`: jobs queued on every other queue wait
   * their turn, and start when it is released. Jobs already running are not stopped.
   * Reclaiming space in the database uses it, because nothing can be written while that
   * runs. `reason` says why, in words for a person.
   */
  holdFor(queue: string, reason: string): void {
    this.held = { queue, reason };
  }

  release(): void {
    this.held = null;
    queueMicrotask(() => this.pump());
  }

  /** Why other work is waiting, or null when nothing is held. */
  get holding(): string | null {
    return this.held?.reason ?? null;
  }

  /** Requeues anything left running by a previous process, then starts scheduling. */
  start(): void {
    if (this.started) return;
    this.started = true;
    // A row still running was cut short with no orderly stop (an orderly stop leaves its job queued, see
    // execute): the process died while it ran, killed, out of memory, or the power cut. On a Raspberry Pi a power
    // cut is ordinary, so it does not use one of the job's attempts: the run is given its attempt back and the
    // interruption counted apart. Only a job that keeps going down with the server, MAX_INTERRUPTIONS times in a
    // row, is not started again: it would otherwise take the server down on every start.
    const left = this.db.select().from(jobs).where(eq(jobs.state, "running")).all();
    const now = Date.now();
    // What a job was waiting for before the restart is not known to be so now: the first pump says it again if it is.
    this.db
      .update(jobs)
      .set({ progressMessage: null, updatedAt: now })
      .where(and(ne(jobs.state, "running"), sql`${jobs.progressMessage} LIKE ${`${MEMORY_WAIT_PREFIX}%`}`))
      .run();
    for (const row of left) {
      const interruptions = row.interruptions + 1;
      const attempts = Math.max(0, row.attempts - 1);
      if (interruptions >= MAX_INTERRUPTIONS) {
        const error = `Outpost stopped while this was running, ${interruptions} times, so it was not started again. Resume it to try again.`;
        this.db
          .update(jobs)
          .set({ state: "failed", attempts, interruptions, error, errorKind: "interrupted", finishedAt: now, updatedAt: now })
          .where(eq(jobs.id, row.id))
          .run();
        this.note(row.id, "state", "failed", error);
        void this.settle(this.require(row.id));
      } else {
        this.db
          .update(jobs)
          .set({ state: "queued", attempts, interruptions, updatedAt: now, progressMessage: "Resuming after restart" })
          .where(eq(jobs.id, row.id))
          .run();
        this.note(row.id, "restarted", "queued", null);
      }
    }
    this.prune();
    this.pump();
  }

  async close(): Promise<void> {
    this.closing = true;
    if (this.timer) clearTimeout(this.timer.handle);
    this.timer = undefined;
    clearTimeout(this.memoryTimer);
    this.memoryTimer = undefined;
    for (const { controller } of this.running.values()) controller.abort("shutdown" satisfies StopReason);
    // Every handler is asked to stop above and answers within moments; the wait is long so
    // that on a loaded machine none is still writing when the database is closed after this.
    await this.whenIdle(15_000);
    this.closed = true;
    clearTimeout(this.busyTimer);
    this.busyTimer = undefined;
    if (this.unrecorded.size > 0) {
      // Their rows still say "running": the next start queues them again, as after a power cut.
      this.log.warn(
        { jobs: [...this.unrecorded.keys()] },
        "the database stayed busy, so how these jobs ended was not written; they run again at the next start",
      );
    }
  }

  enqueue<P extends Record<string, unknown>>(type: string, payload: P, options: EnqueueOptions): JobRow {
    const handler = this.handlers.get(type);
    if (!handler) throw new Error(`No handler registered for job type "${type}".`);
    const now = Date.now();
    const row: typeof jobs.$inferInsert = {
      id: newId(),
      type,
      queue: handler.queue,
      state: options.paused ? "paused" : "queued",
      title: options.title,
      payload,
      subject: options.subject,
      maxAttempts: options.maxAttempts ?? 1,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(jobs).values(row).run();
    const job = this.get(row.id)!;
    this.note(job.id, "state", job.state, null);
    this.announce(job);
    queueMicrotask(() => this.pump());
    return job;
  }

  get(id: string): JobRow | undefined {
    return this.db.select().from(jobs).where(eq(jobs.id, id)).get();
  }

  findBySubject(subject: string): JobRow[] {
    return this.db.select().from(jobs).where(eq(jobs.subject, subject)).orderBy(asc(jobs.createdAt)).all();
  }

  /**
   * The newest jobs first. `states` and `types` are applied in the query, before the
   * limit: a caller looking for its own kind of job must pass `types`, or a few hundred
   * newer jobs of another kind push the ones it is looking for out of what it is given.
   */
  list(filter: { states?: JobState[]; types?: string[]; excludeTypes?: string[]; limit?: number } = {}): JobRow[] {
    const wanted = and(
      filter.states?.length ? inArray(jobs.state, filter.states) : undefined,
      filter.types ? inArray(jobs.type, filter.types) : undefined,
      filter.excludeTypes?.length ? notInArray(jobs.type, filter.excludeTypes) : undefined,
    );
    return this.db
      .select()
      .from(jobs)
      .where(wanted)
      .orderBy(sql`${jobs.createdAt} desc`)
      .limit(filter.limit ?? 100)
      .all();
  }

  /** Replaces what a job's record says about it (its payload), such as that the person has dismissed it; never its state. */
  annotate(id: string, payload: Record<string, unknown>): JobRow {
    this.require(id);
    return this.update(id, { payload })!;
  }

  /** Stops a job but keeps it, so it can be resumed later. */
  pause(id: string): JobRow {
    return this.stop(id, "paused");
  }

  cancel(id: string): JobRow {
    return this.stop(id, "cancelled");
  }

  resume(id: string): JobRow {
    const job = this.require(id);
    if (job.state !== "paused" && job.state !== "failed") {
      throw new AppError("conflict", `This job is ${job.state} and cannot be resumed.`);
    }
    this.handlers.get(job.type)?.beforeResume?.(job);
    this.update(id, { state: "queued", error: null, errorKind: null, runAfter: 0, attempts: 0, interruptions: 0 }, { kind: "resumed" });
    queueMicrotask(() => this.pump());
    return this.require(id);
  }

  /**
   * One job with what it recorded as it went (its progress now and then, and the steps
   * of its history) and, when it is waiting, what it is waiting for.
   */
  detail(id: string): Omit<JobDetail, "job"> & { job: JobRow } {
    const job = this.require(id);
    const samples = this.db
      .select({ at: jobSamples.at, current: jobSamples.current, total: jobSamples.total, unit: jobSamples.unit })
      .from(jobSamples)
      .where(eq(jobSamples.jobId, id))
      .orderBy(asc(jobSamples.at), asc(jobSamples.id))
      .all();
    const events = this.db
      .select({ at: jobEvents.at, kind: jobEvents.kind, state: jobEvents.state, message: jobEvents.message })
      .from(jobEvents)
      .where(eq(jobEvents.jobId, id))
      .orderBy(asc(jobEvents.id))
      .all() as JobDetail["events"];
    return { job, samples, events, waiting: this.waitingOf(job) };
  }

  private waitingOf(job: JobRow): JobWaiting {
    const slots = this.limits.get(job.queue) ?? 1;
    const none: JobWaiting = { reason: null, slots, running: [], ahead: [], aheadCount: 0, held: null, memory: null, retryAt: null };
    if (job.state === "paused") return { ...none, reason: "paused" };
    if (job.state !== "queued") return none;
    const ref = (row: JobRow): JobRef => ({ id: row.id, type: row.type, title: row.title, state: row.state });
    const running = this.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.queue, job.queue), eq(jobs.state, "running")))
      .orderBy(asc(jobs.startedAt))
      .all()
      .map(ref);
    const now = Date.now();
    if (job.runAfter > now) return { ...none, reason: "retry", running, retryAt: job.runAfter };
    const ahead = this.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.queue, job.queue),
          eq(jobs.state, "queued"),
          lte(jobs.runAfter, now),
          lt(jobs.createdAt, job.createdAt),
          ne(jobs.id, job.id),
        ),
      )
      .orderBy(asc(jobs.createdAt))
      .all();
    const held = this.held && this.held.queue !== job.queue ? this.held.reason : null;
    const memory = held ? undefined : this.memoryWaits.get(job.id);
    if (memory) {
      const heavy = [...this.running.entries()]
        .filter(([, run]) => run.heavy)
        .map(([id, run]): JobRef => ({ id, type: run.type, title: run.title, state: "running" }));
      return { ...none, reason: "memory", running: [...heavy, ...this.outsideHeavy()], memory };
    }
    return {
      reason: held ? "held" : "turn",
      slots,
      running,
      ahead: ahead.slice(0, AHEAD_NAMED).map(ref),
      aheadCount: ahead.length,
      held,
      memory: null,
      retryAt: null,
    };
  }

  /** A step in a job's history. At most `MAX_JOB_EVENTS` are kept: the first, and the newest. */
  private note(jobId: string, kind: JobEventKind, state: JobState, message: string | null): void {
    this.db.insert(jobEvents).values({ jobId, at: Date.now(), kind, state, message }).run();
    const count = this.db.select({ n: sql<number>`count(*)` }).from(jobEvents).where(eq(jobEvents.jobId, jobId)).get()?.n ?? 0;
    if (count <= MAX_JOB_EVENTS) return;
    this.db.run(
      sql`DELETE FROM job_events WHERE id IN (SELECT id FROM job_events WHERE job_id = ${jobId} ORDER BY id LIMIT ${count - MAX_JOB_EVENTS} OFFSET 1)`,
    );
  }

  /** Drops every other sample of a job, keeping its first and last. Returns how many are left. */
  private thinSamples(jobId: string): number {
    this.db.run(
      sql`DELETE FROM job_samples WHERE id IN (
        SELECT id FROM (
          SELECT id, row_number() OVER (ORDER BY at, id) AS n, count(*) OVER () AS c FROM job_samples WHERE job_id = ${jobId}
        ) WHERE n % 2 = 0 AND n < c
      )`,
    );
    return this.db.select({ n: sql<number>`count(*)` }).from(jobSamples).where(eq(jobSamples.jobId, jobId)).get()?.n ?? 0;
  }

  /** Removes the samples and history of jobs that ended more than a week ago. At most once an hour; sets no timer. */
  private prune(now = Date.now()): void {
    if (now - this.prunedAt < PRUNE_EVERY_MS) return;
    this.prunedAt = now;
    const ended = this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(isNotNull(jobs.finishedAt), lt(jobs.finishedAt, now - JOB_HISTORY_KEPT_MS)));
    this.db.delete(jobSamples).where(inArray(jobSamples.jobId, ended)).run();
    this.db.delete(jobEvents).where(inArray(jobEvents.jobId, ended)).run();
  }

  /** Resolves when nothing is running or queued to run now. Used by tests and shutdown. */
  whenIdle(timeoutMs = 30_000): Promise<void> {
    if (this.isIdle()) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      timer.unref();
      this.idleWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private isIdle(): boolean {
    if (this.running.size > 0 || this.settling > 0 || this.unrecorded.size > 0) return false;
    if (this.closing) return true;
    const waiting = this.db
      .select({ n: sql<number>`count(*)` })
      .from(jobs)
      .where(and(eq(jobs.state, "queued"), lte(jobs.runAfter, Date.now())))
      .get();
    return (waiting?.n ?? 0) === 0;
  }

  private require(id: string): JobRow {
    const job = this.get(id);
    if (!job) throw new AppError("not_found", "Job was not found.");
    return job;
  }

  private stop(id: string, reason: "paused" | "cancelled"): JobRow {
    const job = this.require(id);
    if (this.unrecorded.has(id)) {
      throw new AppError("conflict", "This job has just ended; how it ended is written down as soon as the database is free.");
    }
    if (["succeeded", "failed", "cancelled"].includes(job.state)) {
      if (reason === "cancelled" && job.state === "failed") {
        this.update(id, { state: "cancelled", finishedAt: Date.now() });
        return this.require(id);
      }
      throw new AppError("conflict", `This job has already ${job.state === "succeeded" ? "finished" : job.state}.`);
    }
    const active = this.running.get(id);
    if (active) {
      // The run loop writes the final state when the handler unwinds.
      active.controller.abort(reason satisfies StopReason);
    } else {
      this.update(id, {
        state: reason,
        finishedAt: reason === "cancelled" ? Date.now() : null,
      });
      if (reason === "cancelled") void this.settle(this.require(id));
      // What it was waiting for (memory, say) is no longer said of it.
      if (this.memoryWaits.has(id)) queueMicrotask(() => this.pump());
    }
    return this.require(id);
  }

  /**
   * Writes a change to a job and announces it. A change of state is also a step in its
   * history; `event` names a step that is more than that (a retry, a resume) or gives it words.
   */
  private update(
    id: string,
    patch: Partial<typeof jobs.$inferInsert>,
    event?: { kind: JobEventKind; message?: string | null },
  ): JobRow | undefined {
    // The change and its step in the history are written together or not at all, so that a write the database
    // refuses (busy) can simply be tried again. IMMEDIATE takes the write lock first: a deferred one that read
    // first could be refused at once, without waiting, when another connection had written meanwhile.
    const job = this.db.transaction(
      () => {
        const before = patch.state !== undefined ? this.get(id)?.state : undefined;
        this.db
          .update(jobs)
          .set({ ...patch, updatedAt: Date.now() })
          .where(eq(jobs.id, id))
          .run();
        const row = this.get(id);
        if (row && patch.state !== undefined && (event || before !== patch.state)) {
          this.note(id, event?.kind ?? "state", patch.state, event?.message ?? (patch.state === "failed" ? row.error : null));
        }
        return row;
      },
      { behavior: "immediate" },
    );
    if (job) {
      if (job.state === "running" && patch.progressCurrent !== undefined) this.recordPace(job);
      this.announce(job);
    }
    return job;
  }

  /**
   * Writes how each ended job ended, if the database lets it, and settles those written.
   * What it refuses (busy) stays in `unrecorded` and is tried again after a short wait, and
   * on every look at the queue. Returns the rows it wrote, for `execute` to settle in order.
   */
  private writeEnds(): JobRow[] {
    if (this.writingEnds || this.closed) return [];
    this.writingEnds = true;
    const written: JobRow[] = [];
    try {
      for (const [id, end] of [...this.unrecorded]) {
        try {
          if (end.quiet) {
            this.db.transaction(
              () => {
                this.db
                  .update(jobs)
                  .set({ ...end.patch, updatedAt: Date.now() })
                  .where(eq(jobs.id, id))
                  .run();
                this.note(id, end.event?.kind ?? "state", end.patch.state ?? "queued", end.event?.message ?? null);
              },
              { behavior: "immediate" },
            );
          } else {
            this.update(id, end.patch, end.event);
          }
        } catch (error) {
          end.failures += 1;
          if (end.failures === 1) {
            this.log.error({ job: id, err: error }, "the job runner could not record a job's end; it tries again until it can");
          }
          continue;
        }
        this.unrecorded.delete(id);
        if (end.failures > 0) this.log.info({ job: id, tries: end.failures + 1 }, "a job's end was recorded once the database was free");
        const row = this.get(id);
        if (row) written.push(row);
      }
    } finally {
      this.writingEnds = false;
    }
    if (this.unrecorded.size > 0) this.busy();
    return written;
  }

  /** Something could not be written because the database was busy: looks again shortly, writing ends and starting work. */
  private busy(): void {
    if (this.busyTimer || this.closed) return;
    this.busyRounds += 1;
    this.busyTimer = setTimeout(() => {
      this.busyTimer = undefined;
      for (const row of this.writeEnds()) void this.settleIfEnded(row);
      if (this.closing) this.wakeIfIdle();
      else this.pump();
    }, busyRetryMs(this.busyRounds));
    this.busyTimer.unref();
  }

  private async settleIfEnded(row: JobRow): Promise<void> {
    if (["succeeded", "failed", "cancelled"].includes(row.state)) await this.settle(row);
    else this.wakeIfIdle();
  }

  private announce(job: JobRow): void {
    this.events.publish({ type: "job.updated", id: job.id, data: this.toDto(job) });
  }

  /** A job as the API gives it, with its rate while it runs. */
  toDto(job: JobRow): JobDto {
    return toJobDto(job, job.state === "running" ? this.rateOf(job.id) : null);
  }

  /** The job's rate now, in what its progress counts each second; null when not running or not yet known. */
  rateOf(id: string): number | null {
    const points = this.paces.get(id);
    return points ? paceOf(points) : null;
  }

  private recordPace(job: JobRow): void {
    const points = this.paces.get(job.id);
    if (!points) return;
    const now = Date.now();
    const last = points[points.length - 1];
    // Counting something else, or counting again from the start: the rate starts afresh.
    if (last && (last.unit !== job.progressUnit || job.progressCurrent < last.current)) points.length = 0;
    if (last && last.at === now) points.pop();
    points.push({ at: now, current: job.progressCurrent, unit: job.progressUnit });
    while (points.length > 2 && now - points[0]!.at > RATE_WINDOW_MS) points.shift();
  }

  private pump(): void {
    if (!this.started || this.closing) return;
    // Ends the database refused before are written first: the work they free comes next.
    for (const row of this.writeEnds()) void this.settleIfEnded(row);
    try {
      this.pumpOnce();
      if (this.unrecorded.size === 0) this.busyRounds = 0;
    } catch (error) {
      // Called from timers and after every job: a write the database refuses here (busy) must not escape, and is
      // looked at again shortly.
      this.log.warn({ err: error }, "the job runner could not look at the queue; it looks again shortly");
      this.busy();
    }
  }

  private pumpOnce(): void {
    const now = Date.now();
    const waitingBefore = this.memoryWaits;
    this.memoryWaits = new Map();
    // What each queue would start now. Light work starts at once; heavy work is weighed below, across all queues together.
    const heavyNext: JobRow[] = [];
    for (const [queue, limit] of this.limits) {
      if (this.held && queue !== this.held.queue) continue;
      let active = 0;
      for (const run of this.running.values()) if (run.queue === queue) active += 1;
      const free = limit - active;
      if (free <= 0) continue;
      const next = this.db
        .select()
        .from(jobs)
        .where(and(eq(jobs.queue, queue), eq(jobs.state, "queued"), lte(jobs.runAfter, now)))
        .orderBy(asc(jobs.createdAt))
        .limit(free)
        .all();
      for (const job of next) {
        if (this.isHeavy(job)) heavyNext.push(job);
        else this.start1(job, false);
      }
    }
    // The heavy job that has waited longest for memory goes first, whatever its queue: a queue with a long line of
    // heavy work (three thousand PDFs) does not hold another's one job back until it drains. Then the rest in the
    // order they were queued.
    const since = (job: JobRow) => this.memoryWaitSince.get(job.id) ?? Number.POSITIVE_INFINITY;
    heavyNext.sort((a, b) => since(a) - since(b) || a.createdAt - b.createdAt);
    for (const job of heavyNext) {
      if (this.waitForMemory(job, now)) continue;
      this.start1(job, true);
    }
    // A job that was waiting and is no longer (paused, cancelled, or started) has nothing more to say about memory.
    for (const id of waitingBefore.keys()) if (!this.memoryWaits.has(id)) this.clearMemoryWait(id);
    for (const id of this.memoryWaitSince.keys()) if (!this.memoryWaits.has(id)) this.memoryWaitSince.delete(id);
    this.watchMemory();
    this.wakeAtNextDue(now);
    this.wakeIfIdle();
  }

  private start1(job: JobRow, heavy: boolean): void {
    // execute does not throw: what it cannot write it keeps and tries again. This is the last net.
    this.execute(job, heavy).catch((error) => this.log.error({ job: job.id, err: error }, "the job runner failed while running a job"));
  }

  /** Whether a job counts as heavy: its type is in the list, and its handler does not say this one is not. */
  private isHeavy(job: JobRow): boolean {
    if (!this.memory.heavy.has(job.type)) return false;
    const says = this.handlers.get(job.type)?.heavy;
    if (!says) return true;
    try {
      return says(job.payload as never);
    } catch {
      return true;
    }
  }

  /**
   * True when `job` (heavy) must wait: memory is low and another heavy job is running, or
   * one that has waited longer is starting first. It then stays queued, and its record says
   * why in words, until a job ends or memory is looked at again. With nothing heavy running,
   * the first heavy job always starts: nothing Outpost runs would free memory by waiting.
   * Heavy work outside Outpost (`addOutsideWork`) counts as running, first.
   */
  private waitForMemory(job: JobRow, now: number): boolean {
    const heavy = [...this.outsideHeavy(), ...[...this.running.values()].filter((run) => run.heavy)];
    if (heavy.length === 0) return false;
    const reading = this.memory.read();
    if (reading.free >= this.memory.low(reading)) return false;
    const first = `“${heavy[0]!.title}”`;
    const what = heavy.length === 1 ? `${first} is running` : `${first} and ${heavy.length - 1} more are running`;
    const words = `${MEMORY_WAIT_PREFIX}${what}, and only ${formatBytes(Math.max(0, reading.free))} is free. This starts when one of them ends or more is free.`;
    this.memoryWaits.set(job.id, words);
    if (!this.memoryWaitSince.has(job.id)) {
      this.memoryWaitSince.set(job.id, now);
      this.log.info({ job: job.id, type: job.type, free: reading.free }, "a heavy job waits for memory");
    }
    // Said in the record itself, so the list of tasks shows it, and said again when what is running has changed.
    if (job.progressMessage !== words) this.update(job.id, { progressMessage: words });
    return true;
  }

  private clearMemoryWait(id: string): void {
    const job = this.get(id);
    if (job && job.state !== "running" && job.progressMessage?.startsWith(MEMORY_WAIT_PREFIX)) this.update(id, { progressMessage: null });
  }

  /** While a job waits for memory, looks again now and then: memory comes back without any job ending. */
  private watchMemory(): void {
    if (this.memoryWaits.size === 0) {
      clearTimeout(this.memoryTimer);
      this.memoryTimer = undefined;
      return;
    }
    if (this.memoryTimer) return;
    this.memoryTimer = setTimeout(() => {
      this.memoryTimer = undefined;
      this.pump();
    }, this.memory.recheckMs);
    this.memoryTimer.unref();
  }

  /**
   * Nothing polls. Work is started when it is queued, resumed or released, when a slot
   * frees up and when the concurrency changes; the one thing left is a job told to wait
   * (a retry, or one a previous process left waiting), so the runner sets one timer for
   * the earliest of those and is otherwise asleep.
   */
  private wakeAtNextDue(now: number): void {
    const next = this.db
      .select({ at: sql<number | null>`min(${jobs.runAfter})` })
      .from(jobs)
      .where(and(eq(jobs.state, "queued"), gt(jobs.runAfter, now)))
      .get()?.at;
    if (this.timer && this.timer.at === next) return;
    if (this.timer) clearTimeout(this.timer.handle);
    this.timer = undefined;
    if (next == null) return;
    const handle = setTimeout(
      () => {
        this.timer = undefined;
        this.pump();
      },
      Math.min(next - now + 10, LONGEST_WAIT_MS),
    );
    handle.unref();
    this.timer = { at: next, handle };
  }

  private wakeIfIdle(): void {
    if (this.isIdle()) for (const waiter of this.idleWaiters.splice(0)) waiter();
  }

  private async execute(job: JobRow, heavy: boolean): Promise<void> {
    const handler = this.handlers.get(job.type);
    if (!handler) {
      this.unrecorded.set(job.id, {
        patch: { state: "failed", error: `No handler for "${job.type}".`, finishedAt: Date.now() },
        failures: 0,
      });
      for (const row of this.writeEnds()) await this.settleIfEnded(row);
      return;
    }
    const controller = new AbortController();
    this.running.set(job.id, { controller, queue: job.queue, type: job.type, title: job.title, heavy });
    this.paces.set(job.id, []);
    const attempt = job.attempts + 1;
    let started: JobRow | undefined;
    try {
      started = this.update(
        job.id,
        {
          state: "running",
          attempts: attempt,
          startedAt: job.startedAt ?? Date.now(),
          error: null,
          errorKind: null,
          ...(job.progressMessage?.startsWith(MEMORY_WAIT_PREFIX) ? { progressMessage: null } : {}),
        },
        { kind: "state", message: attempt > 1 ? `Attempt ${attempt} of ${job.maxAttempts}` : null },
      );
    } catch (error) {
      // Its start could not be written (the database busy): it has not started. It stays queued, its slot is let go,
      // and the queue is looked at again shortly.
      this.running.delete(job.id);
      this.paces.delete(job.id);
      this.log.warn({ job: job.id, err: error }, "a job could not be started, because the database was busy; it starts shortly");
      this.busy();
      return;
    }

    let lastWrite = 0;
    let pending: JobProgress | undefined;
    // Once the handler has returned or thrown, progress it still reports (a worker's last message, say) is
    // dropped: the row is settled, and the database may be closed by then.
    let ended = false;
    /** Whether writing progress has failed already, so that a busy database is logged once, not on every update. */
    let progressRefused = false;
    const progressFailed = (error: unknown) => {
      if (!progressRefused) this.log.warn({ job: job.id, err: error }, "a job's progress could not be written; it is written later");
      progressRefused = true;
    };

    // Progress now and then, for the rate over time and the time left: bounded however long the job runs.
    let samples = 0;
    try {
      samples = this.db.select({ n: sql<number>`count(*)` }).from(jobSamples).where(eq(jobSamples.jobId, job.id)).get()?.n ?? 0;
    } catch (error) {
      progressFailed(error);
    }
    let sampleEvery = SAMPLE_EVERY_MS;
    let lastSample = 0;
    let unit = started?.progressUnit ?? null;
    let stage: string | undefined;
    /** Only history: a sample the database refuses is left out, never a reason for the job to stop. */
    const sample = (row: JobRow, force: boolean) => {
      const now = Date.now();
      if (!force && now - lastSample < sampleEvery) return;
      lastSample = now;
      try {
        this.db
          .insert(jobSamples)
          .values({ jobId: job.id, at: now, current: row.progressCurrent, total: row.progressTotal, unit: row.progressUnit })
          .run();
        samples += 1;
        if (samples > MAX_JOB_SAMPLES) {
          samples = this.thinSamples(job.id);
          sampleEvery *= 2;
        }
      } catch (error) {
        progressFailed(error);
      }
    };
    if (started) sample(started, true);

    /** Never throws: progress the database refuses (busy) is kept and written with the next. */
    const flush = (force = false) => {
      if (!pending) {
        if (!force) return;
        let row: JobRow | undefined;
        try {
          row = this.get(job.id);
        } catch (error) {
          progressFailed(error);
        }
        if (row) sample(row, true);
        return;
      }
      const update = pending;
      const patch: Partial<typeof jobs.$inferInsert> = {};
      if (update.current !== undefined) patch.progressCurrent = Math.round(update.current);
      if (update.total !== undefined) patch.progressTotal = update.total === null ? null : Math.round(update.total);
      if (update.message !== undefined) patch.progressMessage = update.message;
      if (update.unit !== undefined) patch.progressUnit = update.unit;
      pending = undefined;
      lastWrite = Date.now();
      let row: JobRow | undefined;
      try {
        row = this.update(job.id, patch);
      } catch (error) {
        progressFailed(error);
        // Kept, under anything newer that arrives meanwhile, for the next write.
        pending = { ...update, ...(pending as JobProgress | undefined) };
        return;
      }
      if (!row) return;
      const newStage = update.stage !== undefined && update.stage !== stage ? update.stage : undefined;
      const newUnit = update.unit !== undefined && update.unit !== unit;
      if (update.unit !== undefined) unit = update.unit;
      if (newStage !== undefined) {
        stage = newStage;
        try {
          this.note(job.id, "stage", row.state, newStage);
        } catch (error) {
          progressFailed(error);
        }
      }
      sample(row, force || newStage !== undefined || newUnit);
    };

    const run: JobRun<never> = {
      job: started ?? job,
      payload: job.payload as never,
      signal: controller.signal,
      progress: (update) => {
        if (ended) return;
        pending = { ...pending, ...update };
        // Kept, not written, while a worker copies the last of the database's log (core/wal-checkpoint.ts): written
        // with the next once the server's writes go on. A job's end is written all the same.
        if (Date.now() - lastWrite >= PROGRESS_WRITE_INTERVAL_MS && !writesHeldBack()) flush();
      },
      log: this.log.child({ job: job.id, type: job.type }),
    };

    // How the job ended is decided by its handler alone. Writing it down is separate, and is tried until it is
    // written: a busy database never turns a success into a failure, nor leaves a job "running" that has ended.
    let end: JobEnd;
    try {
      const result = await handler.run(run);
      end = { patch: { state: "succeeded", result: result ?? null, finishedAt: Date.now(), interruptions: 0 }, failures: 0 };
    } catch (error) {
      end = this.endOf(job, attempt, controller.signal, error);
    }
    ended = true;
    flush(true);
    this.running.delete(job.id);
    this.paces.delete(job.id);
    this.unrecorded.set(job.id, end);
    try {
      for (const row of this.writeEnds()) await this.settleIfEnded(row);
    } finally {
      this.pump();
      // pump() does nothing during shutdown, but close() is waiting on exactly this.
      if (this.closing) this.wakeIfIdle();
    }
  }

  /** How a job whose handler threw ended: paused, cancelled, stopped for shutdown, to be tried again, or failed. */
  private endOf(job: JobRow, attempt: number, signal: AbortSignal, error: unknown): JobEnd {
    const reason = signal.aborted ? (signal.reason as StopReason) : undefined;
    if (reason === "paused") return { patch: { state: "paused", progressMessage: "Paused" }, failures: 0 };
    if (reason === "cancelled") {
      return {
        patch: { state: "cancelled", finishedAt: Date.now(), ...(error instanceof StoppedWithResult ? { result: error.result } : {}) },
        failures: 0,
      };
    }
    if (reason === "shutdown") {
      // Stopped in good order: the run did not fail and was not cut short by a crash, so it uses neither an attempt
      // nor an interruption. Queued for the next start (written quietly: the server is going down), which tells it
      // apart from a row still running, left by a process that died.
      return {
        patch: { state: "queued", attempts: Math.max(0, attempt - 1), progressMessage: "Resuming after restart" },
        event: { kind: "restarted" },
        quiet: true,
        failures: 0,
      };
    }
    const network = classifyNetworkError(error);
    const permanent = error instanceof PermanentJobError || error instanceof AppError;
    const kind =
      error instanceof PermanentJobError ? error.kind : network !== "other" ? network : error instanceof AppError ? error.code : "error";
    // A failed fetch is said in words a person can act on, not undici's "fetch failed".
    const said = networkSentence(error, "The site this needs") ?? messageOf(error);
    if (!permanent && attempt < job.maxAttempts) {
      const delay = retryDelayMs(attempt);
      // Where it failed, unless the network did: a fault of Outpost's own that a retry hides is otherwise never found.
      const where = network === "other" && error instanceof Error ? { stack: error.stack } : {};
      this.log.warn({ job: job.id, attempt, delay, err: messageOf(error), ...where }, "job failed, will retry");
      return {
        patch: {
          state: "queued",
          runAfter: Date.now() + delay,
          interruptions: 0,
          error: said,
          errorKind: kind,
          progressMessage: network === "offline" ? "Waiting for a connection" : "Waiting to retry",
        },
        event: { kind: "retry", message: said },
        failures: 0,
      };
    }
    this.log.error({ job: job.id, err: error }, "job failed");
    return { patch: { state: "failed", error: said, errorKind: kind, finishedAt: Date.now(), interruptions: 0 }, failures: 0 };
  }

  private async settle(job: JobRow): Promise<void> {
    try {
      this.prune();
    } catch (error) {
      // Only tidying: tried again within the hour.
      this.log.warn({ err: error }, "old jobs' history could not be pruned");
    }
    this.settling += 1;
    try {
      await this.handlers.get(job.type)?.onSettled?.(job);
    } catch (error) {
      this.log.error({ job: job.id, err: error }, "job onSettled failed");
    } finally {
      this.settling -= 1;
      this.wakeIfIdle();
    }
  }
}

export function toJobDto(job: JobRow, ratePerSecond: number | null = null) {
  return {
    id: job.id,
    type: job.type,
    queue: job.queue,
    state: job.state,
    title: job.title,
    subject: job.subject,
    progress: {
      current: job.progressCurrent,
      total: job.progressTotal,
      message: job.progressMessage,
      unit: job.progressUnit,
      ratePerSecond,
    },
    error: job.error,
    errorKind: job.errorKind,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    result: job.result,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    updatedAt: job.updatedAt,
  };
}

export interface JobDto extends ReturnType<typeof toJobDto> {}

/** One job's details as the API gives them. */
export function toJobDetail(queue: JobQueue, detail: ReturnType<JobQueue["detail"]>): JobDetail {
  return { ...detail, job: queue.toDto(detail.job) };
}
