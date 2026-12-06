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
import type { ModelServerPlace, SettingRight } from "@outpost/shared";
import { AppError } from "../../core/errors.ts";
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

const linkLocal = new net.BlockList();
linkLocal.addSubnet("169.254.0.0", 16, "ipv4");
linkLocal.addSubnet("fe80::", 10, "ipv6");
// Where cloud machines keep their own settings, outside the link-local range.
linkLocal.addAddress("fd00:ec2::254", "ipv6");
linkLocal.addAddress("100.100.100.200", "ipv4");
const SETTINGS_NAMES = new Set(["metadata", "metadata.google.internal", "metadata.goog", "instance-data", "instance-data.ec2.internal"]);

/** "0.0.0.0" and "::" are where a server listens; asked for, they reach this computer. */
const unspecified = new net.BlockList();
unspecified.addSubnet("0.0.0.0", 8, "ipv4");
unspecified.addAddress("::", "ipv6");

const bare = (hostname: string) => {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host)?.[1] ?? host;
};
const inList = (list: net.BlockList, address: string) => {
  const family = net.isIP(address);
  return family !== 0 && list.check(address, family === 4 ? "ipv4" : "ipv6");
};

/** Whether a host, spelt or looked up, is one Outpost never sends a request to. */
function isNeverUsed(hostname: string): boolean {
  const host = bare(hostname);
  return inList(linkLocal, host) || SETTINGS_NAMES.has(host);
}

const neverUsed = (host: string) =>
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

type Lookup = (hostname: string) => Promise<Array<{ address: string }>>;
const systemLookup: Lookup = (hostname) => dns.promises.lookup(hostname, { all: true });

/**
 * Called just before every request to the model server. Throws when the address is on
 * the internet and that has not been allowed, looking a name up so that the answer does
 * not depend on how it is spelt. A name that cannot be looked up is left for the request
 * itself to report as unreachable.
 */
export async function assertOwnNetwork(address: ModelServerAddress, allowRemote: boolean, lookup: Lookup = systemLookup): Promise<void> {
  const hostname = new URL(address.base).hostname.replace(/^\[|\]$/g, "");
  if (isNeverUsed(hostname)) throw new AppError("forbidden", neverUsed(address.host));
  const refusal = placeRefusal(address, allowRemote);
  if (refusal) throw new AppError("forbidden", refusal);
  if (net.isIP(hostname)) return;
  const found = await lookup(hostname).catch(() => []);
  // Looked up even where the internet is allowed: a name may lead to a link-local address.
  if (found.some((entry) => isNeverUsed(entry.address))) throw new AppError("forbidden", neverUsed(address.host));
  if (!allowRemote && found.some((entry) => placeOf(entry.address) === "elsewhere"))
    throw new AppError("forbidden", notYourNetwork(address.host));
}

/** Where a model server usually listens on this computer: Ollama, LM Studio and llama.cpp's server, under /v1. */
const USUAL_PORTS = ["11434", "1234", "9931"];
const USUAL_HOSTS = ["127.0.0.1", "localhost", "[::1]", "host.docker.internal"];
export const USUAL_MODEL_SERVERS: readonly string[] = USUAL_HOSTS.flatMap((host) => USUAL_PORTS.map((port) => `http://${host}:${port}/v1`));

/**
 * Whether setting this address is held to the computer Outpost runs on: it is on this
 * computer (by its spelling, or a name that leads there), and it is not where a model
 * server usually listens nor one of `usual` (the addresses whoever starts Outpost listed).
 * A device on the network could otherwise have Outpost send requests to programs on this
 * computer that answer only to it. An address that cannot be read is left to the
 * setting's own check.
 */
export async function heldToThisComputer(value: string, usual: readonly string[], lookup: Lookup = systemLookup): Promise<boolean> {
  let address: ModelServerAddress;
  try {
    address = parseModelServerAddress(value);
  } catch {
    return false;
  }
  if (USUAL_MODEL_SERVERS.includes(address.base) || usual.includes(address.base)) return false;
  const host = bare(new URL(address.base).hostname);
  const here = (candidate: string) => placeOf(candidate) === "this-computer" || inList(unspecified, bare(candidate));
  if (here(host)) return true;
  if (net.isIP(host)) return false;
  const found = await lookup(host).catch(() => []);
  return found.some((entry) => here(entry.address));
}

const SERVER_NAMES: Record<string, string> = {
  "answers.endpoint": "The model server's address",
  "search.semantic.endpoint": "The embedding server's address",
};

/**
 * Throws when a settings change sets a model or embedding server's address that is held to
 * this computer (`heldToThisComputer`) and the request may not change such a setting
 * (`core/setting-right.ts`). A value the same as the one saved is not a change.
 */
export async function assertMaySetServers(
  patch: Record<string, unknown>,
  saved: (key: string) => unknown,
  usual: readonly string[],
  right: () => SettingRight,
  lookup: Lookup = systemLookup,
): Promise<void> {
  for (const [key, name] of Object.entries(SERVER_NAMES)) {
    const value = patch[key];
    if (typeof value !== "string" || value.trim() === saved(key)) continue;
    if (!(await heldToThisComputer(value, usual, lookup))) continue;
    const allowed = right();
    if (allowed.allowed) continue;
    throw heldToComputerRefusal(
      `${name}, ${parseModelServerAddress(value).host}, is on this computer but not where a model server usually listens (Ollama on port 11434, LM Studio on 1234, llama.cpp on 9931, each ending in /v1). An address like that can only be set`,
      "other programs on that computer may answer only to it",
      allowed.inContainer,
    );
  }
}
