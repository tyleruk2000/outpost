/**
 * Keeps every server test on this computer (outpost-47jp): any connection, name lookup or datagram to anything but
 * loopback is refused before it leaves (outbound-guard.ts), and the test that tried it fails, naming the host. A test
 * that needs a publisher, a map source or a name server starts a local stand-in and names its address.
 *
 * Loaded for every test file (see vitest.config.ts); `createTestApp` installs the same guard, for a test run another way.
 */
import { afterEach, expect } from "vitest";
import { guardOutbound } from "./outbound-guard.ts";

const attempts: string[] = [];
guardOutbound((attempt) => attempts.push(attempt));

/** The attempts refused since this was last asked, forgotten as they are returned. For the test of the guard itself. */
export const takeOutboundAttempts = (): string[] => attempts.splice(0);

afterEach(() => {
  const made = attempts.splice(0);
  expect(made, "a test tried to reach something other than this computer; point it at a local stand-in").toEqual([]);
});
