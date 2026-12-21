/**
 * In-process event bus. The HTTP layer streams these to browsers (see modules/system)
 * so that progress and changes show up without polling.
 */
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import type { ServerEventType } from "@outpost/shared";

export interface AppEvent {
  /** Dotted topic, e.g. "job.updated", "download.updated", "storage.changed": one of the names both sides know. */
  type: ServerEventType;
  /** Identifier of the thing that changed, when there is one. */
  id?: string;
  data?: unknown;
}

/**
 * How many events are kept for a tab that was away. A tab lets go of its stream whenever
 * it is hidden and asks, when it is shown, for what it missed; while fewer than this many
 * things have happened since, it is told exactly those and fetches only what they name.
 */
export const EVENTS_KEPT = 1000;

/** Events that say how far something has got, twice a second: only the latest for each thing is worth keeping. */
const PROGRESS: ReadonlySet<ServerEventType> = new Set(["job.updated", "download.updated"]);

interface KeptEvent {
  seq: number;
  event: AppEvent;
}

/** An event as a stream is handed it: with the place in the run it was published at (`EventBus.cursor`). */
export interface PlacedEvent {
  cursor: string;
  event: AppEvent;
}

export class EventBus {
  private readonly emitter = new EventEmitter();
  /** Names this run of the server: a place in another run's events cannot be found in this one's. */
  private readonly run = randomBytes(4).toString("hex");
  private seq = 0;
  private kept: KeptEvent[] = [];
  /** The latest event no longer kept: a tab that last heard an earlier one cannot be told what it missed. */
  private droppedThrough = 0;

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  publish(event: AppEvent): void {
    this.seq += 1;
    // Progress of one job or download replaces what was kept of it: a long download is not all that is remembered.
    if (PROGRESS.has(event.type) && event.id !== undefined) {
      this.kept = this.kept.filter((kept) => kept.event.type !== event.type || kept.event.id !== event.id);
    }
    this.kept.push({ seq: this.seq, event });
    while (this.kept.length > EVENTS_KEPT) this.droppedThrough = (this.kept.shift() as KeptEvent).seq;
    this.emitter.emit("event", event, this.place(this.seq));
  }

  /** `cursor` is the event's place in this run, for a stream to give its listener (`since`). */
  subscribe(listener: (event: AppEvent, cursor: string) => void): () => void {
    this.emitter.on("event", listener);
    return () => this.emitter.off("event", listener);
  }

  /** The place of the latest event: what a listener that has heard everything so far would give to `since`. */
  get cursor(): string {
    return this.place(this.seq);
  }

  /**
   * What was published after the place a listener last heard, in order, or null when that
   * cannot be said: the place is from another run of the server, or more has happened since
   * than is kept. Of one job's or download's progress only the latest is given.
   */
  since(cursor: string): PlacedEvent[] | null {
    const [run, text, ...rest] = cursor.split("-");
    const seq = Number(text);
    if (run !== this.run || rest.length > 0 || !/^\d+$/.test(text ?? "") || seq > this.seq || seq < this.droppedThrough) return null;
    return this.kept.filter((kept) => kept.seq > seq).map((kept) => ({ cursor: this.place(kept.seq), event: kept.event }));
  }

  private place(seq: number): string {
    return `${this.run}-${seq}`;
  }
}
