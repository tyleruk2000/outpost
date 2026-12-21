/**
 * The order modules register in (AR-6): a service read in the body of a register function
 * before its own module has registered fails at start, in development and tests.
 */
import fs from "node:fs";
import path from "node:path";
import { types } from "node:util";
import { describe, expect, it } from "vitest";
import type { Services } from "../src/core/context.ts";
import { checkRegistrationOrder } from "../src/core/registration-check.ts";
import { createTestApp } from "./helpers.ts";

const loose = (services: Services) => services as unknown as Record<string, unknown>;

describe("the registration-order check", () => {
  it("refuses a read of a service no module has provided yet, and names it", () => {
    const order = checkRegistrationOrder({} as Services);
    expect(() => loose(order.services).later).toThrow(/ctx\.services\.later was read while modules were still registering/);
  });

  it("lets a module read what was registered before it, and ask whether a service is there", () => {
    const order = checkRegistrationOrder({} as Services);
    const earlier = { name: "earlier" };
    loose(order.services).earlier = earlier;
    expect(loose(order.services).earlier).toBe(earlier);
    expect("later" in order.services).toBe(false);
    expect("earlier" in order.services).toBe(true);
  });

  it("is an ordinary object once every module has registered", () => {
    const order = checkRegistrationOrder({} as Services);
    order.done();
    expect(loose(order.services).never).toBeUndefined();
  });

  it("is on for a server run from source, which starts with it: no module reads a later one while registering", async () => {
    const t = await createTestApp();
    try {
      expect(types.isProxy(t.ctx.services)).toBe(true);
      // Registration is over: a name nothing provides reads as undefined, as on the plain object.
      expect(loose(t.ctx.services).never).toBeUndefined();
      expect(t.ctx.services.database.busy()).toBeNull();
    } finally {
      await t.close();
    }
  });
});

describe("services in the code", () => {
  it("are never read with ?. : every service is there once the server has started, and the type says so", () => {
    const root = path.resolve(import.meta.dirname, "../src");
    const found: string[] = [];
    for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
      const file = path.join(entry.parentPath, entry.name);
      fs.readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (/\bservices\.[A-Za-z]+\?\./.test(line)) found.push(`${path.relative(root, file)}:${index + 1}`);
        });
    }
    expect(found).toEqual([]);
  });
});
