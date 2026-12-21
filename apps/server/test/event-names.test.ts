/**
 * The names of the live events, as they were on 20 December 2026. The browser listens for
 * each by name (`apps/web/src/lib/events.tsx`), so a name that changes by one character
 * stops a screen refreshing without any error. This list is the record: to add an event,
 * add it here and to `SERVER_EVENT_TYPES` in `packages/shared/src/server-events.ts`;
 * do not change one that exists.
 */
import fs from "node:fs";
import path from "node:path";
import { SERVER_EVENT_TYPES } from "@outpost/shared";
import { expect, test } from "vitest";
import { EventBus } from "../src/core/events.ts";

const PINNED = [
  "job.updated",
  "download.updated",
  "download.removed",
  "storage.changed",
  "settings.changed",
  "chat.changed",
  "documents.changed",
  "notes.changed",
  "highlights.changed",
  "collections.changed",
  "catalog.changed",
  "maps.changed",
  "layers.changed",
  "contacts.changed",
  "repeaters.changed",
  "roads.changed",
  "streets.changed",
  "imports.changed",
  "semantic.changed",
  "portable.changed",
  "merge.changed",
  "calibre.changed",
  "backup.changed",
  "update.changed",
  "export-all.changed",
  "database.changed",
  "https.changed",
  "encryption.changed",
  "propagation.changed",
  "power.changed",
  "supplies.changed",
  "nuclear.changed",
  "network.changed",
  "weather.changed",
  "emergency-plans.changed",
  "household-papers.changed",
  "household-book.changed",
  "readiness.changed",
  "garden.changed",
  "morse.changed",
  "games.changed",
  "board.changed",
  "learning.changed",
  "mesh.changed",
  "satellites.changed",
  "heard.changed",
  "households.changed",
  "manage.changed",
];

const SRC = path.resolve(import.meta.dirname, "../src");

/** Every event name written out anywhere in the server's source, with the files it is in. */
function namesInSource(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts")) {
        for (const match of fs.readFileSync(full, "utf8").matchAll(/"([a-z-]+\.(?:changed|updated|removed))"/g)) {
          found.set(match[1]!, [...(found.get(match[1]!) ?? []), path.relative(SRC, full)]);
        }
      }
    }
  };
  walk(SRC);
  return found;
}

test("the server writes out exactly the pinned event names", () => {
  expect(new Set(PINNED).size).toBe(48);
  expect([...namesInSource().keys()].sort()).toEqual([...PINNED].sort());
});

test("the names both sides are typed by are the pinned ones, and no other can be published", () => {
  expect([...SERVER_EVENT_TYPES]).toEqual(PINNED);
  const bus = new EventBus();
  const heard: string[] = [];
  bus.subscribe((event) => heard.push(event.type));
  for (const type of SERVER_EVENT_TYPES) bus.publish({ type });
  expect(heard).toEqual(PINNED);
  // @ts-expect-error a name that is not in the list does not compile (this one lacks its last letter)
  bus.publish({ type: "notes.change" });
});

test("the stream sends an event under its name, unchanged", () => {
  const system = fs.readFileSync(path.join(SRC, "modules/system/index.ts"), "utf8");
  // Since PF-8 each event also carries its place in the run as the stream's `id`, between its name and its data.
  const line = [
    "reply.raw.write(`event: $",
    "{event.type}\\nid: $",
    "{cursor}\\ndata: $",
    "{JSON.stringify({ id: event.id, data: event.data })}\\n\\n`);",
  ];
  expect(system).toContain(line.join(""));
});
