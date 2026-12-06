/**
 * How requests reach a model or embedding server: the one way out to it, for answers,
 * chat, model lists and search by meaning.
 *
 * The address was checked when it was saved and is checked again before each request
 * (address.ts). This holds the request itself to the same rules on the address it actually
 * connects to, looked up as the connection is made:
 *
 *  - never a link-local address, nor where a cloud machine keeps its own settings;
 *  - never this computer or a service beside Outpost, unless the saved address is itself
 *    on this computer (which is set at the computer, or is where a model server usually
 *    listens). A name on the network that comes to lead back here is refused.
 *
 * An address written as an IP address is not looked up, and was held to the same rules
 * when it was saved.
 */
import net from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { AppError } from "../../core/errors.ts";
import { addressesHere, isNeverUsed, type ModelServerAddress, modelServerResolver, neverUsed, spelledHere } from "./address.ts";

class RefusedConnection extends AppError {}

const leadsHere = (host: string) =>
  new RefusedConnection(
    "forbidden",
    `Outpost did not connect to ${host}: the name leads to this computer, and an address on this computer is set as one (127.0.0.1 or localhost), at the computer Outpost runs on.`,
  );

async function connectable(hostname: string, savedHere: boolean, shown: string): Promise<Array<{ address: string; family: number }>> {
  const found = await modelServerResolver()(hostname);
  if (found.length === 0) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" });
  let usable = found.map((entry) => entry.address).filter((address) => !isNeverUsed(address));
  if (usable.length === 0) throw new RefusedConnection("forbidden", neverUsed(shown));
  if (!savedHere) {
    const here = await addressesHere(usable);
    usable = usable.filter((_, index) => !here[index]);
    if (usable.length === 0) throw leadsHere(shown);
  }
  return usable.map((address) => ({ address, family: net.isIP(address) }));
}

const agents = new Map<string, Agent>();

function agentFor(address: ModelServerAddress): Agent {
  const url = new URL(address.base);
  const savedHere = spelledHere(url.hostname);
  const key = `${url.host}|${savedHere}`;
  let agent = agents.get(key);
  if (!agent) {
    agent = new Agent({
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
  }
  return agent;
}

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
  const dispatcher = agentFor(address);
  return async (input, init) => {
    try {
      return (await undiciFetch(input as never, { ...(init as object), dispatcher } as never)) as unknown as Response;
    } catch (error) {
      throw refusalIn(error) ?? error;
    }
  };
}
