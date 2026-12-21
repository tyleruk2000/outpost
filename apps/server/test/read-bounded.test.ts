/**
 * Reading a remote answer into memory with a limit (`readBounded` in `core/http.ts`), and
 * the limit of every caller at its boundary: an answer of exactly the limit is read, one
 * byte more is refused with that caller's own words. The callers' limits are written
 * here as numbers, not imported, so that changing one fails this file.
 */
import { MAX_REPEATER_FILE_BYTES } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { AppError } from "../src/core/errors.ts";
import type { RouteSource } from "../src/core/geo/route-sources.ts";
import { fetchText } from "../src/core/geo/small-requests.ts";
import { type HttpClient, readBounded, readJsonBounded } from "../src/core/http.ts";
import { fetchBooks, fetchFileFacts } from "../src/modules/catalog/kiwix.ts";
import { FREQUENCIES_MAX_BYTES, fetchFrequencies } from "../src/modules/layers/adapters/ourairports-frequencies.ts";
import { getJson as aerialJson } from "../src/modules/maps/imagery/aerial-sources.ts";
import { createRangeFetcher } from "../src/modules/maps/imagery/ranges.ts";
import { fetchOffer } from "../src/modules/maps/os-names/source.ts";
import { createOverpassClient } from "../src/modules/maps/route-finder/overpass.ts";
import { MAX_ROUTE_BYTES, MAX_SEARCH_BYTES } from "../src/modules/maps/route-finder/service.ts";
import { createRepeaterFetchClient } from "../src/modules/repeaters/fetch.ts";
import type { RepeaterSource } from "../src/modules/repeaters/sources.ts";
import { createSourceFetcher, MAX_ANSWER_BYTES, MAX_BYTES_OF, WEATHER_SOURCES } from "../src/modules/weather/sources.ts";

const KIB = 1024;
const MIB = 1024 * 1024;
/** A megabyte as a person is told it: the limits a message states are whole numbers of these. */
const MB = 1_000_000;

interface Sent {
  /** Set when the reader gave the stream up before its end. */
  cancelled: boolean;
  pulled: number;
}

/** `start`, then spaces up to `total` bytes, in pieces of 64 KiB, as a stream with no stated length. */
function streamOf(total: number, start = "", sent: Sent = { cancelled: false, pulled: 0 }): ReadableStream<Uint8Array> {
  const head = Buffer.from(start);
  if (head.length > total) throw new Error("the start is longer than the whole");
  let left = total;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (left === 0) return controller.close();
      const size = Math.min(left, 64 * KIB);
      const piece = Buffer.alloc(size, 0x20);
      if (left === total) head.copy(piece);
      left -= size;
      sent.pulled += size;
      controller.enqueue(piece);
    },
    cancel() {
      sent.cancelled = true;
    },
  });
}

const answer = (total: number, start = "", init: ResponseInit = {}) => new Response(streamOf(total, start), init);

/** A client that answers every request with what `make` gives for its address. */
const clientOf = (make: (url: string) => Response): HttpClient => ({
  fetch: async (url) => ({ response: make(url), url }),
  close: async () => undefined,
});

const messageOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => "no error",
    (error: unknown) => (error as Error).message,
  );

describe("readBounded", () => {
  const tooMuch = () => new AppError("upstream", "too much");

  it("reads an answer of exactly the limit and refuses one byte more", async () => {
    const exact = await readBounded(answer(200_000, "abc"), 200_000, tooMuch);
    expect(exact.length).toBe(200_000);
    expect(exact.subarray(0, 4).toString()).toBe("abc ");
    await expect(readBounded(answer(200_001), 200_000, tooMuch)).rejects.toThrow("too much");
    expect((await readBounded(answer(0), 0, tooMuch)).length).toBe(0);
    await expect(readBounded(answer(1), 0, tooMuch)).rejects.toThrow("too much");
  });

  it("stops fetching once the limit is passed", async () => {
    const sent: Sent = { cancelled: false, pulled: 0 };
    await expect(readBounded({ body: streamOf(64 * MIB, "", sent) }, 100 * KIB, tooMuch)).rejects.toThrow("too much");
    expect(sent.cancelled).toBe(true);
    expect(sent.pulled).toBeLessThan(MIB);
  });

  it("reads an answer with no body as empty", async () => {
    expect((await readBounded({ body: null }, 10, tooMuch)).length).toBe(0);
    expect((await readBounded(new Response(null, { status: 204 }), 10, tooMuch)).length).toBe(0);
  });

  it("looks at the stated length only when asked to", async () => {
    const sent: Sent = { cancelled: false, pulled: 0 };
    const stated = (length: number) => ({ body: streamOf(5, "hello", sent), headers: new Headers({ "content-length": String(length) }) });
    // Not asked: a length that is wrong is not believed, and the five bytes are read.
    expect((await readBounded(stated(11), 10, tooMuch)).toString()).toBe("hello");
    expect((await readBounded(stated(10), 10, tooMuch, { declared: true })).toString()).toBe("hello");
    sent.pulled = 0;
    await expect(readBounded(stated(11), 10, tooMuch, { declared: true })).rejects.toThrow("too much");
    expect(sent).toEqual({ cancelled: true, pulled: 0 });
  });

  it("tells of each piece before the limit is checked, with the bytes so far", async () => {
    const seen: number[] = [];
    await readBounded(answer(150 * KIB), 150 * KIB, tooMuch, { onChunk: (_chunk, received) => void seen.push(received) });
    expect(seen).toEqual([64 * KIB, 128 * KIB, 150 * KIB]);
    seen.length = 0;
    await expect(
      readBounded(answer(150 * KIB), 100 * KIB, tooMuch, { onChunk: (_chunk, received) => void seen.push(received) }),
    ).rejects.toThrow("too much");
    expect(seen).toEqual([64 * KIB, 128 * KIB]);
  });

  it("parses JSON, and says so when it is not", async () => {
    expect(await readJsonBounded(answer(100, '{"a":[1,2]}'), 100, tooMuch)).toEqual({ a: [1, 2] });
    await expect(readJsonBounded(answer(101, '{"a":[1,2]}'), 100, tooMuch)).rejects.toThrow("too much");
    await expect(readJsonBounded(answer(10, "<html>"), 100, tooMuch)).rejects.toBeInstanceOf(SyntaxError);
  });
});

describe("every caller's limit, at its boundary", () => {
  it("Kiwix: a checksum file of 64 KiB and a Metalink document of 16 MiB", async () => {
    const hashA = "a".repeat(64);
    const hashB = "b".repeat(64);
    const metalink = `<size>123</size><hash type="sha-256">${hashB}</hash>`;
    const facts = (sumBytes: number, metaBytes: number) =>
      fetchFileFacts(
        clientOf((url) => (url.endsWith(".sha256") ? answer(sumBytes, `${hashA}  file.zim\n`) : answer(metaBytes, metalink))),
        { fileUrl: "https://example.org/file.zim" },
      );
    expect(await facts(64 * KIB, 16 * MIB)).toEqual({ sizeBytes: 123, sha256: hashA });
    // One byte more in the checksum file: it is not read, and the Metalink's checksum stands in.
    expect(await facts(64 * KIB + 1, 16 * MIB)).toEqual({ sizeBytes: 123, sha256: hashB });
    expect(await facts(64 * KIB, 16 * MIB + 1)).toEqual({ sizeBytes: undefined, sha256: hashA });
    expect(await messageOf(facts(64 * KIB + 1, 16 * MIB + 1))).toBe(
      "The answer from the server was far larger than expected, so it was not read.",
    );
  });

  it("Kiwix: a catalogue feed of 64 MiB", async () => {
    const feed = '<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>';
    const books = (bytes: number, start = feed) =>
      fetchBooks(
        clientOf(() => answer(bytes, start)),
        { lang: "eng" },
        { catalogUrl: "https://example.org/entries" },
      );
    expect(await books(64 * MIB)).toEqual([]);
    expect(await messageOf(books(64 * MIB + 1))).toBe("The answer from the server was far larger than expected, so it was not read.");
    // A byte-order mark at the start is dropped, as it was when the text was decoded piece by piece.
    expect(await books(1000, `\uFEFF${feed}`)).toEqual([]);
  });

  it("repeater lists: 16 MB (of a million bytes, as the message says it) unless told otherwise", async () => {
    expect(MAX_REPEATER_FILE_BYTES).toBe(16 * MB);
    const source = {
      kind: "fetch",
      name: "Stand-in",
      pageUrl: "https://example.org/",
      fetch: { host: "example.org", url: "https://example.org/list.csv", waitSeconds: 0 },
      allowHost: "example.org",
    } as unknown as RepeaterSource;
    const get = (bytes: number, maxBytes?: number) =>
      createRepeaterFetchClient(
        clientOf(() => answer(bytes, "Callsign,Output\n")),
        { userAgent: "test", maxBytes },
      ).get(source);
    expect((await get(16 * MB)).sizeBytes).toBe(16 * MB);
    expect(await messageOf(get(16 * MB + 1))).toBe(
      "The file from example.org is larger than 16 MB, which is more than Outpost reads as a list of repeaters. Nothing was kept.",
    );
    expect((await get(MB, MB)).sizeBytes).toBe(MB);
    expect(await messageOf(get(MB + 1, MB))).toMatch(/is larger than 1 MB/);
  });

  it("route searches: what the caller allows (6 MiB to search, 24 MiB for a route)", async () => {
    expect([MAX_SEARCH_BYTES, MAX_ROUTE_BYTES]).toEqual([6 * MIB, 24 * MIB]);
    const source = { id: "stand-in", host: "example.org", allowHost: "example.org", endpoint: "https://example.org/api" } as RouteSource;
    const ask = (bytes: number, maxBytes: number) =>
      createOverpassClient(clientOf(() => answer(bytes, '{"elements":[]}'))).ask(source, "out;", {
        maxBytes,
        tooLarge: "too large to read",
        userAgent: "test",
      });
    for (const limit of [500, MAX_SEARCH_BYTES, MAX_ROUTE_BYTES]) {
      expect(await ask(limit, limit)).toEqual({ elements: [] });
      const error = await ask(limit + 1, limit).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: "too_large", message: "too large to read" });
    }
  });

  it("map data's short texts: what the caller allows", async () => {
    const text = (bytes: number, max: number) =>
      fetchText(
        clientOf(() => answer(bytes, "abc")),
        "https://example.org/a/file.md5",
        { max },
      );
    expect((await text(4096, 4096)).length).toBe(4096);
    const error = await text(4097, 4096).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "too_large", message: "example.org sent more than was expected for /a/file.md5." });
  });

  it("airport frequencies: 16 MB, by what is read and by what is stated", async () => {
    expect(FREQUENCIES_MAX_BYTES).toBe(16 * MB);
    const header = '"id","airport_ref","airport_ident","type","description","frequency_mhz"\n1,2,"EGLL","TWR","Tower",118.5\n';
    const get = (bytes: number, init?: ResponseInit) =>
      fetchFrequencies(
        clientOf(() => answer(bytes, header, init)),
        "https://example.org/airport-frequencies.csv",
        new AbortController().signal,
      );
    expect(await get(16 * MB)).toMatchObject({ ok: true, rows: 1 });
    expect(await get(16 * MB + 1)).toEqual({
      ok: false,
      reason: "airport-frequencies.csv is far larger than it should be (more than 16 MB)",
    });
    expect(await get(200, { headers: { "content-length": String(16 * MB + 1) } })).toEqual({
      ok: false,
      reason: "airport-frequencies.csv is far larger than it should be (16,000,001 bytes)",
    });
    expect(await get(200, { headers: { "content-length": String(16 * MB) } })).toMatchObject({ ok: true });
  });

  it("weather sources: 2 MB, and more for the three large feeds", async () => {
    expect(MAX_ANSWER_BYTES).toBe(2 * MB);
    expect(MAX_BYTES_OF).toEqual({ meteoalarm: 12 * MB, gdacs: 4 * MB, "jma-warnings": 16 * MB });
    const ordinary = (Object.keys(WEATHER_SOURCES) as Array<keyof typeof WEATHER_SOURCES>).find((id) => !(id in MAX_BYTES_OF))!;
    const get = (source: keyof typeof WEATHER_SOURCES, bytes: number, init?: ResponseInit) =>
      createSourceFetcher(
        clientOf(() => answer(bytes, "{}", init)),
        {},
      ).get(source, `https://${WEATHER_SOURCES[source].host}/feed`);
    for (const [source, limit] of [
      [ordinary, 2 * MB],
      ["meteoalarm", 12 * MB],
      ["gdacs", 4 * MB],
      ["jma-warnings", 16 * MB],
    ] as const) {
      const words = `${WEATHER_SOURCES[source].publisher} sent more than Outpost will keep.`;
      expect((await get(source, limit)).bytes).toBe(limit);
      expect(await messageOf(get(source, limit + 1))).toBe(words);
      // By the stated length too, before anything is read.
      expect((await get(source, 10, { headers: { "content-length": String(limit) } })).bytes).toBe(10);
      expect(await messageOf(get(source, 10, { headers: { "content-length": String(limit + 1) } }))).toBe(words);
    }
  });

  it("Ordnance Survey's list of downloads: 1 MiB", async () => {
    const offer = (bytes: number) => messageOf(fetchOffer(clientOf(() => answer(bytes, "{}"))));
    // Read, and then found not to be the list: a different complaint from the one about size.
    expect(await offer(MIB)).toBe(
      "Ordnance Survey's list of downloads was not in the form Outpost expects. Try again later, or report it.",
    );
    expect(await offer(MIB + 1)).toBe("Ordnance Survey's download service sent far more than its list of downloads should be.");
  });

  it("aerial picture catalogues: what the caller allows", async () => {
    const json = (bytes: number, limit: number) =>
      aerialJson(
        clientOf(() => answer(bytes, '{"a":1}')),
        "https://example.org/catalog.json",
        "The stand-in",
        { limit },
      );
    for (const limit of [100_000, 3_000_000, 4_000_000, 8_000_000]) {
      expect(await json(limit, limit)).toEqual({ a: 1 });
      expect(await messageOf(json(limit + 1, limit))).toBe("The stand-in sent far more than expected. Nothing more was read.");
    }
  });

  it("parts of a picture file: exactly what was asked for, and every byte received is counted", async () => {
    const part = (bytes: number, throttled: number[] = []) => {
      const fetcher = createRangeFetcher({
        client: clientOf(() => answer(bytes, "", { status: 206 })),
        allowedHosts: ["example.org"],
        throttle: async (size) => void throttled.push(size),
      });
      return { fetcher, read: fetcher.read("https://example.org/scene.tif", 0, 100 * KIB) };
    };
    const throttled: number[] = [];
    const exact = part(100 * KIB, throttled);
    expect((await exact.read).length).toBe(100 * KIB);
    expect(exact.fetcher.transfer).toEqual({ bytes: 100 * KIB, requests: 1 });
    expect(throttled).toEqual([64 * KIB, 36 * KIB]);

    const more = part(100 * KIB + 1);
    expect(await messageOf(more.read)).toBe("example.org sent more than was asked for. Nothing more will be fetched from it.");
    // The piece that passed the limit was received, so it is counted, as it always was.
    expect(more.fetcher.transfer).toEqual({ bytes: 100 * KIB + 1, requests: 1 });

    const less = part(100 * KIB - 1);
    expect(await messageOf(less.read)).toBe(`example.org sent ${100 * KIB - 1} bytes where ${100 * KIB} were expected.`);
  });
});
