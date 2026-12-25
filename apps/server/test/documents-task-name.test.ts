import { afterEach, describe, expect, it } from "vitest";
import { EXTRACT_JOB } from "../src/modules/documents/service.ts";
import { multipart } from "./fixtures/documents/builders.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.ctx.jobs.whenIdle();
  await app?.close();
  app = undefined;
});

describe("the task that reads a new document's text", () => {
  it("is named by the file, not by a title taken from the file's name that reading then replaces", async () => {
    app = await createTestApp();
    const { payload, headers } = multipart({}, [{ name: "kit-list.md", content: "# Kit list\n\nTorch, batteries, water.\n" }]);
    const added = await app.api("POST", "/api/documents", payload, { headers });
    expect(added.status).toBe(200);
    const id = added.body.results[0].document.id as string;
    await app.ctx.jobs.whenIdle();

    // Reading found the title in the file's own heading.
    expect((await app.api("GET", `/api/documents/${id}`)).body.document.title).toBe("Kit list");
    const task = (await app.api("GET", "/api/jobs")).body.jobs.find((job: { type: string }) => job.type === EXTRACT_JOB);
    expect(task.title).toBe('Reading text from "kit-list.md"');
  });
});
