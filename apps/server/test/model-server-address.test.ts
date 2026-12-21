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
  addressesHere,
  assertOwnNetwork,
  heldToThisComputer,
  LOOKUP_LIMIT_MS,
  type ModelServerAddress,
  parseModelServerAddress,
  SERVICE_FAILURE_KEPT_MS,
  savedHere,
  setModelServerResolver,
  setThisComputersContainer,
  setThisComputersInterfaces,
  setThisComputersServices,
} from "../src/core/model-server-address.ts";
import { agentsKept, modelServerFetch } from "../src/core/model-server-connect.ts";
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
  // What compose.yaml's extra_hosts line makes of Docker's name for the computer: its host-gateway address.
  "host.docker.internal": ["172.17.0.1"],
  "gateway.lan": ["172.17.0.1"],
  "pi.lan": ["192.168.1.134"],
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
  // Not in a container, whatever the machine running the tests is.
  setThisComputersContainer({ inContainer: false, routes: () => null });
});
afterEach(() => {
  setModelServerResolver(undefined);
  setThisComputersInterfaces(undefined);
  setThisComputersServices([]);
  setThisComputersContainer(undefined);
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
        expect(refused.body.error.message).toMatch(/a service Outpost runs beside it, not a model server/);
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
    // The clock's time: the limit is a timer, and a wait is not work that CPU time (`work-cost.ts`) measures.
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
    // What to write instead is this computer as Outpost reaches it here.
    await expect(at("loops.lan")).rejects.toThrow(/for example http:\/\/127\.0\.0\.1:11434\/v1\.$/);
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

  it("answers a request whose agent is closed for being the oldest before the request reaches it", async () => {
    // Eight addresses asked in the same moment, four agents kept: each later one puts an earlier one's agent out
    // just after that request took it. The request is handed to its agent in the same turn as the agent is taken
    // (nothing is awaited between), so closing the agent lets it finish. Probed on 18 Dec with the others started
    // 0 to 59 turns after the first: none failed. This holds that: an await put between the two would fail here.
    const servers = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(() => server()));
    for (let round = 0; round < 5; round += 1) {
      const answers = await Promise.allSettled(
        servers.map(({ port }, index) =>
          modelServerFetch(parseModelServerAddress(`http://127.0.0.1:${port}/v1`))(
            `http://127.0.0.1:${port}/v1/${index % 2 ? "chat/completions" : "models"}`,
            // A question is sent with a body, a list of models is asked without: both are handed over at once.
            index % 2
              ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [] }) }
              : undefined,
          ),
        ),
      );
      expect(
        answers.map((answer) => (answer.status === "fulfilled" ? answer.value.status : String(answer.reason?.cause ?? answer.reason))),
      ).toEqual(servers.map(() => 200));
      for (const answer of answers) if (answer.status === "fulfilled") await answer.value.arrayBuffer();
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

/**
 * Outpost in a container, as compose.yaml runs it: on its own network (default route through
 * 172.21.0.1) and the streets network (172.22.0.0/16), with host.docker.internal leading to
 * Docker's host-gateway address, 172.17.0.1. Each of those is the computer Docker runs on.
 */
const containerInterfaces = () =>
  ({
    lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: true, cidr: "127.0.0.1/8" }],
    eth0: [
      { address: "172.21.0.3", netmask: "255.255.0.0", family: "IPv4", mac: "02:42:ac:15:00:03", internal: false, cidr: "172.21.0.3/16" },
    ],
    eth1: [
      { address: "172.22.0.2", netmask: "255.255.0.0", family: "IPv4", mac: "02:42:ac:16:00:02", internal: false, cidr: "172.22.0.2/16" },
    ],
  }) as never;
/** /proc/net/route as Linux writes it: addresses in hexadecimal, least significant byte first. */
const containerRoutes = [
  "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT",
  "eth0\t00000000\t010015AC\t0003\t0\t0\t0\t00000000\t0\t0\t0",
  "eth0\t000015AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0",
  "eth1\t000016AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0",
].join("\n");
function inContainer(inside = true) {
  setThisComputersInterfaces(containerInterfaces);
  setThisComputersContainer({ inContainer: inside, routes: () => containerRoutes });
}

describe("the computer a container runs on", () => {
  it("is held at its gateway and host-gateway addresses, written out or led to by a name", async () => {
    inContainer();
    for (const held of [
      "http://172.17.0.1:9999/v1",
      "http://172.21.0.1:9999/v1",
      // The streets network's gateway: not the default route, but Docker's gateway at the first address of the network.
      "http://172.22.0.1:9999/v1",
      "http://gateway.lan:9999/v1",
      "http://host.docker.internal:9999/v1",
    ]) {
      expect(await heldToThisComputer(held, [], false), held).toBe(true);
    }
    for (const free of [
      "http://172.17.0.1:11434/v1",
      "http://172.21.0.1:1234/v1",
      "http://host.docker.internal:11434/v1",
      "http://192.168.1.40:8000/v1",
      "http://desktop.lan:8000/v1",
    ]) {
      expect(await heldToThisComputer(free, [], false), free).toBe(false);
    }
  });

  it("is refused from another device at those addresses, for both servers, unless the option allows it", async () => {
    inContainer();
    const outpost = await app();
    for (const key of KEYS) {
      for (const held of ["http://172.17.0.1:9999/v1", "http://172.21.0.1:9999/v1", "http://gateway.lan:9999/v1"]) {
        const refused = await outpost.api("PATCH", "/api/settings", { [key]: held }, phone);
        expect(refused.status, `${key} ${held}`).toBe(403);
      }
      for (const fine of ["http://172.17.0.1:11434/v1", "http://host.docker.internal:11434/v1", "http://192.168.1.40:8000/v1"]) {
        expect((await outpost.api("PATCH", "/api/settings", { [key]: fine }, phone)).status, `${key} ${fine}`).toBe(200);
      }
    }
    const open = await app({ OUTPOST_ALLOW_REMOTE_SETTINGS: "true" });
    expect((await open.api("PATCH", "/api/settings", { "answers.endpoint": "http://172.17.0.1:9999/v1" }, phone)).status).toBe(200);
  });

  it("is held at the addresses whoever starts Outpost lists it under", async () => {
    inContainer();
    const listed = await app({ OUTPOST_ALLOWED_HOSTS: "192.168.1.134" });
    expect((await listed.api("PATCH", "/api/settings", { "answers.endpoint": "http://192.168.1.134:9999/v1" }, phone)).status).toBe(403);
    expect((await listed.api("PATCH", "/api/settings", { "answers.endpoint": "http://pi.lan:9999/v1" }, phone)).status).toBe(403);
    // A model server at the usual port there is still accepted.
    expect((await listed.api("PATCH", "/api/settings", { "answers.endpoint": "http://192.168.1.134:11434/v1" }, phone)).status).toBe(200);
  });

  it("is held at an address Outpost has been opened at, by the request itself or an earlier one", async () => {
    inContainer();
    const outpost = await app();
    const at = (host: string) => ({ ...phone, headers: { host } });
    // The request names the address it was sent to.
    const own = await outpost.api(
      "PATCH",
      "/api/settings",
      { "answers.endpoint": "http://192.168.1.134:9999/v1" },
      at("192.168.1.134:8080"),
    );
    expect(own.status).toBe(403);
    // Another device opened Outpost there earlier; this one names another address.
    await outpost.api("GET", "/api/answers/status", undefined, at("192.168.1.135:8080"));
    const later = await outpost.api("PATCH", "/api/settings", { "answers.endpoint": "http://192.168.1.135:9999/v1" }, at("10.9.9.9:8080"));
    expect(later.status).toBe(403);
    // A request carried by a proxy says nothing of where Outpost is.
    await outpost.api("GET", "/api/answers/status", undefined, {
      ...phone,
      headers: { host: "192.168.1.136:8080", "x-forwarded-for": "1.2.3.4" },
    });
    expect((await outpost.api("PATCH", "/api/settings", { "answers.endpoint": "http://192.168.1.136:9999/v1" }, phone)).status).toBe(200);
  });

  it("is refused on connecting when a name leads there, and connected to when the address is written as one of them", async () => {
    inContainer();
    await expect(
      modelServerFetch(parseModelServerAddress("http://gateway.lan:9999/v1"))("http://gateway.lan:9999/v1/models"),
    ).rejects.toThrow(/leads to this computer/);
    // In a container 127.0.0.1 is the container: the computer is reached by Docker's name for it.
    const refused = await modelServerFetch(parseModelServerAddress("http://gateway.lan:9999/v1"))(
      "http://gateway.lan:9999/v1/models",
    ).catch((error: Error) => error.message);
    expect(refused).toMatch(/for example http:\/\/host\.docker\.internal:11434\/v1 \(Outpost runs in a container/);
    expect(refused).not.toMatch(/http:\/\/127\.0\.0\.1/);
    expect(await addressesHere(["172.17.0.1", "172.21.0.1", "172.22.0.1", "172.21.0.3", "192.168.1.40"])).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    // Written as one of them, it is this computer, and described so.
    expect(await savedHere("172.17.0.1")).toBe(true);
    expect(parseModelServerAddress("http://172.21.0.1:11434/v1").place).toBe("this-computer");
  });

  it("is not looked for outside a container, where the gateway is the router", async () => {
    inContainer(false);
    looked.length = 0;
    for (const free of ["http://172.21.0.1:9999/v1", "http://172.22.0.1:9999/v1"]) {
      expect(await heldToThisComputer(free, [], false), free).toBe(false);
    }
    expect(looked).toEqual([]);
    expect(parseModelServerAddress("http://172.21.0.1:9999/v1").place).toBe("local-network");
  });
});

describe("what a refusal says", () => {
  it("names a service beside Outpost as one, at any port", async () => {
    const outpost = await app({ OUTPOST_KIWIX_URL: "http://kiwix:8080" });
    for (const held of ["http://kiwix:11434/v1", "http://kiwix:8080/v1"]) {
      const refused = await outpost.api("PATCH", "/api/settings", { "answers.endpoint": held }, phone);
      expect(refused.status, held).toBe(403);
      expect(refused.body.error.message, held).toMatch(/is a service Outpost runs beside it, not a model server/);
      expect(refused.body.error.message, held).not.toMatch(/does not end in \/v1|is on this computer/);
    }
    // And Settings describes it in the same words.
    expect(parseModelServerAddress("http://kiwix:8080/v1").place).toBe("beside-outpost");
  });

  it("still calls this computer this computer when a service beside Outpost is reached on it", async () => {
    // As without Docker: Kiwix beside Outpost at 127.0.0.1, and a model server there too.
    await app({ OUTPOST_KIWIX_URL: "http://127.0.0.1:8081" });
    expect(parseModelServerAddress("http://127.0.0.1:11434/v1").place).toBe("this-computer");
    expect(parseModelServerAddress("http://localhost:1234/v1").place).toBe("this-computer");
    const outpost = await app({ OUTPOST_KIWIX_URL: "http://127.0.0.1:8081" });
    const refused = await outpost.api("PATCH", "/api/settings", { "answers.endpoint": "http://127.0.0.1:8081/v1" }, phone);
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toMatch(/127\.0\.0\.1:8081, is the address of a service Outpost runs beside it, not a model server/);
  });

  it("says a name leads to this computer, and an address written as this computer is on it", async () => {
    const outpost = await app();
    const named = await outpost.api("PATCH", "/api/settings", { "answers.endpoint": "http://mybox.lan:8002/v1" }, phone);
    expect(named.body.error.message).toMatch(/mybox\.lan:8002, leads to this computer/);
    const written = await outpost.api("PATCH", "/api/settings", { "answers.endpoint": "http://127.0.0.1:8002/v1" }, phone);
    expect(written.body.error.message).toMatch(/127\.0\.0\.1:8002, is on this computer/);
  });

  it("describes this computer's own addresses as this computer", () => {
    expect(parseModelServerAddress("http://192.168.1.10:11434/v1").place).toBe("this-computer");
    expect(parseModelServerAddress("http://192.168.1.40:11434/v1").place).toBe("local-network");
  });

  it("counts 0.0.0.0 as this computer, where it leads", async () => {
    for (const address of ["http://0.0.0.0:11434/v1", "http://[::]:11434/v1"]) {
      expect(parseModelServerAddress(address).place, address).toBe("this-computer");
    }
    const outpost = await app();
    expect((await outpost.api("PATCH", "/api/settings", { "answers.endpoint": "http://0.0.0.0:11434/v1" }, phone)).status).toBe(200);
    await outpost.api("PATCH", "/api/settings", { "answers.enabled": true, "answers.model": "m" });
    const status = (await outpost.api("GET", "/api/answers/status")).body;
    expect(status).toMatchObject({ place: "this-computer", ready: true, reason: null });
  });
});

describe("a connection refused for leading to this computer", () => {
  async function setUp() {
    const outpost = await app();
    // A name of this computer at a model server's usual port: accepted from another device, refused on connecting.
    const saved = await outpost.api(
      "PATCH",
      "/api/settings",
      // llama.cpp's port: the suite refuses any connection to Ollama's before it is made (no-ollama.ts).
      { "answers.enabled": true, "answers.endpoint": "http://mybox.lan:9931/v1", "answers.model": "m" },
      phone,
    );
    expect(saved.status).toBe(200);
    return outpost;
  }

  it("is the Test's answer, not an error", async () => {
    const outpost = await setUp();
    const tested = await outpost.api("POST", "/api/answers/test", undefined, phone);
    expect(tested.status).toBe(200);
    expect(tested.body).toMatchObject({ ok: false, failure: "address" });
    expect(tested.body.message).toMatch(/leads to this computer/);
    // Before a model is chosen, too.
    await outpost.api("PATCH", "/api/settings", { "answers.model": "" });
    const bare = await outpost.api("POST", "/api/answers/test", undefined, phone);
    expect(bare.status).toBe(200);
    expect(bare.body).toMatchObject({ ok: false, failure: "address" });
    expect(bare.body.message).toMatch(/leads to this computer/);
  });

  it("is what an answer says, not a fault of the server's", async () => {
    const outpost = await setUp();
    outpost.ctx.services.search.upsert({
      kind: "note",
      entityId: "n-water",
      title: "Water",
      url: "/notes/n-water",
      tags: [],
      sections: [{ heading: "Boiling", text: "Bring the water to a rolling boil for one minute." }],
    });
    const asked = await outpost.api("POST", "/api/answers", { question: "boil water" }, phone);
    expect(asked.status).toBe(200);
    const text = String(asked.body);
    expect(text).toMatch(/event: error/);
    expect(text).toMatch(/leads to this computer/);
    expect(text).not.toMatch(/Something went wrong on the server/);
    // The model list says the same.
    expect((await outpost.api("GET", "/api/answers/models")).body.message).toMatch(/leads to this computer/);
  });
});
