/**
 * Which model and embedding server addresses may be set, and from where.
 *
 * A model server on the same computer as Outpost is the usual set-up (Ollama, LM Studio,
 * llama.cpp), so an address on this computer is not refused. Where a model server usually
 * listens is accepted from every device; any other address on this computer is held to the
 * computer itself, as the other settings that reach into it are (core/setting-right.ts).
 * Link-local addresses are never used. Nothing here contacts a model server.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertOwnNetwork,
  heldToThisComputer,
  LOOKUP_LIMIT_MS,
  type ModelServerAddress,
  parseModelServerAddress,
  SERVICE_FAILURE_KEPT_MS,
  setModelServerResolver,
  setThisComputersInterfaces,
  setThisComputersServices,
} from "../src/modules/answers/address.ts";
import { agentsKept, modelServerFetch } from "../src/modules/answers/connect.ts";
import { openAiChatProvider } from "../src/modules/answers/provider.ts";
import { demoProvider, providerFromSettings } from "../src/modules/semantic/providers.ts";
import type { Settings } from "../src/modules/settings/service.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Every name these tests use, answered here: nothing is looked up on a real network. */
const answers: Record<string, string[]> = {
  localhost: ["127.0.0.1"],
  valhalla: ["172.18.0.5"],
  kiwix: ["172.18.0.4"],
  "maps.lan": ["172.18.0.5"],
  "loops.lan": ["127.0.0.1"],
  "cloud.lan": ["169.254.169.254"],
  "desktop.lan": ["192.168.1.40"],
  "mybox.lan": ["192.168.1.10"],
};
const looked: string[] = [];
const resolver = async (hostname: string) => {
  looked.push(hostname);
  const found = answers[hostname.toLowerCase()];
  if (!found) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" });
  return found.map((address) => ({ address }));
};
/** This computer's interfaces, as these tests see them: loopback and one address on the home network. */
const ownInterfaces = () =>
  ({
    lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: true, cidr: "127.0.0.1/8" }],
    eth0: [
      {
        address: "192.168.1.10",
        netmask: "255.255.255.0",
        family: "IPv4",
        mac: "02:00:00:00:00:01",
        internal: false,
        cidr: "192.168.1.10/24",
      },
    ],
  }) as never;
beforeEach(() => {
  looked.length = 0;
  setModelServerResolver(resolver);
  setThisComputersInterfaces(ownInterfaces);
  setThisComputersServices([]);
});
afterEach(() => {
  setModelServerResolver(undefined);
  setThisComputersInterfaces(undefined);
  setThisComputersServices([]);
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
      "http://127.0.0.1:11434/v1/chat",
      "http://localhost:6379",
      "http://[::1]:9000/v1",
      "http://127.0.0.1:11434/api",
      "http://0.0.0.0:8002/v1",
      "http://host.docker.internal:5432/v1",
    ]) {
      expect(await heldToThisComputer(held, usual, false, lookup), held).toBe(true);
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
      expect(await heldToThisComputer(free, usual, false, lookup), free).toBe(false);
    }
    // A name that leads back to this computer is held as its address would be.
    expect(await heldToThisComputer("http://loops-back.example:8002/v1", usual, true, lookup)).toBe(true);
    // An address whoever starts Outpost listed (OUTPOST_OLLAMA_ADDRESSES) is one of the usual ones.
    expect(await heldToThisComputer("http://127.0.0.1:8002/v1", ["http://127.0.0.1:8002/v1"], false, lookup)).toBe(false);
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

describe("the services Outpost runs beside it", () => {
  it("are this computer, by their names and by the addresses those names lead to", async () => {
    // In Docker, compose.yaml puts kiwix-serve and the streets service beside Outpost under these names.
    setThisComputersServices(["http://kiwix:8080", "http://valhalla:8002"]);
    for (const held of [
      "http://kiwix:8080/v1",
      "http://valhalla:8002",
      "http://KIWIX:8080/v1",
      "http://172.18.0.4:8080/v1",
      "http://maps.lan:8002/v1",
    ]) {
      expect(await heldToThisComputer(held, [], false), held).toBe(true);
    }
    for (const free of ["http://desktop.lan:8000/v1", "http://192.168.1.40:8000/v1"]) {
      expect(await heldToThisComputer(free, [], false), free).toBe(false);
    }
  });

  it("are refused from another device as the model or embedding server, when whoever starts Outpost named them", async () => {
    const outpost = await app({ OUTPOST_VALHALLA_URL: "http://valhalla:8002" });
    for (const key of KEYS) {
      for (const held of ["http://valhalla:8002/v1", "http://172.18.0.5:8002/v1"]) {
        const refused = await outpost.api("PATCH", "/api/settings", { [key]: held }, phone);
        expect(refused.status, `${key} ${held}`).toBe(403);
        expect(refused.body.error.message).toMatch(/is on this computer/);
      }
      expect((await outpost.api("PATCH", "/api/settings", { [key]: "http://192.168.1.40:8000/v1" }, phone)).status).toBe(200);
    }
  });
});

describe("an installation with no services beside it", () => {
  it("treats a machine of the same name as any other, and looks nothing up for one", async () => {
    // OUTPOST_VALHALLA_URL has a default, which names no service unless one was set up under it.
    const outpost = await app();
    looked.length = 0;
    for (const key of KEYS) {
      expect((await outpost.api("PATCH", "/api/settings", { [key]: "http://192.168.1.40:8000/v1" }, phone)).status, key).toBe(200);
    }
    // An address written out is not compared with any service's, so nothing is looked up.
    expect(looked).toEqual([]);
    for (const key of KEYS) {
      // A machine on the network called valhalla, at 172.18.0.5 here, is a machine like any other.
      expect((await outpost.api("PATCH", "/api/settings", { [key]: "http://valhalla:8002/v1" }, phone)).status, key).toBe(200);
      expect((await outpost.api("PATCH", "/api/settings", { [key]: "http://172.18.0.5:8002/v1" }, phone)).status, key).toBe(200);
    }
  });
});

describe("a service's name that cannot be looked up", () => {
  it("is not asked again for a short while, and is asked again after it", async () => {
    vi.useFakeTimers();
    setThisComputersServices(["http://kiwix:8080"]);
    const kept = answers.kiwix;
    delete answers.kiwix;
    try {
      looked.length = 0;
      expect(await heldToThisComputer("http://172.18.0.4:8080/v1", [], false)).toBe(false);
      expect(await heldToThisComputer("http://172.18.0.4:8080/v1", [], false)).toBe(false);
      expect(looked.filter((name) => name === "kiwix")).toHaveLength(1);
      // It answers now, but the failure is still remembered.
      answers.kiwix = kept!;
      vi.advanceTimersByTime(SERVICE_FAILURE_KEPT_MS - 1000);
      expect(await heldToThisComputer("http://172.18.0.4:8080/v1", [], false)).toBe(false);
      expect(looked.filter((name) => name === "kiwix")).toHaveLength(1);
      vi.advanceTimersByTime(2000);
      expect(await heldToThisComputer("http://172.18.0.4:8080/v1", [], false)).toBe(true);
      expect(looked.filter((name) => name === "kiwix")).toHaveLength(2);
    } finally {
      answers.kiwix = kept!;
      vi.useRealTimers();
    }
  });
});

describe("this computer's own addresses", () => {
  it("count as this computer, written out or led to by a name", async () => {
    for (const held of ["http://192.168.1.10:8002/v1", "http://mybox.lan:8002/v1"]) {
      expect(await heldToThisComputer(held, [], false), held).toBe(true);
    }
    // Where a model server usually listens is accepted at any of them.
    expect(await heldToThisComputer("http://192.168.1.10:11434/v1", [], false)).toBe(false);
    const outpost = await app();
    expect((await outpost.api("PATCH", "/api/settings", { "answers.endpoint": "http://192.168.1.10:8002/v1" }, phone)).status).toBe(403);
  });
});

describe("what is looked up when an address is saved", () => {
  it("nothing, when the device may set any address", async () => {
    const outpost = await app();
    looked.length = 0;
    expect((await outpost.api("PATCH", "/api/settings", { "answers.endpoint": "http://desktop.lan:8000/v1" })).status).toBe(200);
    expect(looked).toEqual([]);
  });

  it("nothing, for a name on the internet that would not be contacted anyway", async () => {
    const outpost = await app();
    looked.length = 0;
    expect((await outpost.api("PATCH", "/api/settings", { "answers.endpoint": "https://models.example.com/v1" }, phone)).status).toBe(200);
    expect(looked).toEqual([]);
  });

  it("gives up on a name that is not answered in time, rather than holding the save", async () => {
    setModelServerResolver(() => new Promise(() => {}));
    const started = Date.now();
    expect(await heldToThisComputer("http://quiet.lan:8000/v1", [], false)).toBe(false);
    expect(Date.now() - started).toBeLessThan(LOOKUP_LIMIT_MS + 1000);
  });

  it("says an address on this computer at a model server's port must end in /v1", async () => {
    const outpost = await app();
    const refused = await outpost.api("PATCH", "/api/settings", { "answers.endpoint": "http://127.0.0.1:11434/api" }, phone);
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toMatch(/does not end in \/v1/);
  });
});

describe("the address actually connected to", () => {
  async function server() {
    const seen: string[] = [];
    const listening = http.createServer((request, response) => {
      seen.push(request.url ?? "");
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: [{ id: "stand-in" }] }));
    });
    await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => listening.close(() => resolve())));
    return { port: (listening.address() as AddressInfo).port, seen };
  }

  it("is refused when a name leads to this computer and the saved address is not on it, or leads to a link-local address", async () => {
    const { port, seen } = await server();
    const at = (host: string) => modelServerFetch(parseModelServerAddress(`http://${host}:${port}/v1`))(`http://${host}:${port}/v1/models`);
    await expect(at("loops.lan")).rejects.toThrow(/leads to this computer/);
    await expect(at("cloud.lan")).rejects.toThrow(/link-local/);
    // Saved as this computer, it is used as before.
    expect((await at("localhost")).status).toBe(200);
    expect(seen).toEqual(["/v1/models"]);
  });

  it("checks an address written as an IP address before connecting, an address saved before these rules included", async () => {
    // Saved before link-local addresses were refused: read as it was then, without today's checks.
    const old: ModelServerAddress = { base: "http://169.254.169.254/v1", host: "169.254.169.254", place: "local-network" };
    await expect(modelServerFetch(old)("http://169.254.169.254/v1/models")).rejects.toThrow(/link-local/);
    // A service beside Outpost, written as its address.
    setThisComputersServices(["http://kiwix:8080"]);
    const service = parseModelServerAddress("http://172.18.0.4:8080/v1");
    const refused = modelServerFetch(service)("http://172.18.0.4:8080/v1/models");
    await expect(refused).rejects.toThrow(/is the address of a service Outpost runs beside it/);
    await expect(refused).rejects.not.toThrow(/127\.0\.0\.1/);
  });

  it("is refused when a name leads to one of this computer's own addresses", async () => {
    const { port, seen } = await server();
    const at = modelServerFetch(parseModelServerAddress(`http://mybox.lan:${port}/v1`));
    await expect(at(`http://mybox.lan:${port}/v1/models`)).rejects.toThrow(/leads to this computer/);
    expect(seen).toEqual([]);
  });

  it("keeps a few connections' worth of agents, closing the oldest", async () => {
    for (let port = 1; port <= 7; port += 1) {
      await modelServerFetch(parseModelServerAddress(`http://127.0.0.1:${port}/v1`))(`http://127.0.0.1:${port}/v1/models`).catch(() => {});
    }
    expect(agentsKept()).toBeLessThanOrEqual(4);
  });

  it("is the check every request to the model and embedding servers goes through", async () => {
    const { port, seen } = await server();
    const chat = openAiChatProvider(parseModelServerAddress(`http://loops.lan:${port}/v1`), "stand-in");
    await expect(chat.listModels()).rejects.toThrow(/leads to this computer/);
    const settings = {
      "search.semantic.provider": "openai-compatible",
      "search.semantic.model": "m",
      "search.semantic.endpoint": `http://loops.lan:${port}/v1`,
    } as Settings;
    const embeddings = providerFromSettings(settings, demoProvider())!;
    await expect(embeddings.embed(["boil water"], "passage")).rejects.toThrow(/leads to this computer/);
    expect(seen).toEqual([]);
  });
});
