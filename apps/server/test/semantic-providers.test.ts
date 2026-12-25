import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { demoProvider, openAiCompatibleProvider, providerFromSettings } from "../src/modules/semantic/providers.ts";
import type { Settings } from "../src/modules/settings/service.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A local server that speaks the OpenAI embeddings format, as Ollama and llama.cpp do. */
async function embeddingServer(options: { fail?: boolean } = {}) {
  const calls: Array<{ model: string; input: string[] }> = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      if (request.url !== "/v1/embeddings" || options.fail) {
        response.statusCode = options.fail ? 500 : 404;
        return response.end("model not loaded");
      }
      const parsed = JSON.parse(body) as { model: string; input: string[] };
      calls.push(parsed);
      // Deliberately returned out of order and un-normalised: the provider must cope.
      const data = parsed.input
        .map((text, index) => ({ index, embedding: [text.includes("water") ? 3 : 0, text.includes("rope") ? 4 : 0, 1] }))
        .reverse();
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ data }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, calls };
}

/** A local server that answers every request with the same body, sent in pieces, and counts what it sent. */
async function answeringWith(status: number, body: () => Iterable<string>) {
  let sent = 0;
  const server = http.createServer((request, response) => {
    request.resume();
    request.on("end", async () => {
      response.statusCode = status;
      response.setHeader("Content-Type", "application/json");
      for (const piece of body()) {
        if (response.destroyed) break;
        sent += piece.length;
        if (!response.write(piece)) await new Promise((resolve) => response.once("drain", resolve).once("close", resolve));
      }
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, sent: () => sent };
}

describe("embedding providers", () => {
  it("reads no more of an answer than the vectors asked for could take, and says so", async () => {
    // 300 MB of one vector's worth of numbers: what was measured to take 700 MB of memory.
    const huge = await answeringWith(200, function* () {
      yield '{"data":[{"index":0,"embedding":[';
      for (let piece = 0; piece < 300; piece += 1) yield `${"0.125,".repeat(174_762)}`;
      yield "1]}]}";
    });
    const provider = openAiCompatibleProvider(huge.endpoint, "nomic-embed-text");
    const checked = await provider.check();
    expect(checked.ok === false && checked.reason).toMatch(/answer was larger than/);
    expect(huge.sent()).toBeLessThan(100_000_000);

    const failing = await answeringWith(500, function* () {
      for (let piece = 0; piece < 300; piece += 1) yield "x".repeat(1_048_576);
    });
    await expect(openAiCompatibleProvider(failing.endpoint, "nomic-embed-text").embed(["boil water"], "passage")).rejects.toThrow(
      /answered 500/,
    );
    expect(failing.sent()).toBeLessThan(100_000_000);
  });

  it("refuses vectors that are not all lists of numbers of one length", async () => {
    for (const data of [
      [
        { index: 0, embedding: [1, "two", 3] },
        { index: 1, embedding: [1, 2, 3] },
      ],
      [
        { index: 0, embedding: [1, 2, 3] },
        { index: 1, embedding: [1, 2] },
      ],
      [
        { index: 0, embedding: [] },
        { index: 1, embedding: [] },
      ],
      [
        { index: 0, embedding: "1,2,3" },
        { index: 1, embedding: [1, 2, 3] },
      ],
    ]) {
      const server = await answeringWith(200, () => [JSON.stringify({ data })]);
      await expect(openAiCompatibleProvider(server.endpoint, "m").embed(["a", "b"], "passage")).rejects.toThrow(/unexpected response/);
    }
  });

  it("talks to a local OpenAI-compatible server and normalises what comes back", async () => {
    const server = await embeddingServer();
    const provider = openAiCompatibleProvider(`${server.endpoint}/`, "nomic-embed-text");
    expect(provider.modelId).toBe("openai-compatible:nomic-embed-text");
    expect(await provider.check()).toEqual({ ok: true, dimensions: 3 });
    const [water, rope] = await provider.embed(["boil water", "coil the rope"], "passage");
    expect(server.calls.at(-1)).toEqual({ model: "nomic-embed-text", input: ["boil water", "coil the rope"] });
    // Order follows the input, and each vector has length 1.
    expect(water![0]).toBeGreaterThan(0.9);
    expect(rope![1]).toBeGreaterThan(0.9);
    for (const vector of [water!, rope!]) expect(Math.hypot(...vector)).toBeCloseTo(1, 5);
  });

  it("reads an address with no path as the server's /v1, as the model server's address is read", async () => {
    const server = await embeddingServer();
    const settings = {
      "search.semantic.provider": "openai-compatible",
      "search.semantic.model": "nomic-embed-text",
      "search.semantic.endpoint": server.endpoint.replace(/\/v1$/, ""),
    } as Settings;
    const provider = providerFromSettings(settings, demoProvider())!;
    expect(await provider.check()).toEqual({ ok: true, dimensions: 3 });
  });

  it("will not send passages to an embedding server on the internet unless that was allowed at start-up", async () => {
    const settings = { "search.semantic.provider": "openai-compatible", "search.semantic.model": "nomic-embed-text" } as Settings;
    const builtIn = demoProvider();
    // 203.0.113.0/24 is set aside for documentation; nothing is ever sent to it here.
    const refused = providerFromSettings({ ...settings, "search.semantic.endpoint": "http://203.0.113.9:11434/v1" }, builtIn)!;
    const checked = await refused.check();
    expect(checked.ok === false && checked.reason).toMatch(/on the internet.*OUTPOST_ALLOW_REMOTE_MODEL_SERVER/);
    await expect(refused.embed(["boil water"], "passage")).rejects.toThrow(/on the internet/);

    // On this computer it is used as before, and the rule can be lifted by whoever starts Outpost.
    const server = await embeddingServer();
    const local = providerFromSettings({ ...settings, "search.semantic.endpoint": server.endpoint }, builtIn)!;
    expect(await local.check()).toEqual({ ok: true, dimensions: 3 });
    // Allowed: the rule passes it. The request is cancelled before it starts, so nothing leaves this machine.
    const allowed = providerFromSettings({ ...settings, "search.semantic.endpoint": "http://203.0.113.9:9/v1" }, builtIn, {
      allowRemote: true,
    })!;
    await expect(allowed.embed(["boil water"], "passage", AbortSignal.abort())).rejects.not.toThrow(/on the internet/);
  });

  it("explains an unreachable or failing server instead of throwing something obscure", async () => {
    const down = openAiCompatibleProvider("http://127.0.0.1:9/v1", "any");
    const result = await down.check();
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/not reachable/);
    const failing = openAiCompatibleProvider((await embeddingServer({ fail: true })).endpoint, "any");
    const failed = await failing.check();
    expect(failed.ok === false && failed.reason).toMatch(/answered 500/);
  });

  it("is chosen by settings", () => {
    const builtIn = { modelId: "built-in:stand-in" } as never;
    const base = { "search.semantic.model": "m", "search.semantic.endpoint": "http://127.0.0.1:1/v1" };
    expect(providerFromSettings({ ...base, "search.semantic.provider": "none" } as never, builtIn)).toBeUndefined();
    expect(providerFromSettings({ ...base, "search.semantic.provider": "openai-compatible" } as never, builtIn)?.modelId).toBe(
      "openai-compatible:m",
    );
    // A local server needs the name of its model; the built-in model has only the one.
    expect(
      providerFromSettings({ ...base, "search.semantic.model": " ", "search.semantic.provider": "openai-compatible" } as never, builtIn),
    ).toBeUndefined();
    expect(providerFromSettings({ ...base, "search.semantic.model": "", "search.semantic.provider": "built-in" } as never, builtIn)).toBe(
      builtIn,
    );
    expect(providerFromSettings({ ...base, "search.semantic.provider": "demo" } as never, builtIn)?.modelId).toBe("demo:word-counts");
  });
});

describe("semantic search through a local embedding server", () => {
  it("indexes and searches end to end from settings alone", async () => {
    const server = await embeddingServer();
    const app: TestApp = await createTestApp();
    cleanups.push(() => app.close());
    app.ctx.services.search.upsert({
      kind: "note",
      entityId: "w",
      title: "Hydration",
      url: "/notes/w",
      sections: [{ text: "Carry two litres of water." }],
    });
    app.ctx.services.search.upsert({
      kind: "note",
      entityId: "r",
      title: "Ropework",
      url: "/notes/r",
      sections: [{ text: "Coil the rope before stowing." }],
    });
    await app.api("PATCH", "/api/settings", {
      "search.semantic.enabled": true,
      "search.semantic.provider": "openai-compatible",
      "search.semantic.endpoint": server.endpoint,
      "search.semantic.model": "test-embed",
    });
    const status = (await app.api("GET", "/api/semantic/status")).body;
    expect(status).toMatchObject({ enabled: true, ready: true, modelId: "openai-compatible:test-embed", dimensions: 3 });
    expect((await app.api("POST", "/api/semantic/index")).status).toBe(200);
    await app.ctx.jobs.whenIdle();
    expect((await app.api("GET", "/api/semantic/status")).body.embeddedChunks).toBe(2);
    const { body } = await app.api("GET", "/api/search?q=water&mode=semantic");
    expect(body.mode).toBe("semantic");
    expect(body.results[0].entityId).toBe("w");
    // Passages are embedded together with their title and heading.
    expect(server.calls.some((call) => call.input.some((text) => text.startsWith("Hydration\n")))).toBe(true);
  });
});
