import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

const apps: TestApp[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

const NOT_A_BACKUP =
  "That file is not an Outpost backup, or it is damaged. Choose the .zip file that Download backup made: its name starts with outpost-backup.";

describe("restoring a file that is not a backup", () => {
  it.each([
    ["not a zip at all", Buffer.from("definitely not a zip")],
    ["a zip cut short", Buffer.from("PK\u0003\u0004 the start of a zip and nothing else")],
  ])("says so in plain words, not the zip reader's (%s)", async (_what, payload) => {
    const app = await createTestApp();
    apps.push(app);
    const response = await app.app.inject({
      method: "POST",
      url: "/api/backup/restore",
      headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/zip" },
      payload,
    });
    expect(response.statusCode).toBe(400);
    const message = response.json().error.message as string;
    expect(message).not.toMatch(/central directory|signature|truncated/i);
    expect(message).toBe(NOT_A_BACKUP);
  });
});
