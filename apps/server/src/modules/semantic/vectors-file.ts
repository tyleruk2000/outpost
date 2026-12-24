/**
 * Vectors in and out as files: an export of a model's vectors, the passages a faster computer is to
 * embed (scripts/build-vectors.mjs), and reading an export back in. Each is gzip-compressed JSON lines.
 */
import type { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import type Database from "better-sqlite3";
import { AppError, badRequest } from "../../core/errors.ts";
import { passageInput } from "./service.ts";
import { blobToVector, type VectorIndex } from "./vector-index.ts";

const EXPORT_FORMAT = "outpost-embeddings";
const PASSAGES_FORMAT = "outpost-passages";
/** The longest line an import may have: a vector of 8192 dimensions, in base64 and JSON, is about 44 000 characters. */
const MAX_IMPORT_LINE_CHARS = 1024 * 1024;

/**
 * Export: the first line describes the file; every other line is one vector keyed by the hash of the
 * passage text it was made from. Because the key is the text, the file fits any Outpost that holds the
 * same passages, whatever ids its database gave them.
 */
export function vectorsExport(sqlite: Database.Database, modelId: string): { fileName: string; lines: Generator<string> } {
  const model = sqlite.prepare("SELECT id, provider, model, dimensions FROM embedding_models WHERE id = ?").get(modelId) as
    | { id: string; provider: string; model: string; dimensions: number }
    | undefined;
  if (!model) throw new AppError("not_found", "There are no vectors for that model.");
  const rows = sqlite
    .prepare("SELECT content_hash AS h, vector AS v FROM embeddings WHERE model_id = ? GROUP BY content_hash")
    .iterate(modelId) as IterableIterator<{ h: string; v: Buffer }>;
  function* lines() {
    yield `${JSON.stringify({ format: EXPORT_FORMAT, version: 1, modelId: model!.id, provider: model!.provider, model: model!.model, dimensions: model!.dimensions, exportedAt: new Date().toISOString() })}\n`;
    for (const row of rows) yield `${JSON.stringify({ h: row.h, v: row.v.toString("base64") })}\n`;
  }
  const safeName = model.id.replace(/[^a-z0-9._-]+/gi, "_");
  return { fileName: `outpost-embeddings-${safeName}.jsonl.gz`, lines: lines() };
}

/** The passages that have no vector yet for a model (every passage with `all`), as the model would read them, keyed by their hash. */
export function passagesExport(sqlite: Database.Database, modelId: string, all: boolean): Generator<string> {
  const rows = sqlite
    .prepare(
      `SELECT c.content_hash AS h, c.title AS title, c.heading AS heading, c.text AS text
         FROM chunks c LEFT JOIN embeddings m ON m.chunk_id = c.id AND m.model_id = ?
         WHERE c.text <> '' AND (? OR m.chunk_id IS NULL OR m.content_hash <> c.content_hash)
         GROUP BY c.content_hash`,
    )
    .iterate(modelId, all ? 1 : 0) as IterableIterator<{ h: string; title: string; heading: string; text: string }>;
  const total = (
    sqlite
      .prepare(
        `SELECT count(DISTINCT c.content_hash) AS n FROM chunks c LEFT JOIN embeddings m ON m.chunk_id = c.id AND m.model_id = ?
           WHERE c.text <> '' AND (? OR m.chunk_id IS NULL OR m.content_hash <> c.content_hash)`,
      )
      .get(modelId, all ? 1 : 0) as { n: number }
  ).n;
  function* lines() {
    yield `${JSON.stringify({ format: PASSAGES_FORMAT, version: 1, modelId, passages: total, exportedAt: new Date().toISOString() })}\n`;
    for (const row of rows) yield `${JSON.stringify({ h: row.h, t: passageInput(row) })}\n`;
  }
  return lines();
}

/** Reads an embeddings export into the index: the vectors whose passages this Outpost holds and has none for yet. */
export async function readVectorsExport(sqlite: Database.Database, index: VectorIndex, body: Readable) {
  const gunzip = createGunzip();
  body.on("error", (error) => gunzip.destroy(error));
  body.pipe(gunzip);
  // Lines can be split across chunks, and a multi-byte character across two chunks.
  async function* readLines(): AsyncGenerator<string> {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of gunzip) {
      rest += decoder.decode(chunk as Buffer, { stream: true });
      let newline = rest.indexOf("\n");
      while (newline !== -1) {
        yield rest.slice(0, newline);
        rest = rest.slice(newline + 1);
        newline = rest.indexOf("\n");
      }
      // A real line is one vector, tens of kilobytes. Without a limit a small gzip file
      // that unpacks to one endless line would be held in memory and searched again
      // on every chunk.
      if (rest.length > MAX_IMPORT_LINE_CHARS) {
        throw badRequest("The file has a line far longer than any in an embeddings export, so it was not read.");
      }
    }
    rest += decoder.decode();
    if (rest) yield rest;
  }

  const findChunks = sqlite.prepare(
    "SELECT c.id AS chunkId FROM chunks c LEFT JOIN embeddings m ON m.chunk_id = c.id AND m.model_id = ? WHERE c.content_hash = ? AND m.chunk_id IS NULL",
  );
  let header: { modelId: string; provider: string; model: string; dimensions: number } | undefined;
  let vectors = 0;
  let applied = 0;
  let unmatched = 0;
  let batch: Array<{ chunkId: number; contentHash: string; vector: Float32Array }> = [];
  const flush = () => {
    if (batch.length && header) index.upsert(header.modelId, batch);
    batch = [];
  };
  try {
    for await (const line of readLines()) {
      if (!line.trim()) continue;
      const record = JSON.parse(line) as Record<string, unknown>;
      if (!header) {
        if (
          record.format !== EXPORT_FORMAT ||
          record.version !== 1 ||
          typeof record.modelId !== "string" ||
          typeof record.dimensions !== "number"
        ) {
          throw badRequest("That file is not an Outpost embeddings export.");
        }
        header = {
          modelId: record.modelId,
          provider: String(record.provider),
          model: String(record.model),
          dimensions: record.dimensions,
        };
        // Vectors of another size for a model already held would be compared with the ones there, and match nothing.
        const held = sqlite.prepare("SELECT dimensions FROM embedding_models WHERE id = ?").pluck().get(header.modelId) as
          | number
          | undefined;
        if (held !== undefined && held !== header.dimensions) {
          throw badRequest(
            `The file's vectors for “${header.modelId}” have ${header.dimensions} numbers each, but this Outpost already holds vectors of ${held} numbers for that model. Nothing was imported. Remove that model's vectors in Settings first, then import again.`,
          );
        }
        sqlite
          .prepare(
            "INSERT INTO embedding_models (id, provider, model, dimensions, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
          )
          .run(header.modelId, header.provider, header.model, header.dimensions, Date.now());
        continue;
      }
      if (typeof record.h !== "string" || typeof record.v !== "string") continue;
      const vector = blobToVector(Buffer.from(record.v, "base64"));
      if (vector.length !== header.dimensions) throw badRequest("The file contains a vector of the wrong size for its model.");
      vectors += 1;
      const targets = findChunks.all(header.modelId, record.h) as Array<{ chunkId: number }>;
      if (targets.length === 0) unmatched += 1;
      for (const target of targets) {
        batch.push({ chunkId: target.chunkId, contentHash: record.h, vector });
        applied += 1;
      }
      if (batch.length >= 500) flush();
    }
    flush();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw badRequest(`The file could not be read: ${error instanceof Error ? error.message : error}`);
  }
  if (!header) throw badRequest("That file is empty.");
  return { modelId: header.modelId, vectorsInFile: vectors, passagesUpdated: applied, vectorsWithoutPassage: unmatched };
}
