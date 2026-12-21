/**
 * How requests reach a model or embedding server: the one way out to it, for answers,
 * chat, model lists and search by meaning.
 *
 * The address was checked when it was saved and is checked again before each request
 * (model-server-address.ts). This holds the request itself to the same rules on the address it actually
 * connects to: a name is checked on what it is looked up to as the connection is made, and
 * an address written as an IP address is checked as it is, before anything is sent. So an
 * address saved before these rules existed is held to them too.
 *
 *  - never a link-local address, nor where a cloud machine keeps its own settings;
 *  - never this computer or a service beside Outpost, unless the saved address is itself
 *    on this computer or such a service (which is set at the computer, or is where a model
 *    server usually listens). A name on the network that comes to lead back here is refused.
 */
import net from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { AppError } from "./errors.ts";
import {
  addressesHere,
  bare,
  isNeverUsed,
  type ModelServerAddress,
  modelServerResolver,
  neverUsed,
  runsInContainer,
  savedHere as writtenHere,
} from "./model-server-address.ts";

class RefusedConnection extends AppError {}

/** How to write a model server on this computer: by its loopback address, or in a container by Docker's name for the computer. */
const writtenAsHere = () =>
  runsInContainer()
    ? "write its address with host.docker.internal in place of the name, for example http://host.docker.internal:11434/v1 (Outpost runs in a container, where 127.0.0.1 is the container itself)"
    : "write its address with 127.0.0.1 or localhost in place of the name, for example http://127.0.0.1:11434/v1";

const leadsHere = (host: string) =>
  new RefusedConnection(
    "forbidden",
    `Outpost did not connect to ${host}, because that name leads to this computer, or to a service Outpost runs beside it. For a model server on this computer, ${writtenAsHere()}.`,
  );

/**
 * An address written as an IP address that is refused for being here can only be a service's:
 * one on this computer itself counts as saved on this computer.
 */
const serviceAddress = (host: string) =>
  new RefusedConnection(
    "forbidden",
    `Outpost did not connect to ${host}: it is the address of a service Outpost runs beside it (named in OUTPOST_KIWIX_URL or OUTPOST_VALHALLA_URL), not a model server. Enter the address of your model server.`,
  );

/** The addresses that may be connected to, of those given; throws when none may. */
async function allowed(addresses: string[], savedHere: boolean, shown: string, written = false): Promise<string[]> {
  let usable = addresses.filter((address) => !isNeverUsed(address));
  if (usable.length === 0) throw new RefusedConnection("forbidden", neverUsed(shown));
  if (!savedHere) {
    const here = await addressesHere(usable);
    usable = usable.filter((_, index) => !here[index]);
    if (usable.length === 0) throw written ? serviceAddress(shown) : leadsHere(shown);
  }
  return usable;
}

async function connectable(hostname: string, savedHere: boolean, shown: string): Promise<Array<{ address: string; family: number }>> {
  const found = await modelServerResolver()(hostname);
  if (found.length === 0) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" });
  const usable = await allowed(
    found.map((entry) => entry.address),
    savedHere,
    shown,
  );
  return usable.map((address) => ({ address, family: net.isIP(address) }));
}

/** One agent for each saved address in use; the oldest is closed once there are more than a few. */
const MOST_AGENTS = 4;
const agents = new Map<string, Agent>();

function agentFor(address: ModelServerAddress, savedHere: boolean): Agent {
  const key = `${new URL(address.base).host}|${savedHere}`;
  const kept = agents.get(key);
  if (kept) {
    // Most recently used last, so that the one closed is the one longest unused.
    agents.delete(key);
    agents.set(key, kept);
    return kept;
  }
  const agent = new Agent({
    connect: {
      lookup(hostname, _options, callback) {
        connectable(hostname, savedHere, address.host).then(
          (addresses) => callback(null, addresses as never),
          (error: Error) => callback(error as NodeJS.ErrnoException, [] as never),
        );
      },
    },
  });
  agents.set(key, agent);
  while (agents.size > MOST_AGENTS) {
    const [oldest, old] = agents.entries().next().value!;
    agents.delete(oldest);
    // Requests still under way on it finish; it takes no new ones.
    old.close().catch(() => {});
  }
  return agent;
}

/** How many agents are kept, for tests. */
export const agentsKept = (): number => agents.size;

/** A refusal from the connection's own check, found under the error the request failed with. */
function refusalIn(error: unknown): AppError | undefined {
  for (let cause: unknown = error, depth = 0; cause && depth < 6; depth += 1) {
    if (cause instanceof RefusedConnection) return cause;
    cause = (cause as { cause?: unknown }).cause;
  }
  return undefined;
}

/** `fetch` for requests to this model or embedding server, connected only as the rules above allow. */
export function modelServerFetch(address: ModelServerAddress): typeof globalThis.fetch {
  return async (input, init) => {
    // Asked at each request: in a container it may look up where Docker's name for the computer leads (kept a minute).
    const savedHere = await writtenHere(new URL(address.base).hostname);
    const host = bare(new URL(input instanceof Request ? input.url : String(input)).hostname);
    // A connection to an IP address is not looked up, so it is checked here.
    if (net.isIP(host)) await allowed([host], savedHere, address.host, true);
    try {
      return (await undiciFetch(
        input as never,
        { ...(init as object), dispatcher: agentFor(address, savedHere) } as never,
      )) as unknown as Response;
    } catch (error) {
      throw refusalIn(error) ?? error;
    }
  };
}
