/**
 * Loaded into every Outpost server the end-to-end suite starts (`node --import`), beside no-ollama.mjs.
 *
 * The browser's own guard (tests/fixtures.ts) sees only what the page asks for. A server under test must not reach
 * the internet either: its settings point at the real map and terrain hosts by default, and a test that forgets to
 * point them at a stand-in would otherwise fetch from them (outpost-47jp). Here every connection, name lookup and
 * datagram to anything but this computer is refused before it leaves (apps/server/test/outbound-guard.ts, the same
 * guard the server's own tests run under), and the attempt is written to a file that fails the test that caused it.
 *
 * Only the suite loads this file. Nothing in Outpost itself can turn the guard on.
 */
import fs from "node:fs";
import { guardOutbound } from "../../apps/server/test/outbound-guard.ts";

const record = process.env.OUTPOST_E2E_OUTBOUND_ATTEMPTS;

guardOutbound((attempt) => {
  if (!record) return;
  try {
    fs.appendFileSync(record, `${attempt}\n`);
  } catch {
    // The connection is refused all the same.
  }
});
