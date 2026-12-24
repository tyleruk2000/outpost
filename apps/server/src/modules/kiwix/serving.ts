/**
 * Whether kiwix-serve serves what it was given: which installed archives its catalogue leaves out, and asking it to
 * load its library again when it does.
 */
import type { AppContext } from "../../core/context.ts";
import type { CollectionRow } from "../collections/service.ts";
import { touchLibrary } from "./library.ts";
import type { KiwixConnection } from "./server.ts";
import { type KiwixState, zimOf } from "./state.ts";
import { servingTimings } from "./tuning.ts";

export interface ServingOptions {
  connection: KiwixConnection;
  state: KiwixState;
  upstream: (pathAndQuery: string, init?: RequestInit) => Promise<Response>;
  zimCollections: () => CollectionRow[];
  servable: (row: CollectionRow) => boolean;
}

export interface Serving {
  /** The installed archives kiwix-serve leaves out of its catalogue (collection ids). */
  notServed(up: boolean): Promise<Set<string>>;
  /** The library file changed: kiwix-serve gets time to load it, then is held to it. */
  libraryWritten(check?: boolean): void;
  /** What a person is told to restart when kiwix-serve will not serve what it was given. */
  restartAdvice(): string;
  notServingProblem(count: number): string;
  /** The server is stopping: no further look is waited for. */
  stop(): void;
}

export function createServing(ctx: AppContext, options: ServingOptions): Serving {
  const { config, log } = ctx;
  const { connection, state, upstream, zimCollections, servable } = options;

  // ── Whether kiwix-serve serves what it was given ──
  // Answering is not serving. On a Raspberry Pi kiwix-serve answered for five days with an
  // empty catalogue while its library file listed 37 archives: it had loaded a library written
  // without them and missed the one written with them again 65 ms later (library.ts). So an
  // installed archive is ready only if kiwix-serve's catalogue holds it, and when it does not,
  // kiwix-serve is asked to load its library again: a kiwix-serve Outpost runs is sent SIGHUP,
  // and the library file is dated later, which a kiwix-serve in another container
  // (`--monitorLibrary`) takes for a new one. Nothing else about it is Outpost's to change.
  let libraryWrittenAt = Date.now();
  let catalogue: { at: number; ids: Set<string> | undefined } = { at: 0, ids: undefined };
  let asking: Promise<Set<string> | undefined> | undefined;
  /** Installed archives kiwix-serve was last found leaving out (collection ids). */
  let left = new Set<string>();
  let askedAt = 0;
  let asked = 0;
  let checkTimer: NodeJS.Timeout | undefined;
  let checksLeft = 0;

  /** The book ids in kiwix-serve's catalogue; undefined when it cannot say (not kiwix-serve 3, or not answering). */
  function catalogueIds(): Promise<Set<string> | undefined> {
    if (catalogue.at > 0 && Date.now() - catalogue.at < servingTimings.catalogueFreshMs) return Promise.resolve(catalogue.ids);
    asking ??= (async () => {
      let ids: Set<string> | undefined;
      try {
        const response = await upstream(`catalog/v2/entries?count=${zimCollections().length + 100}`);
        if (!response.ok) await response.body?.cancel();
        const text = response.ok ? await response.text() : "";
        if (/<feed[\s>]/.test(text))
          ids = new Set([...text.matchAll(/<id>\s*urn:uuid:([0-9a-f-]{36})\s*<\/id>/gi)].map((m) => m[1]!.toLowerCase()));
      } catch {
        ids = undefined;
      }
      catalogue = { at: Date.now(), ids };
      return ids;
    })().finally(() => {
      asking = undefined;
    });
    return asking;
  }

  /**
   * The installed archives kiwix-serve leaves out of its catalogue. An archive in a library
   * file just written is given `reloadGraceMs` to appear; one already found missing is not.
   */
  async function notServed(up: boolean): Promise<Set<string>> {
    if (!up) return new Set();
    const ids = await catalogueIds();
    const settled = Date.now() - libraryWrittenAt >= servingTimings.reloadGraceMs;
    const missing = new Set(
      ids
        ? zimCollections()
            .filter((row) => servable(row) && !ids.has(zimOf(row)!.uuid.toLowerCase()) && (settled || left.has(row.id)))
            .map((row) => row.id)
        : [],
    );
    const changed = missing.size !== left.size || [...missing].some((id) => !left.has(id));
    left = missing;
    if (missing.size > 0) void askToReload(missing.size);
    else asked = 0;
    // Open screens ask again (the reader turns from "cannot be read" to the page by itself).
    if (changed) ctx.events.publish({ type: "collections.changed" });
    return missing;
  }

  async function askToReload(count: number): Promise<void> {
    if (Date.now() - askedAt < servingTimings.reloadEveryMs * 2 ** Math.min(asked, 5)) return;
    askedAt = Date.now();
    asked += 1;
    log.warn({ archives: count, attempt: asked }, "kiwix-serve is not serving installed archives; asking it to load its library again");
    connection.reload();
    await touchLibrary(config.kiwix.libraryPath).catch((error) => log.warn({ err: error }, "could not touch the kiwix library file"));
    libraryWritten(false);
  }

  /** The library file changed: kiwix-serve gets time to load it, then is held to it. */
  function libraryWritten(check = true): void {
    libraryWrittenAt = Date.now();
    catalogue = { at: 0, ids: undefined };
    if (check) checksLeft = 4;
    checkSoon();
  }

  /** Looks a little after a library write, and again while archives are missing, a few times; not otherwise. */
  function checkSoon(): void {
    if (state.closed || checksLeft <= 0) return;
    clearTimeout(checkTimer);
    checkTimer = setTimeout(() => {
      checksLeft -= 1;
      void connection
        .isUp()
        .then((up) => notServed(up))
        .then((missing) => {
          if (missing.size > 0) checkSoon();
        })
        .catch((error) => log.warn({ err: error }, "could not ask kiwix-serve what it serves"));
    }, servingTimings.reloadGraceMs + 2_000);
    checkTimer.unref();
  }

  const restartAdvice = () =>
    connection.mode === "managed" ? "restart Outpost." : "restart Kiwix (with Docker Compose: docker compose restart kiwix).";
  const notServingProblem = (count: number) =>
    `Kiwix is running but is not serving ${count} installed collection${count === 1 ? "" : "s"}. Outpost has asked it to load its library again; if this lasts, ${restartAdvice()}`;

  return { notServed, libraryWritten, restartAdvice, notServingProblem, stop: () => clearTimeout(checkTimer) };
}
