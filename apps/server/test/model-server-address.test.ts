/**
 * Which model and embedding server addresses may be set, and from where.
 *
 * A model server on the same computer as Outpost is the usual set-up (Ollama, LM Studio,
 * llama.cpp), so an address on this computer is not refused. Where a model server usually
 * listens is accepted from every device; any other address on this computer is held to the
 * computer itself, as the other settings that reach into it are (core/setting-right.ts).
 * Link-local addresses are never used. Nothing here contacts a model server.
 */
import { afterEach, describe, expect, it } from "vitest";
import { assertOwnNetwork, heldToThisComputer, parseModelServerAddress } from "../src/modules/answers/address.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const phone = { remoteAddress: "192.168.1.20" };
const lan = { OUTPOST_LAN_ACCESS: "true", OUTPOST_HOST: "0.0.0.0" };
const KEYS = ["answers.endpoint", "search.semantic.endpoint"] as const;

async function app(env: Record<string, string> = {}): Promise<TestApp> {
  const made = await createTestApp({ ...lan, ...env }, undefined, { voacapData: false });
  cleanups.push(() => made.close());
  return made;
}

const names: Record<string, string[]> = {
  "desktop.lan": ["192.168.1.40"],
  "loops-back.example": ["127.0.0.1"],
  "cloud-settings.lan": ["169.254.169.254"],
  "v6-link.lan": ["fe80::1"],
};
const lookup = async (hostname: string) => {
  const found = names[hostname];
  if (!found) throw new Error("ENOTFOUND");
  return found.map((address) => ({ address }));
};

describe("addresses a model server is never at", () => {
  it("refuses link-local addresses and the names cloud machines keep their own settings at", () => {
    for (const bad of [
      "http://169.254.169.254/latest",
      "http://169.254.1.1:11434/v1",
      "http://[fe80::1]:11434/v1",
      "http://[fd00:ec2::254]/v1",
      "http://100.100.100.200/v1",
      "http://metadata.google.internal/v1",
      "http://metadata/v1",
    ]) {
      expect(() => parseModelServerAddress(bad), bad).toThrow(/link-local|keeps its own settings/);
    }
    // A Tailscale address next to one of them is an ordinary machine on your network.
    expect(parseModelServerAddress("http://100.100.4.2:11434/v1").place).toBe("local-network");
  });

  it("refuses a name that leads to a link-local address, even where the internet is allowed", async () => {
    for (const allowRemote of [false, true]) {
      for (const name of ["cloud-settings.lan", "v6-link.lan"]) {
        await expect(assertOwnNetwork(parseModelServerAddress(`http://${name}:11434/v1`), allowRemote, lookup), name).rejects.toThrow(
          /link-local/,
        );
      }
      await expect(assertOwnNetwork(parseModelServerAddress("http://desktop.lan:11434/v1"), allowRemote, lookup)).resolves.toBeUndefined();
    }
  });

  it("refuses them as settings, from the computer itself too", async () => {
    const outpost = await app();
    for (const key of KEYS) {
      const refused = await outpost.api("PATCH", "/api/settings", { [key]: "http://169.254.169.254/latest" });
      expect(refused.status, key).toBe(400);
      expect(refused.body.error.message, key).toMatch(/link-local/);
    }
    // The embedding server's address is read as strictly as the model server's.
    const text = await outpost.api("PATCH", "/api/settings", { "search.semantic.endpoint": "not an address" });
    expect(text.status).toBe(400);
  });
});

describe("an address on this computer", () => {
  it("is held to the computer unless it is where a model server usually listens", async () => {
    const usual = [] as string[];
    for (const held of [
      "http://127.0.0.1:8002/v1",
      "http://localhost:6379",
      "http://[::1]:9000/v1",
      "http://127.0.0.1:11434/api",
      "http://0.0.0.0:8002/v1",
      "http://host.docker.internal:5432/v1",
    ]) {
      expect(await heldToThisComputer(held, usual, lookup), held).toBe(true);
    }
    for (const free of [
      "http://127.0.0.1:11434/v1",
      "http://localhost:11434",
      "http://127.0.0.1:1234/v1",
      "http://127.0.0.1:9931/v1",
      "http://host.docker.internal:11434/v1",
      "http://192.168.1.40:8000/v1",
      "http://desktop.lan:8000/v1",
    ]) {
      expect(await heldToThisComputer(free, usual, lookup), free).toBe(false);
    }
    // A name that leads back to this computer is held as its address would be.
    expect(await heldToThisComputer("http://loops-back.example:8002/v1", usual, lookup)).toBe(true);
    // An address whoever starts Outpost listed (OUTPOST_OLLAMA_ADDRESSES) is one of the usual ones.
    expect(await heldToThisComputer("http://127.0.0.1:8002/v1", ["http://127.0.0.1:8002/v1"], lookup)).toBe(false);
  });

  it("is refused from another device, saying why and what allows it", async () => {
    const outpost = await app();
    for (const key of KEYS) {
      for (const held of ["http://127.0.0.1:8002/v1", "http://localhost:6379", "http://0.0.0.0:8002/v1"]) {
        const refused = await outpost.api("PATCH", "/api/settings", { [key]: held }, phone);
        expect(refused.status, `${key} ${held}`).toBe(403);
        expect(refused.body.error.message).toMatch(/on this computer.*can only be set at the computer Outpost runs on/);
        expect(refused.body.error.message).toMatch(/OUTPOST_ALLOW_REMOTE_SETTINGS=true/);
      }
      expect(outpost.ctx.services.settings.get(key)).toBe("http://127.0.0.1:11434/v1");
    }
  });

  it("is accepted from another device where a model server usually listens, or on another machine", async () => {
    const outpost = await app();
    for (const key of KEYS) {
      for (const fine of [
        "http://127.0.0.1:1234/v1",
        "http://host.docker.internal:11434/v1",
        "http://192.168.1.40:8000/v1",
        "http://100.100.4.2:11434/v1",
        "http://127.0.0.1:11434/v1",
      ]) {
        const saved = await outpost.api("PATCH", "/api/settings", { [key]: fine }, phone);
        expect(saved.status, `${key} ${fine}`).toBe(200);
      }
    }
  });

  it("is accepted from the computer itself, and then left alone when another device saves other settings with it", async () => {
    const outpost = await app();
    for (const key of KEYS) {
      expect((await outpost.api("PATCH", "/api/settings", { [key]: "http://127.0.0.1:8002/v1" })).status, key).toBe(200);
      // The same address sent back unchanged, as a screen may, is not a change.
      const again = await outpost.api("PATCH", "/api/settings", { [key]: "http://127.0.0.1:8002/v1", "answers.temperature": 0.3 }, phone);
      expect(again.status, key).toBe(200);
      expect(outpost.ctx.services.settings.get(key)).toBe("http://127.0.0.1:8002/v1");
    }
  });

  it("is accepted from every device when Outpost was started with OUTPOST_ALLOW_REMOTE_SETTINGS", async () => {
    const outpost = await app({ OUTPOST_ALLOW_REMOTE_SETTINGS: "true" });
    for (const key of KEYS) {
      expect((await outpost.api("PATCH", "/api/settings", { [key]: "http://127.0.0.1:8002/v1" }, phone)).status, key).toBe(200);
    }
  });
});
