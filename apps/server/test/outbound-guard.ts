/**
 * Keeps a server under test on this computer (outpost-47jp). Installed in every server test process (no-outbound.ts,
 * loaded for every test file, and by `createTestApp`) and in every server the end-to-end suite starts
 * (e2e/tools/no-outbound.mjs, by `node --import`). Product code never loads it: there is no switch to turn it on, so it
 * cannot be on by accident in a real server, and a real server behaves as it always did.
 *
 * Once installed, the process may connect only to this computer (loopback, or an address of one of its own interfaces):
 * - a TCP connection (net, tls, http, undici, Node's fetch: every one goes through `net.Socket.prototype.connect`) to
 *   an address that is not loopback is refused before it is made, and a name that is not `localhost` is refused before
 *   it is looked up, so that no query leaves for the network's name server either;
 * - a name looked up with `dns` (lookup, the resolver's queries, and asking a name for an address) that is not
 *   loopback is refused without asking;
 * - a UDP datagram to anywhere but loopback is refused.
 * The refusal says which host was asked for, and the attempt is recorded for the harness to fail the test with.
 *
 * A name a test's own lookup answers (`lookup` given to a connection, or `dns.lookup` stood in for by the test) is
 * allowed when every address it gives is loopback: the stand-ins for a publisher's host work as before.
 */
import dgram from "node:dgram";
import dns from "node:dns";
import net from "node:net";
import os from "node:os";

/** Where the attempts are told as they are refused: the test harness writes them down. */
type Listener = (attempt: string) => void;

const listeners: Listener[] = [];
const INSTALLED = Symbol.for("outpost.test.outbound-guard");

/** This computer's own addresses, on every interface, read again at most once a second (a VPN may come and go). */
let own: { at: number; addresses: Set<string> } = { at: 0, addresses: new Set() };
function ownAddresses(): Set<string> {
  if (Date.now() - own.at > 1_000) {
    const addresses = new Set<string>();
    for (const entries of Object.values(os.networkInterfaces()))
      for (const entry of entries ?? []) addresses.add(entry.address.toLowerCase());
    own = { at: Date.now(), addresses };
  }
  return own.addresses;
}

/**
 * Whether an address or name is this computer: 127.0.0.0/8, ::1, the unspecified address, an address of one of its
 * own interfaces (what reaches it there never leaves it: a test of "this computer at its network address"), or the
 * name `localhost`. No other name: one is looked up before anything is known of it.
 */
export function isLoopback(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (bare === "localhost") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(bare);
  const v4 = mapped ? mapped[1]! : bare;
  if (net.isIPv4(v4)) return v4.startsWith("127.") || v4 === "0.0.0.0" || ownAddresses().has(v4);
  // An address scoped to an interface ("fe80::1%en0") is this computer's when the address is one of its own.
  const unscoped = bare.split("%")[0]!;
  if (net.isIPv6(unscoped))
    return unscoped === "::1" || unscoped === "::" || /^(0+:){7}0*1$/.test(unscoped) || ownAddresses().has(unscoped);
  return false;
}

function refusal(code: string, what: string): Error {
  return Object.assign(
    new Error(
      `${what}: refused by Outpost's test harness, which lets a server under test reach only this computer (apps/server/test/outbound-guard.ts). Point the test at a local stand-in.`,
    ),
    { code, errno: code === "ECONNREFUSED" ? -61 : -3008 },
  );
}

function tell(attempt: string): void {
  for (const listener of listeners) listener(attempt);
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address?: string | dns.LookupAddress[], family?: number) => void;
type LookupFunction = (hostname: string, options: dns.LookupOptions, callback: LookupCallback) => void;

/**
 * Starts refusing every connection, name lookup and datagram that is not to this computer. `listener`, if given, is told
 * of each attempt ("host:port" or "name") as it is refused. Installing again only adds the listener.
 */
export function guardOutbound(listener?: Listener): void {
  if (listener) listeners.push(listener);
  const state = globalThis as unknown as Record<symbol, boolean>;
  if (state[INSTALLED]) return;
  state[INSTALLED] = true;

  // ── Names ──────────────────────────────────────────────────────────────────
  const lookup = dns.lookup as unknown as LookupFunction;
  const guardedLookup = function lookupGuarded(hostname: string, options: unknown, callback?: unknown) {
    const done = (typeof options === "function" ? options : callback) as LookupCallback;
    if (typeof hostname === "string" && hostname !== "" && !isLoopback(hostname) && net.isIP(hostname) === 0) {
      tell(hostname);
      process.nextTick(() => done(refusal("ENOTFOUND", `Looking up ${hostname}`)));
      return;
    }
    if (net.isIP(hostname) !== 0 && !isLoopback(hostname)) {
      tell(hostname);
      process.nextTick(() => done(refusal("ECONNREFUSED", `Connecting to ${hostname}`)));
      return;
    }
    return (lookup as (...args: unknown[]) => void)(hostname, options, callback);
  };
  dns.lookup = guardedLookup as unknown as typeof dns.lookup;
  const promiseLookup = dns.promises.lookup;
  dns.promises.lookup = (async (hostname: string, options?: unknown) => {
    if (!isLoopback(hostname)) {
      tell(hostname);
      throw refusal(net.isIP(hostname) ? "ECONNREFUSED" : "ENOTFOUND", `Looking up ${hostname}`);
    }
    return (promiseLookup as (...args: unknown[]) => Promise<unknown>)(hostname, options);
  }) as typeof dns.promises.lookup;

  // Asking a name server anything (c-ares), or asking what an address is called, sends a query: none but for loopback.
  const QUERIES = [
    "resolve",
    "resolve4",
    "resolve6",
    "resolveAny",
    "resolveCaa",
    "resolveCname",
    "resolveMx",
    "resolveNaptr",
    "resolveNs",
    "resolvePtr",
    "resolveSoa",
    "resolveSrv",
    "resolveTxt",
    "reverse",
  ] as const;
  const guardQueries = (target: Record<string, unknown>, promised: boolean) => {
    for (const name of QUERIES) {
      const original = target[name];
      if (typeof original !== "function") continue;
      target[name] = function queryGuarded(this: unknown, host: string, ...rest: unknown[]) {
        if (!isLoopback(String(host))) {
          tell(String(host));
          const error = refusal("ENOTFOUND", `Asking a name server about ${host}`);
          if (promised) return Promise.reject(error);
          const callback = rest.at(-1);
          if (typeof callback === "function") process.nextTick(() => (callback as (e: Error) => void)(error));
          return;
        }
        return (original as (...args: unknown[]) => unknown).call(this, host, ...rest);
      };
    }
  };
  guardQueries(dns as unknown as Record<string, unknown>, false);
  guardQueries(dns.promises as unknown as Record<string, unknown>, true);
  guardQueries(dns.Resolver.prototype as unknown as Record<string, unknown>, false);
  guardQueries(dns.promises.Resolver.prototype as unknown as Record<string, unknown>, true);
  const lookupService = dns.lookupService;
  dns.lookupService = function lookupServiceGuarded(address: string, port: number, callback: (...args: unknown[]) => void) {
    if (!isLoopback(address)) {
      tell(address);
      process.nextTick(() => callback(refusal("ENOTFOUND", `Asking what ${address} is called`)));
      return;
    }
    return lookupService(address, port, callback as never);
  } as typeof dns.lookupService;
  const promiseLookupService = dns.promises.lookupService;
  dns.promises.lookupService = (async (address: string, port: number) => {
    if (!isLoopback(address)) {
      tell(address);
      throw refusal("ENOTFOUND", `Asking what ${address} is called`);
    }
    return promiseLookupService(address, port);
  }) as typeof dns.promises.lookupService;

  // ── Connections ────────────────────────────────────────────────────────────
  const connect = net.Socket.prototype.connect;
  /** A lookup whose every answer must be loopback: a test's own stand-in for a name may answer only with this computer. */
  const onlyLoopback =
    (given: LookupFunction | undefined, port: unknown): LookupFunction =>
    (hostname, options, callback) =>
      (given ?? (dns.lookup as unknown as LookupFunction))(hostname, options, (error, address, family) => {
        if (error) return callback(error, address, family);
        const addresses = Array.isArray(address) ? address.map((entry) => entry.address) : [String(address)];
        const outside = addresses.find((entry) => !isLoopback(entry));
        if (outside !== undefined) {
          tell(`${hostname}:${port}`);
          return callback(
            refusal("ECONNREFUSED", `Connecting to ${hostname} (${outside}) on port ${port}`),
            Array.isArray(address) ? [] : undefined,
          );
        }
        callback(null, address, family);
      });

  // biome-ignore lint/suspicious/noExplicitAny: the arguments are passed through as they came
  net.Socket.prototype.connect = function connectGuarded(this: net.Socket, ...args: any[]) {
    // `net.connect` hands its arguments over gathered into one list; a direct call may give them loose.
    let options: Record<string, unknown>;
    if (Array.isArray(args[0])) options = args[0][0];
    else if (args[0] && typeof args[0] === "object") options = args[0];
    else if (typeof args[0] === "string" && !/^\d+$/.test(args[0])) return connect.apply(this, args as never);
    else {
      // (port, host, listener) as loose arguments: gathered here, so that the host can be held to the rule.
      const listener = args.find((arg) => typeof arg === "function");
      options = { port: args[0], ...(typeof args[1] === "string" ? { host: args[1] } : {}) };
      args = listener ? [options, listener] : [options];
    }
    if (typeof options.path === "string") return connect.apply(this, args as never);
    const host = typeof options.host === "string" && options.host !== "" ? options.host : "localhost";
    if (isLoopback(host)) return connect.apply(this, args as never);
    if (net.isIP(host.replace(/^\[|\]$/g, "")) !== 0) {
      tell(`${host}:${options.port}`);
      const refused = refusal("ECONNREFUSED", `Connecting to ${host} on port ${options.port}`);
      process.nextTick(() => this.destroy(refused));
      return this;
    }
    // A name: looked up only by a lookup that may answer with this computer and nothing else.
    options.lookup = onlyLoopback(options.lookup as LookupFunction | undefined, options.port);
    return connect.apply(this, args as never);
  } as typeof connect;

  // ── Datagrams ──────────────────────────────────────────────────────────────
  const send = dgram.Socket.prototype.send;
  // biome-ignore lint/suspicious/noExplicitAny: the arguments are passed through as they came
  dgram.Socket.prototype.send = function sendGuarded(this: dgram.Socket, ...args: any[]) {
    const address = args.slice(1).find((arg) => typeof arg === "string") as string | undefined;
    if (address !== undefined && !isLoopback(address)) {
      tell(address);
      const error = refusal("ECONNREFUSED", `Sending a datagram to ${address}`);
      const callback = args.at(-1);
      if (typeof callback === "function") process.nextTick(() => callback(error));
      else process.nextTick(() => this.emit("error", error));
      return;
    }
    return (send as (...a: unknown[]) => void).apply(this, args);
  } as typeof send;
  const dgramConnect = dgram.Socket.prototype.connect;
  dgram.Socket.prototype.connect = function dgramConnectGuarded(this: dgram.Socket, port: number, address?: unknown, callback?: unknown) {
    const host = typeof address === "string" ? address : "localhost";
    if (!isLoopback(host)) {
      tell(`${host}:${port}`);
      const error = refusal("ECONNREFUSED", `Sending datagrams to ${host} on port ${port}`);
      process.nextTick(() => this.emit("error", error));
      return;
    }
    return (dgramConnect as (...a: unknown[]) => void).call(this, port, address, callback);
  } as typeof dgramConnect;
}
