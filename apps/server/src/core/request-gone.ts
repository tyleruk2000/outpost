import type { FastifyReply } from "fastify";

/**
 * Fires when the browser that asked has gone away (or asked something else instead)
 * before its answer was sent, so that the work, or the question to a publisher, is
 * dropped too. It does not fire when the answer went out whole.
 */
export function goneSignal(reply: FastifyReply): AbortSignal {
  const controller = new AbortController();
  reply.raw.once("close", () => {
    if (!reply.raw.writableFinished) controller.abort();
  });
  return controller.signal;
}
