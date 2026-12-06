/**
 * A query parameter given twice arrives as a list. Routes check their query with a schema,
 * so that is answered with a plain 400, never a server error.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent" });
});
afterAll(async () => {
  await app.close();
});

describe("a query parameter given twice", () => {
  it.each([
    ["GET", "/api/storage/browse?path=a&path=b"],
    ["GET", "/api/portable/inspect?path=a&path=b"],
    ["GET", "/api/kiwix/books/none/suggest?q=a&q=b"],
    ["GET", "/api/kiwix/books/none/search?q=a&q=b"],
    ["GET", "/api/kiwix/books/none/search?q=a&limit=1&limit=2"],
    ["DELETE", "/api/storage/shares/none?confirm=true&confirm=false"],
    ["DELETE", "/api/reference/packs/none?deleteFiles=1&deleteFiles=0"],
    ["GET", "/api/collections?kind=zim&kind=maps"],
  ])("%s %s is refused with a plain 400", async (method, url) => {
    const response = await app.api(method, url);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("bad_request");
    expect(typeof response.body.error.message).toBe("string");
  });
});

describe("a query given once", () => {
  it("still browses the storage roots", async () => {
    const response = await app.api("GET", "/api/storage/browse");
    expect(response.status).toBe(200);
  });

  it("still asks for a folder to inspect", async () => {
    const response = await app.api("GET", "/api/portable/inspect");
    expect(response.status).toBe(400);
    expect(response.body.error.message).toMatch(/\?path=/);
  });

  it("still looks up a reader collection by its id", async () => {
    expect((await app.api("GET", "/api/kiwix/books/none/suggest?q=water")).status).toBe(404);
    expect((await app.api("GET", "/api/kiwix/books/none/search?q=water&limit=5")).status).toBe(404);
  });
});
