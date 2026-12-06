/**
 * The address of the model server, and what Outpost will and will not do with it.
 *
 * The address is a setting, a person typed it, and Outpost talks to that address and to
 * nothing else. There is no list of allowed hosts: a model on another machine of your
 * own (a desktop with a graphics card, a box reached over a private network) is a
 * legitimate thing to point at.
 *
 * What is checked, here and in the provider:
 *
 *  - the server is on this computer or a private network, unless whoever starts Outpost
 *    set `OUTPOST_ALLOW_REMOTE_MODEL_SERVER`. Outpost has no accounts, so anyone who can
 *    open it can change a setting; without this rule that is enough to have passages
 *    from the library sent to a server on the internet. A name is looked up just before
 *    each use, so one that sounds local and resolves elsewhere is caught too;
 *  - only `http` and `https`;
 *  - no user name or password in the address (it would end up in messages and logs);
 *  - no query string or fragment;
 *  - redirects are refused, so the server that was named cannot hand the question on
 *    to one that was not;
 *  - never a link-local address (169.254.0.0/16, fe80::/10) or a name a cloud machine
 *    keeps its own settings at, spelt or looked up: no model server is found there;
 *  - an address on this computer other than where a model server usually listens is set
 *    only at this computer, or with OUTPOST_ALLOW_REMOTE_SETTINGS (`heldToThisComputer`,
 *    checked by the settings route), because other programs on this computer may answer
 *    only to it.
 *
 * And the address is described back to the person in plain words (this computer, your
 * network, somewhere else), so that pointing it somewhere else is something they can
 * see they have done.
 */
import dns from "node:dns";
import net from "node:net";
import os from "node:os";
import type { ModelServerPlace, SettingRight } from "@outpost/shared";
import { AppError } from "../../core/errors.ts";
import { isNeverContacted } from "../../core/http.ts";
import { heldToComputerRefusal } from "../../core/setting-right.ts";

export interface ModelServerAddress {
  /** Where requests go: scheme, host, port and path, without a trailing slash. Ends in `/v1` for the usual servers. */
  base: string;
  /** Host and port, for showing to people. */
  host: string;
  place: ModelServerPlace;
}

const loopback = new net.BlockList();
loopback.addSubnet("127.0.0.0", 8, "ipv4");
loopback.addAddress("::1", "ipv6");

const privateRanges = new net.BlockList();
privateRanges.addSubnet("10.0.0.0", 8, "ipv4");
privateRanges.addSubnet("172.16.0.0", 12, "ipv4");
privateRanges.addSubnet("192.168.0.0", 16, "ipv4");
privateRanges.addSubnet("169.254.0.0", 16, "ipv4");
// Carrier-grade NAT space, which is where Tailscale and similar private networks put machines.
privateRanges.addSubnet("100.64.0.0", 10, "ipv4");
privateRanges.addSubnet("fc00::", 7, "ipv6");
privateRanges.addSubnet("fe80::", 10, "ipv6");

/** "0.0.0.0" and "::" are where a server listens; asked for, they reach this computer. */
const unspecified = new net.BlockList();
unspecified.addSubnet("0.0.0.0", 8, "ipv4");
unspecified.addAddress("::", "ipv6");

export const bare = (hostname: string) => {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host)?.[1] ?? host;
};
const inList = (list: net.BlockList, address: string) => {
  const family = net.isIP(address);
  return family !== 0 && list.check(address, family === 4 ? "ipv4" : "ipv6");
};

/** Whether a host, spelt or looked up, is one Outpost never sends a request to (core/http.ts). */
export const isNeverUsed = (hostname: string): boolean => isNeverContacted(bare(hostname));

export const neverUsed = (host: string) =>
  `Outpost does not send requests to ${host}: it is a link-local address, or one where a machine keeps its own settings, and no model server is found there. Use the address of the model server on this computer or on your network.`;

/** Where a host is, from its spelling alone. Names are never looked up. */
export function placeOf(hostname: string): ModelServerPlace {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const family = net.isIP(host);
  if (family === 4 || family === 6) {
    const type = family === 4 ? "ipv4" : "ipv6";
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
    if (mapped) return placeOf(mapped[1]!);
    if (loopback.check(host, type)) return "this-computer";
    return privateRanges.check(host, type) ? "local-network" : "elsewhere";
  }
  if (host === "localhost" || host.endsWith(".localhost")) return "this-computer";
  // What Docker calls the machine a container runs on.
  if (host === "host.docker.internal") return "this-computer";
  // A bare name, or one in a zone that only exists on a home or office network.
  if (!host.includes(".") || /\.(local|lan|home|internal|home\.arpa)$/.test(host)) return "local-network";
  return "elsewhere";
}

export function parseModelServerAddress(value: string): ModelServerAddress {
  const text = value.trim();
  if (!text) throw new AppError("bad_request", "Enter the address of your model server, for example http://127.0.0.1:11434/v1.");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new AppError("bad_request", `"${text}" is not an address. It should look like http://127.0.0.1:11434/v1.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AppError("bad_request", "The model server's address must start with http:// or https://.");
  }
  if (url.username || url.password) {
    throw new AppError("bad_request", "Leave the user name and password out of the model server's address. Outpost does not send them.");
  }
  if (url.search || url.hash) {
    throw new AppError("bad_request", "The model server's address must not contain ? or #.");
  }
  // Ollama, llama.cpp and LM Studio all serve the OpenAI-compatible API under /v1; an
  // address typed without a path means that.
  const path = url.pathname.replace(/\/+$/, "") || "/v1";
  if (isNeverUsed(url.hostname)) throw new AppError("bad_request", neverUsed(url.host));
  return { base: `${url.origin}${path}`, host: url.host, place: placeOf(url.hostname) };
}

export const REMOTE_MODEL_SERVER_OPTION = "OUTPOST_ALLOW_REMOTE_MODEL_SERVER";

const notYourNetwork = (host: string) =>
  `The model server's address, ${host}, is on the internet, not on this computer or your own network. Outpost sends your question and passages from your library only to a machine on your own network. If this server is yours, whoever starts Outpost can allow it with ${REMOTE_MODEL_SERVER_OPTION}=true.`;

/** Why this address may not be used, judged from its spelling; null when it may. */
export function placeRefusal(address: ModelServerAddress, allowRemote: boolean): string | null {
  return !allowRemote && address.place === "elsewhere" ? notYourNetwork(address.host) : null;
}

export type Lookup = (hostname: string) => Promise<Array<{ address: string }>>;
const systemLookup: Lookup = (hostname) => dns.promises.lookup(hostname, { all: true });
let resolver: Lookup = systemLookup;

/** How names are looked up for model servers. Tests give their own, so that nothing is looked up on a real network. */
export function setModelServerResolver(next: Lookup | undefined): void {
  resolver = next ?? systemLookup;
}
export const modelServerResolver = (): Lookup => resolver;

/** How long a look-up may take before Outpost carries on without its answer: a quiet network must not hold a save. */
export const LOOKUP_LIMIT_MS = 2000;

/** The addresses a name leads to, or none when it cannot be looked up in time. */
async function lookUp(hostname: string, lookup: Lookup): Promise<string[]> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<Array<{ address: string }>>((resolve) => {
    timer = setTimeout(() => resolve([]), LOOKUP_LIMIT_MS);
  });
  try {
    const found = await Promise.race([lookup(hostname).catch(() => []), late]);
    return found.map((entry) => bare(entry.address));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Called just before every request to the model server. Throws when the address is on
 * the internet and that has not been allowed, looking a name up so that the answer does
 * not depend on how it is spelt. A name that cannot be looked up is left for the request
 * itself to report as unreachable. The request itself is checked again on the address it
 * connects to (connect.ts).
 */
export async function assertOwnNetwork(address: ModelServerAddress, allowRemote: boolean, lookup: Lookup = resolver): Promise<void> {
  const hostname = bare(new URL(address.base).hostname);
  if (isNeverUsed(hostname)) throw new AppError("forbidden", neverUsed(address.host));
  const refusal = placeRefusal(address, allowRemote);
  if (refusal) throw new AppError("forbidden", refusal);
  if (net.isIP(hostname)) return;
  const found = await lookUp(hostname, lookup);
  // Looked up even where the internet is allowed: a name may lead to a link-local address.
  if (found.some(isNeverUsed)) throw new AppError("forbidden", neverUsed(address.host));
  if (!allowRemote && found.some((entry) => placeOf(entry) === "elsewhere")) throw new AppError("forbidden", notYourNetwork(address.host));
}

/**
 * The services Outpost runs beside it, which only it is meant to reach, as whoever starts
 * Outpost named them (`config.sideServices`: OUTPOST_KIWIX_URL and OUTPOST_VALHALLA_URL when
 * set; in Docker, `http://kiwix:8080` and `http://valhalla:8002`, reachable only from
 * Outpost's container). They count as this computer, by name and by the addresses their
 * names lead to. An installation that names none looks nothing up for them.
 */
const services = new Set<string>();
export function setThisComputersServices(urls: readonly string[]): void {
  services.clear();
  knownServices.clear();
  for (const url of urls) {
    try {
      services.add(bare(new URL(url).hostname));
    } catch {
      // Not an address; nothing to add.
    }
  }
}

/**
 * The addresses a service's name led to, kept a minute. A name that could not be looked up
 * is not kept: it is asked again at the next check, and until it answers the service has
 * no address to match (nothing answers there for it either).
 */
const SERVICES_KNOWN_FOR_MS = 60_000;
/** A failed or empty look-up is remembered too, for less time: a service that is not running must not cost a look-up on every check. */
export const SERVICE_FAILURE_KEPT_MS = 15_000;
const knownServices = new Map<string, { at: number; lookup: Lookup; addresses: string[] }>();

async function serviceAddresses(lookup: Lookup): Promise<Set<string>> {
  const addresses = new Set<string>();
  for (const name of services) {
    if (net.isIP(name)) {
      addresses.add(name);
      continue;
    }
    const known = knownServices.get(name);
    const keptFor = known && known.addresses.length > 0 ? SERVICES_KNOWN_FOR_MS : SERVICE_FAILURE_KEPT_MS;
    if (known && known.lookup === lookup && Date.now() - known.at < keptFor) {
      for (const address of known.addresses) addresses.add(address);
      continue;
    }
    const found = await lookUp(name, lookup);
    knownServices.set(name, { at: Date.now(), lookup, addresses: found });
    for (const address of found) addresses.add(address);
  }
  return addresses;
}

type Interfaces = () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;
let interfaces: Interfaces = () => os.networkInterfaces();
/** This computer's network interfaces. Tests give their own. */
export function setThisComputersInterfaces(next: Interfaces | undefined): void {
  interfaces = next ?? (() => os.networkInterfaces());
}
const ownAddresses = (): Set<string> =>
  new Set(
    Object.values(interfaces())
      .flat()
      .filter((entry): entry is os.NetworkInterfaceInfo => Boolean(entry))
      .map((entry) => bare(entry.address)),
  );

/** This computer's own name, which some systems give a loopback address of its own (127.0.1.1). */
const ownNames = (): string[] => {
  const name = os.hostname().toLowerCase();
  return [name, `${name}.local`];
};

/** This computer without looking anything up: loopback, 0.0.0.0, Docker's name for it, its own name, or one of its own addresses. */
function hereAsWritten(host: string): boolean {
  return (
    placeOf(host) === "this-computer" ||
    inList(unspecified, host) ||
    ownNames().includes(host) ||
    (net.isIP(host) !== 0 && ownAddresses().has(host))
  );
}

/** Whether a host is this computer, or a service beside Outpost, as it is written. */
export function spelledHere(hostname: string): boolean {
  const host = bare(hostname);
  return services.has(host) || hereAsWritten(host);
}

/** Whether each address (connected to, written, or looked up) is this computer or a service beside Outpost. */
export async function addressesHere(addresses: readonly string[], lookup: Lookup = resolver): Promise<boolean[]> {
  const plain = addresses.map(bare);
  const local = plain.map(hereAsWritten);
  if (local.every(Boolean) || services.size === 0) return local;
  const known = await serviceAddresses(lookup);
  return plain.map((address, index) => local[index]! || known.has(address));
}

/** Where a model server usually listens: Ollama, LM Studio and llama.cpp's server, under /v1. */
const USUAL_PORTS = ["11434", "1234", "9931"];
const atUsualPort = (address: ModelServerAddress) => {
  const url = new URL(address.base);
  return url.protocol === "http:" && USUAL_PORTS.includes(url.port);
};
const atUsualPlace = (address: ModelServerAddress) => atUsualPort(address) && new URL(address.base).pathname === "/v1";

/** Whether a host is a service beside Outpost ("service"), otherwise this computer ("here"), or neither. */
async function whereIs(host: string, place: ModelServerPlace, allowRemote: boolean, lookup: Lookup): Promise<"service" | "here" | null> {
  if (services.has(host)) return "service";
  if (hereAsWritten(host)) return "here";
  if (services.size > 0 && net.isIP(host)) return (await serviceAddresses(lookup)).has(host) ? "service" : null;
  if (net.isIP(host)) return null;
  // A name on the internet is never contacted unless that was allowed: what it leads to cannot matter.
  if (!allowRemote && place === "elsewhere") return null;
  const found = await lookUp(host, lookup);
  if (found.length === 0) return null;
  if (services.size > 0) {
    const known = await serviceAddresses(lookup);
    if (found.some((address) => known.has(address))) return "service";
  }
  return found.some(hereAsWritten) ? "here" : null;
}

/**
 * Whether setting this address is held to the computer Outpost runs on. It is when it is a
 * service beside Outpost (by name, or a name or address that leads there), or when it is
 * on this computer (by its spelling, one of its own addresses, or a name that leads there)
 * and is not where a model server usually listens (ports 11434, 1234 and 9931, under /v1).
 * One of `usual` (the addresses whoever starts Outpost listed) is never held. A device on
 * the network could otherwise have Outpost send requests to programs on this computer that
 * answer only to it.
 *
 * Nothing is looked up where the answer cannot change the outcome: an address that cannot
 * be read is left to the setting's own check, and a name on the internet is never
 * contacted unless `allowRemote`.
 */
export async function heldToThisComputer(
  value: string,
  usual: readonly string[],
  allowRemote: boolean,
  lookup: Lookup = resolver,
): Promise<boolean> {
  let address: ModelServerAddress;
  try {
    address = parseModelServerAddress(value);
  } catch {
    return false;
  }
  if (usual.includes(address.base)) return false;
  const where = await whereIs(bare(new URL(address.base).hostname), address.place, allowRemote, lookup);
  return where === "service" || (where === "here" && !atUsualPlace(address));
}

const SERVER_NAMES: Record<string, string> = {
  "answers.endpoint": "The model server's address",
  "search.semantic.endpoint": "The embedding server's address",
};

/**
 * Throws when a settings change sets a model or embedding server's address that is held to
 * this computer (`heldToThisComputer`) and the request may not change such a setting
 * (`core/setting-right.ts`). A value the same as the one saved is not a change, and nothing
 * is looked up for a request that may change it anyway.
 */
export async function assertMaySetServers(
  patch: Record<string, unknown>,
  saved: (key: string) => unknown,
  usual: readonly string[],
  right: () => SettingRight,
  allowRemote: boolean,
  lookup: Lookup = resolver,
): Promise<void> {
  for (const [key, name] of Object.entries(SERVER_NAMES)) {
    const value = patch[key];
    if (typeof value !== "string" || value.trim() === saved(key)) continue;
    const allowed = right();
    if (allowed.allowed) return;
    if (!(await heldToThisComputer(value, usual, allowRemote, lookup))) continue;
    const address = parseModelServerAddress(value);
    const lead = atUsualPort(address)
      ? `${name}, ${address.base}, is on this computer at a model server's usual port but does not end in /v1, as such an address does (for example http://127.0.0.1:11434/v1). Any other address on this computer can only be set`
      : `${name}, ${address.host}, is on this computer but not where a model server usually listens (Ollama on port 11434, LM Studio on 1234, llama.cpp on 9931, each ending in /v1). An address like that can only be set`;
    throw heldToComputerRefusal(lead, "other programs on that computer may answer only to it", allowed.inContainer);
  }
}
