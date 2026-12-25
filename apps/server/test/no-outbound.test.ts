/**
 * The guard that keeps a server under test on this computer (outbound-guard.ts, outpost-47jp) is itself tested here.
 * Only addresses that can lead nowhere are tried: 192.0.2.1 (TEST-NET-1, kept for documentation by RFC 5737), names
 * under `.invalid` (RFC 2606), and the real map and terrain hosts the settings name by default, each refused before a
 * connection or a name lookup is begun. Nothing here contacts a real host.
 */
import dgram from "node:dgram";
import dns from "node:dns";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHttpClient } from "../src/core/http.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { takeOutboundAttempts } from "./no-outbound.ts";
import { isLoopback } from "./outbound-guard.ts";

const errorOf = (socket: net.Socket) => new Promise<NodeJS.ErrnoException>((resolve) => socket.once("error", resolve));
/** Every message down an error's causes, for the words of a refusal wrapped by undici ("fetch failed"). */
const causes = (error: unknown): string => {
  const words: string[] = [];
  for (let at = error as { message?: string; cause?: unknown } | undefined; at; at = at.cause as typeof at) words.push(String(at.message));
  return words.join(" / ");
};

describe("a server under test reaches nothing but this computer", () => {
  it("refuses a connection to an address that is not loopback before it is begun, naming it", async () => {
    const socket = net.connect({ host: "192.0.2.1", port: 80 });
    // Never connecting: no packet was sent, not even the first of the handshake.
    expect(socket.connecting).toBe(false);
    const error = await errorOf(socket);
    expect(error.code).toBe("ECONNREFUSED");
    expect(error.message).toMatch(/Connecting to 192\.0\.2\.1 on port 80: refused by Outpost's test harness/);
    // As loose arguments, and over TLS and HTTP.
    const loose = new net.Socket().connect(443, "192.0.2.1");
    expect(loose.connecting).toBe(false);
    expect((await errorOf(loose)).message).toMatch(/192\.0\.2\.1 on port 443/);
    const asked = await new Promise<Error>((resolve) =>
      http.get("http://192.0.2.1:8080/", () => resolve(new Error("answered"))).on("error", resolve),
    );
    expect(asked.message).toMatch(/192\.0\.2\.1 on port 8080/);
    expect(takeOutboundAttempts()).toEqual(["192.0.2.1:80", "192.0.2.1:443", "192.0.2.1:8080"]);
  });

  it("refuses to look up a name that is not this computer, so that no query leaves for a name server", async () => {
    const looked = await new Promise<NodeJS.ErrnoException | null>((resolve) =>
      dns.lookup("outpost-guard.invalid", (error) => resolve(error)),
    );
    // Outpost's refusal, not the system's "getaddrinfo ENOTFOUND": the system's resolver was never asked.
    expect(looked?.message).toMatch(/^Looking up outpost-guard\.invalid: refused by Outpost's test harness/);
    await expect(dns.promises.lookup("outpost-guard.invalid")).rejects.toThrow(/refused by Outpost's test harness/);
    await expect(dns.promises.resolve4("outpost-guard.invalid")).rejects.toThrow(/Asking a name server about outpost-guard\.invalid/);
    await expect(new dns.promises.Resolver().resolveTxt("outpost-guard.invalid")).rejects.toThrow(/refused/);
    await expect(dns.promises.lookupService("192.0.2.1", 80)).rejects.toThrow(/Asking what 192\.0\.2\.1 is called/);
    // A connection by name is refused at the lookup too.
    const byName = net.connect({ host: "outpost-guard.invalid", port: 80 });
    expect((await errorOf(byName)).message).toMatch(/Looking up outpost-guard\.invalid/);
    expect(takeOutboundAttempts()).toEqual([
      "outpost-guard.invalid",
      "outpost-guard.invalid",
      "outpost-guard.invalid",
      "outpost-guard.invalid",
      "192.0.2.1",
      "outpost-guard.invalid",
    ]);
  });

  it("refuses a datagram to anywhere but loopback", async () => {
    const socket = dgram.createSocket("udp4");
    const refused = await new Promise<Error | null>((resolve) => socket.send("x", 9, "192.0.2.1", (error) => resolve(error)));
    expect(refused?.message).toMatch(/Sending a datagram to 192\.0\.2\.1/);
    socket.close();
    expect(takeOutboundAttempts()).toEqual(["192.0.2.1"]);
  });

  it("refuses the real map and terrain hosts the settings name by default, through Outpost's own client and Node's fetch", async () => {
    const client = createHttpClient({ allowPrivate: false });
    try {
      for (const url of ["https://build.protomaps.com/20261201.pmtiles", "https://download.mapterhorn.com/planet.pmtiles"]) {
        const host = new URL(url).hostname;
        const failed = await client.fetch(url, { method: "HEAD" }).then(
          () => null,
          (error: unknown) => error,
        );
        expect(causes(failed)).toContain(`Looking up ${host}: refused by Outpost's test harness`);
      }
    } finally {
      await client.close();
    }
    const fetched = await fetch("https://build.protomaps.com/").then(
      () => null,
      (error: unknown) => error,
    );
    expect(causes(fetched)).toContain("Looking up build.protomaps.com: refused");
    expect(takeOutboundAttempts()).toEqual(["build.protomaps.com", "download.mapterhorn.com", "build.protomaps.com"]);
  });

  it("allows a name a test's own lookup answers with this computer, and refuses one it answers with anywhere else", async () => {
    const server = http.createServer((_request, response) => response.end("ok"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    try {
      // A stand-in for the name, answering as dns.lookup does: a list when asked for all, else one address.
      const at = (address: string) => (_name: string, options: { all?: boolean }, callback: (e: null, a: unknown, f?: number) => void) =>
        options.all ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4);
      const answered = await new Promise<string>((resolve, reject) => {
        http
          .get({ host: "publisher.invalid", port, path: "/", agent: false, lookup: at("127.0.0.1") as never }, (response) => {
            let text = "";
            response.on("data", (chunk) => (text += chunk));
            response.on("end", () => resolve(text));
          })
          .on("error", reject);
      });
      expect(answered).toBe("ok");
      const elsewhere = await new Promise<Error>((resolve) =>
        http
          .get({ host: "publisher.invalid", port, agent: false, lookup: at("192.0.2.1") as never }, () => resolve(new Error("answered")))
          .on("error", resolve),
      );
      expect(elsewhere.message).toMatch(/Connecting to publisher\.invalid \(192\.0\.2\.1\)/);
      expect(takeOutboundAttempts()).toEqual([`publisher.invalid:${port}`]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("knows loopback from everything else", () => {
    const mine = Object.values(os.networkInterfaces())
      .flat()
      .map((entry) => entry?.address)
      .filter((address): address is string => Boolean(address));
    for (const host of ["127.0.0.1", "127.8.9.10", "::1", "[::1]", "::ffff:127.0.0.1", "localhost", "0.0.0.0", ...mine])
      expect(isLoopback(host), host).toBe(true);
    for (const host of [
      "192.0.2.1",
      "10.0.0.1",
      "192.168.1.2",
      "169.254.169.254",
      "::ffff:192.0.2.1",
      "fe80::dead:beef:1",
      "2001:db8::1",
      "example.org",
      "localhost.example.org",
    ])
      expect(isLoopback(host), host).toBe(false);
  });
});

describe("a test server", () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it("asks the default map source for nothing when a map region is estimated, and says it could not be reached", async () => {
    // With no source set, an estimate looks up the newest Protomaps build: refused, and said as an internet connection lacking.
    const estimate = await app.api("POST", "/api/maps/estimate", { bbox: [-4.1, 53.0, -4.0, 53.1], maxZoom: 6 });
    expect(estimate.status).toBeGreaterThanOrEqual(400);
    expect(estimate.body.error?.message ?? JSON.stringify(estimate.body)).toMatch(/could not reach|internet/i);
    expect(takeOutboundAttempts()).toEqual(["build-metadata.protomaps.dev"]);
  });
});
