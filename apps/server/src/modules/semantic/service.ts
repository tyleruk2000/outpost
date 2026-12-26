/**
 * The service behind search by meaning: which model is in use, the job that builds its index,
 * keeping the index up to date as passages change, and the search source that asks it. index.ts
 * wires these to the jobs, the search index and the settings, and holds the routes; see there for
 * how search by meaning is switched on and built.
 */
import { type SemanticStatus, secondsLeft } from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { yieldToEventLoop } from "../../core/event-loop.ts";
import { type JobDto, type JobHandler, PermanentJobError, toJobDto } from "../../core/jobs.ts";
import type { SearchResult, SearchSource } from "../search/service.ts";
import type { Settings } from "../settings/service.ts";
import { type BuiltInEmbedder, type BuiltInOptions, createBuiltInEmbedder } from "./built-in.ts";
import { BUILT_IN_MODEL } from "./built-in-model.ts";
import { type EmbeddingProvider, providerFromSettings } from "./providers.ts";
import { createFlatVectorIndex, type VectorIndex } from "./vector-index.ts";

export interface SemanticService {
  status(fresh?: boolean): Promise<SemanticStatus>;
  /**
   * Starts or continues the index build for the current model, unless one is already
   * waiting or running. Pass false when nobody asked: then nothing happens while search
   * by meaning is switched off and has never been built, or after a person paused or
   * stopped a build.
   */
  requestIndexing(byPerson?: boolean): void;
  /** Resolves when a build that switching on (or changing the model) set going has been started or given up on. For tests. */
  settled(): Promise<void>;
  index: VectorIndex;
  /** The provider semantic search is using now, if one is configured. */
  provider(): EmbeddingProvider | undefined;
  /** Test seam: replace the provider that settings would select. */
  overrideProvider(provider: EmbeddingProvider | undefined): void;
  /** Test seam: make the built-in provider afresh, for example looking for its model somewhere else. */
  replaceBuiltIn(options: BuiltInOptions): Promise<void>;
}

/** What the model reads for a passage: its title and heading with it, since short passages mean little without them. */
export function passageInput(passage: { title: string; heading: string; text: string }): string {
  return [passage.title, passage.heading, passage.text].filter(Boolean).join("\n");
}

/** What index.ts wires up besides the service: the index build's job, the search source, and what the routes ask. */
export interface SemanticParts {
  service: SemanticService;
  index: VectorIndex;
  indexJob: JobHandler<{ modelId: string }>;
  source: SearchSource;
  /** Ends the built-in model's worker thread. */
  closeBuiltIn(): Promise<void>;
  /** New or changed passages: their vectors are made a little later. */
  chunksChanged(): void;
  /** Stops waiting to bring the index up to date. */
  stopWaiting(): void;
  settingsChanged(all: Settings): void;
  status(fresh?: boolean): Promise<SemanticStatus>;
  requestIndexing(byPerson?: boolean): void;
  currentProvider(): EmbeddingProvider | undefined;
  chosenProvider(): EmbeddingProvider | undefined;
  checkProvider(provider: EmbeddingProvider, maxAgeMs?: number): ReturnType<EmbeddingProvider["check"]>;
  builtIn(): BuiltInEmbedder;
}

export function createSemanticService(ctx: AppContext): SemanticParts {
  const { sqlite, jobs } = ctx;
  const { settings, search } = ctx.services;
  const index = createFlatVectorIndex(sqlite);
  // One built-in embedder for the server: it owns the worker thread the model runs in.
  let builtIn: BuiltInEmbedder = createBuiltInEmbedder();

  let override: EmbeddingProvider | undefined | null = null;
  let cached: { key: string; provider: EmbeddingProvider | undefined } | undefined;
  let health: { modelId: string; at: number; result: Awaited<ReturnType<EmbeddingProvider["check"]>> } | undefined;

  /** What the settings choose between: a change to any of these is a change of model, or of whether one is used. */
  const choiceOf = (all: ReturnType<typeof settings.all>) =>
    `${all["search.semantic.provider"]}|${all["search.semantic.model"]}|${all["search.semantic.endpoint"]}`;

  /** The provider the settings name, whether or not search by meaning is switched on. */
  function chosenProvider(): EmbeddingProvider | undefined {
    const all = settings.all();
    const key = choiceOf(all);
    if (cached?.key !== key)
      cached = { key, provider: providerFromSettings(all, builtIn, { allowRemote: ctx.config.allowRemoteModelServer }) };
    return cached.provider;
  }

  function currentProvider(): EmbeddingProvider | undefined {
    if (override !== null) return override;
    if (!settings.get("search.semantic.enabled")) return undefined;
    return chosenProvider();
  }

  async function checkProvider(provider: EmbeddingProvider, maxAgeMs = 60_000) {
    if (health && health.modelId === provider.modelId && Date.now() - health.at < maxAgeMs) return health.result;
    const result = await provider.check();
    health = { modelId: provider.modelId, at: Date.now(), result };
    if (result.ok) rememberModel(provider, result.dimensions);
    return result;
  }

  function rememberModel(provider: EmbeddingProvider, dimensions: number): void {
    sqlite
      .prepare(
        "INSERT INTO embedding_models (id, provider, model, dimensions, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET dimensions = excluded.dimensions",
      )
      .run(provider.modelId, provider.provider, provider.model, dimensions, Date.now());
  }

  const countChunks = () => (sqlite.prepare("SELECT count(*) AS n FROM chunks WHERE text <> ''").get() as { n: number }).n;
  const buildsUnderWay = () => jobs.list({ states: ["queued", "running"], types: ["semantic.index"] });
  const isIndexing = () => buildsUnderWay().length > 0;
  /** Passages for a model with no vector, or whose text changed since it was made: what an index build has left to read. */
  const unreadCount = () =>
    sqlite.prepare(
      `SELECT count(*) AS n FROM chunks c LEFT JOIN embeddings m ON m.chunk_id = c.id AND m.model_id = ?
     WHERE c.text <> '' AND (m.chunk_id IS NULL OR m.content_hash <> c.content_hash)`,
    );
  /** Where the running build stood when it last started, to judge its speed by. */
  let pace: { modelId: string; first: { at: number; done: number }; done: number; total: number } | undefined;

  // ── Index build ──
  const indexJob: JobHandler<{ modelId: string }> = {
    queue: "index",
    access: "anyone",
    async run({ payload, signal, progress }) {
      const provider = currentProvider();
      if (!provider || provider.modelId !== payload.modelId) {
        throw new PermanentJobError("The search model changed before this index build started. Start it again from Settings.");
      }
      const check = await checkProvider(provider, 0);
      if (!check.ok) throw new PermanentJobError(check.reason);

      const batchSize = settings.get("search.semantic.batchSize");
      // Passages for this model that have no vector, or whose text changed since.
      const missing = sqlite.prepare(
        `SELECT c.id AS chunkId, c.title AS title, c.heading AS heading, c.text AS text, c.content_hash AS contentHash
         FROM chunks c
         LEFT JOIN embeddings m ON m.chunk_id = c.id AND m.model_id = ?
         WHERE c.text <> '' AND (m.chunk_id IS NULL OR m.content_hash <> c.content_hash)
         ORDER BY c.id LIMIT ?`,
      );
      const total = (
        sqlite
          .prepare(
            `SELECT count(*) AS n FROM chunks c LEFT JOIN embeddings m ON m.chunk_id = c.id AND m.model_id = ?
             WHERE c.text <> '' AND (m.chunk_id IS NULL OR m.content_hash <> c.content_hash)`,
          )
          .get(provider.modelId) as { n: number }
      ).n;
      let done = 0;
      progress({ current: 0, total, message: "Reading passages", unit: "passages" });
      pace = { modelId: provider.modelId, first: { at: Date.now(), done: 0 }, done: 0, total };
      for (;;) {
        signal.throwIfAborted();
        const rows = missing.all(provider.modelId, batchSize) as Array<{
          chunkId: number;
          title: string;
          heading: string;
          text: string;
          contentHash: string;
        }>;
        if (rows.length === 0) break;
        const inputs = rows.map(passageInput);
        const vectors = await provider.embed(inputs, "passage", signal);
        index.upsert(
          provider.modelId,
          rows.map((row, position) => ({ chunkId: row.chunkId, contentHash: row.contentHash, vector: vectors[position]! })),
        );
        done += rows.length;
        pace.done = done;
        pace.total = Math.max(total, done);
        progress({ current: done, total: Math.max(total, done), message: `${done} of ${Math.max(total, done)} passages` });
        // Give requests a turn between batches.
        await yieldToEventLoop();
      }
      ctx.events.publish({ type: "semantic.changed" });
      return { embedded: done, modelId: provider.modelId };
    },
  };

  /**
   * Starts or continues the build for the current model. `byPerson` is false when the
   * library changed and Outpost is keeping the index up to date by itself. Switching
   * search by meaning on is what asks for that, so it happens whenever the switch is on
   * (or an index exists already), except that it never undoes a person's pausing or
   * stopping a build, and does not start one for a model that has just said it cannot run.
   */
  function requestIndexing(byPerson = true): void {
    const provider = currentProvider();
    if (!provider || isIndexing()) return;
    // Nothing can be written while space is being reclaimed: asked by itself, it asks again later.
    // Asked by a timer, which can fire while a slow start is still registering modules, before `database` has.
    if (!byPerson && "database" in ctx.services && ctx.services.database.busy()) {
      laterIndexing();
      return;
    }
    const subject = `semantic:${provider.modelId}`;
    const last = jobs.findBySubject(subject).at(-1);
    if (!byPerson) {
      const asked = settings.get("search.semantic.enabled") || last !== undefined || index.has(provider.modelId);
      if (!asked || last?.state === "paused" || last?.state === "cancelled") return;
      if (health && health.modelId === provider.modelId && !health.result.ok && Date.now() - health.at < 60_000) return;
    }
    if (last?.state === "paused") {
      jobs.resume(last.id);
      return;
    }
    jobs.enqueue("semantic.index", { modelId: provider.modelId }, { title: "Build semantic search index", subject, maxAttempts: 3 });
  }

  /**
   * What switching on, or choosing another model while on, sets going: the model is
   * asked whether it can run, and if it can the index is built without anyone pressing
   * anything more. A model that cannot run starts nothing; the status says why.
   */
  let starting: Promise<void> = Promise.resolve();
  function startByItself(): void {
    starting = starting
      .then(async () => {
        const provider = currentProvider();
        if (!provider) return;
        const check = await checkProvider(provider, 0);
        // The settings may have changed again while the model was being asked.
        if (check.ok && currentProvider() === provider) requestIndexing(true);
      })
      .catch((error) => ctx.log.warn({ err: error }, "search by meaning could not start its index build"))
      .finally(() => ctx.events.publish({ type: "semantic.changed" }));
  }

  /** Pauses a build that is for a model no longer in use, or for any model once search by meaning is off. What it built is kept. */
  function pauseBuildsNotWanted(): void {
    const wanted = currentProvider()?.modelId;
    for (const job of buildsUnderWay()) {
      if (job.subject !== `semantic:${wanted}`) jobs.pause(job.id);
    }
  }

  // New or changed passages get vectors without anyone asking, a little after the
  // burst of indexing that produced them has settled.
  let debounce: NodeJS.Timeout | undefined;
  function laterIndexing(): void {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      try {
        requestIndexing(false);
      } catch (error) {
        ctx.log.warn({ err: error }, "the semantic index could not be brought up to date");
      }
    }, 5_000);
    debounce.unref();
  }
  function chunksChanged() {
    if (!currentProvider()) return;
    laterIndexing();
  }

  // ── Search source ──
  // A question's vector, kept for the next time it is asked: the quick search and the search
  // screen ask the same words one after the other, and the model takes tens of milliseconds a time.
  // Kept per household: a question another household asked would otherwise come back sooner, and so be told.
  const queryVectors = new Map<string, Float32Array>();
  async function queryVector(provider: { modelId: string; embed: EmbeddingProvider["embed"] }, q: string, signal?: AbortSignal) {
    const key = `${ctx.services.households.currentId()}\n${provider.modelId}\n${q}`;
    const kept = queryVectors.get(key);
    if (kept) {
      queryVectors.delete(key);
      queryVectors.set(key, kept);
      return kept;
    }
    const [vector] = await provider.embed([q], "query", signal);
    queryVectors.set(key, vector!);
    if (queryVectors.size > 200) queryVectors.delete(queryVectors.keys().next().value!);
    return vector!;
  }

  const source: SearchSource = {
    id: "semantic",
    layer: "semantic",
    isAvailable: () => {
      const provider = currentProvider();
      return Boolean(provider && index.has(provider.modelId));
    },
    weight: () => settings.get("search.hybrid.semanticWeight"),
    modelId: () => currentProvider()?.modelId ?? null,
    reading: () => {
      const provider = currentProvider();
      if (!provider) return null;
      const underWay = isIndexing();
      // A build that finished leaves nothing unread; one paused, failed or cancelled may.
      if (!underWay && (latestBuild(provider.modelId)?.state ?? "succeeded") === "succeeded") return null;
      // Counted as the build counts what it has to read: a vector of text since changed is not read.
      const unread = (unreadCount().get(provider.modelId) as { n: number }).n;
      if (unread === 0) return null;
      const total = countChunks();
      return { done: Math.max(0, total - unread), total, underWay };
    },
    async searchPassages({ q, kinds, limit, within, exclude, signal }) {
      const provider = currentProvider();
      if (!provider) return [];
      const vector = await queryVector(provider, q, signal);
      return index
        .query(provider.modelId, vector, limit, kinds, within, exclude)
        .map((hit) => ({ chunkId: hit.chunkId, similarity: hit.score }));
    },
    async search({ q, kinds, limit, exclude, signal }) {
      const provider = currentProvider();
      if (!provider) return [];
      const vector = await queryVector(provider, q, signal);
      // Several passages can belong to one entity; fetch extra so `limit` entities survive grouping.
      const hits = index.query(provider.modelId, vector, limit * 4, kinds, undefined, exclude);
      const records = new Map(search.getChunks(hits.map((hit) => hit.chunkId)).map((record) => [record.chunkId, record]));
      const byEntity = new Map<string, SearchResult>();
      for (const hit of hits) {
        const record = records.get(hit.chunkId);
        if (!record) continue;
        const key = `${record.kind}:${record.entityId}`;
        let result = byEntity.get(key);
        if (!result) {
          if (byEntity.size >= limit) continue;
          result = {
            kind: record.kind,
            entityId: record.entityId,
            title: record.title,
            titleSegments: [{ text: record.title, hit: false }],
            subtitle: null,
            collection: record.collection,
            url: record.page === null ? record.url : `${record.url}${record.url.includes("?") ? "&" : "?"}page=${record.page}`,
            tags: [],
            score: Math.max(0, hit.score),
            passages: [],
            sources: ["semantic"],
          };
          byEntity.set(key, result);
        }
        if (result.passages.length < 2) {
          const excerpt = record.text.length > 320 ? `${record.text.slice(0, 320).trimEnd()}…` : record.text;
          result.passages.push({
            chunkId: record.chunkId,
            segments: [{ text: excerpt, hit: false }],
            page: record.page,
            heading: record.heading || null,
          });
        }
      }
      return [...byEntity.values()];
    },
  };

  /** `fresh` asks the provider again now, instead of trusting an answer from the last minute. */
  async function status(fresh = false): Promise<SemanticStatus> {
    const all = settings.all();
    const provider = currentProvider();
    const check = provider ? await checkProvider(provider, fresh ? 0 : undefined) : undefined;
    const indexing = isIndexing();
    const chosen = provider ?? chosenProvider();
    const models = sqlite
      .prepare(
        `SELECT em.id AS modelId, em.dimensions AS dimensions, count(m.chunk_id) AS vectors
         FROM embedding_models em LEFT JOIN embeddings m ON m.model_id = em.id GROUP BY em.id`,
      )
      .all() as Array<{ modelId: string; dimensions: number; vectors: number }>;
    return {
      enabled: all["search.semantic.enabled"],
      provider: all["search.semantic.provider"],
      model: all["search.semantic.model"],
      modelId: provider?.modelId ?? null,
      ready: Boolean(check?.ok),
      reason: !all["search.semantic.enabled"]
        ? "Semantic search is turned off."
        : !provider
          ? all["search.semantic.provider"] === "openai-compatible"
            ? "Give the name of the model your embedding server offers."
            : "Choose where the model runs: built in, or a local embedding server."
          : check && !check.ok
            ? check.reason
            : null,
      dimensions: check?.ok ? check.dimensions : null,
      totalChunks: countChunks(),
      embeddedChunks: provider ? index.count(provider.modelId) : 0,
      otherModels: models.filter((model) => model.modelId !== provider?.modelId && model.vectors > 0),
      indexing,
      build: provider ? latestBuild(provider.modelId) : null,
      secondsLeft:
        indexing && provider && pace?.modelId === provider.modelId
          ? secondsLeft(pace.first, { at: Date.now(), done: pace.done }, pace.total)
          : null,
      keptChunks: chosen ? index.count(chosen.modelId) : 0,
      builtIn: describeBuiltIn(),
    };
  }

  /** The newest index build for a model. Builds are found by their subject, which names the model. */
  function latestBuild(modelId: string): JobDto | null {
    const build = jobs.findBySubject(`semantic:${modelId}`).at(-1);
    return build ? toJobDto(build) : null;
  }

  function describeBuiltIn(): SemanticStatus["builtIn"] {
    const found = builtIn.installation();
    return {
      installed: found.installed,
      reason: found.installed ? null : found.reason,
      name: BUILT_IN_MODEL.name,
      licence: BUILT_IN_MODEL.licence,
      madeBy: BUILT_IN_MODEL.madeBy,
      languages: BUILT_IN_MODEL.languages,
      dimensions: BUILT_IN_MODEL.dimensions,
      bytes: Object.values(BUILT_IN_MODEL.files).reduce((sum, file) => sum + file.bytes, 0),
      threads: builtIn.threads,
    };
  }

  const service: SemanticService = {
    status,
    requestIndexing,
    index,
    provider: currentProvider,
    settled: () => starting,
    overrideProvider(provider) {
      override = provider === undefined ? undefined : provider;
      health = undefined;
    },
    async replaceBuiltIn(options) {
      await builtIn.close();
      builtIn = createBuiltInEmbedder(options);
      cached = undefined;
      health = undefined;
    },
  };

  // The health check result depends on settings; forget it when they change. And a
  // change that switches search by meaning on, or names another model while it is on,
  // is a person asking for an index: the build starts without a second press. Other
  // settings changing (they all arrive here) start nothing.
  const stateOf = (all: ReturnType<typeof settings.all>) => (all["search.semantic.enabled"] ? choiceOf(all) : null);
  let before = stateOf(settings.all());
  function settingsChanged(all: Settings) {
    health = undefined;
    const now = stateOf(all);
    if (now === before) return;
    before = now;
    pauseBuildsNotWanted();
    if (now !== null) startByItself();
    else ctx.events.publish({ type: "semantic.changed" });
  }

  return {
    service,
    index,
    indexJob,
    source,
    closeBuiltIn: () => builtIn.close(),
    chunksChanged,
    stopWaiting: () => {
      if (debounce) clearTimeout(debounce);
    },
    settingsChanged,
    status,
    requestIndexing,
    currentProvider,
    chosenProvider,
    checkProvider,
    builtIn: () => builtIn,
  };
}
