/**
 * Gates: tests that need something this computer may not have.
 *
 * Some tests need data that is not in the repository (VOACAP's coefficients, the embedding
 * model), an engine that has to be built, a running service, or a program such as openssl.
 * Where the thing is missing they are skipped. A skip that nobody sees is a test that
 * nobody runs, so every such test goes through a gate, and a gate does three things:
 *
 * - It marks what it skips with the gate's name, and the run ends with a line saying which
 *   gates were closed and how many tests each one skipped (test/skip-summary.ts).
 * - Under strict mode a closed gate FAILS, with what is missing and how to get it, where
 *   it would have skipped. The build service and the release checks run this way.
 * - It keeps the reason in one place.
 *
 * Strict mode:
 *
 *   OUTPOST_TEST_STRICT=1               requires every gate in STRICT_GATES
 *   OUTPOST_TEST_REQUIRE=voacap,p533    requires the gates named (added to the above)
 *
 * The gates left out of STRICT_GATES are the ones a plain machine cannot be asked to open:
 * the P.533 engine (built in Docker, with the internet), a running Valhalla, and the scale
 * test, which is slow on purpose. Name them in OUTPOST_TEST_REQUIRE on a machine that has them.
 */
import { describe, it } from "vitest";

/** Every gate, with what opens it. */
export const GATES = {
  voacap: "VOACAP's coefficients (node scripts/fetch-voacap-data.mjs --cache)",
  model: "the built-in embedding model (node scripts/fetch-embedding-model.mjs)",
  openssl: "the openssl program",
  curl: "the curl program",
  bash: "bash, in /bin or /usr/bin",
  p533: "the P.533 engine, the ITU's maps and its reference cases (node scripts/build-p533-engine.mjs; Docker and the internet)",
  valhalla: "a real streets service (OUTPOST_TEST_VALHALLA=1 and the outpost-valhalla image)",
  scale: "the worldwide-list scale test (OUTPOST_SCALE=1)",
} as const;

export type GateName = keyof typeof GATES;

/** What OUTPOST_TEST_STRICT=1 requires: everything a script or a package manager provides. */
export const STRICT_GATES: readonly GateName[] = ["voacap", "model", "openssl", "curl", "bash"];

/** The gates this run requires. Throws on a name that is no gate, so a slip cannot require nothing. */
export function requiredGates(env: Record<string, string | undefined> = process.env): Set<GateName> {
  const required = new Set<GateName>();
  const strict = env.OUTPOST_TEST_STRICT;
  if (strict !== undefined && strict !== "" && strict !== "0") {
    if (strict !== "1") throw new Error(`OUTPOST_TEST_STRICT is "${strict}"; it should be 1 or 0.`);
    for (const name of STRICT_GATES) required.add(name);
  }
  for (const raw of (env.OUTPOST_TEST_REQUIRE ?? "").split(",")) {
    const name = raw.trim();
    if (name === "") continue;
    if (!Object.hasOwn(GATES, name)) {
      throw new Error(`OUTPOST_TEST_REQUIRE names "${name}", which is not a gate. The gates are: ${Object.keys(GATES).join(", ")}.`);
    }
    required.add(name as GateName);
  }
  return required;
}

/** What a skipped test carries, for the end-of-run summary. */
export interface GateMeta {
  gate: GateName;
  gateReason: string;
}

export interface Gate {
  name: GateName;
  /** Why the gate is closed, or null when it is open. */
  closed: string | null;
  /** Whether this run requires the gate. */
  required: boolean;
  /** `describe` for tests behind the gate: runs them, skips them, or (required and closed) fails. */
  describe: typeof describe;
  /** `it` for one test behind the gate. */
  it: typeof it;
}

type Body = (...args: never[]) => unknown;

/** The options and the body from the arguments vitest takes after the name, with the gate's mark added. */
function marked(rest: unknown[], meta: GateMeta): [Record<string, unknown>, Body] {
  const body = rest.find((value): value is Body => typeof value === "function");
  if (!body) throw new Error("A gated test needs a body.");
  const given = rest.find((value) => typeof value === "object" && value !== null) as Record<string, unknown> | undefined;
  const timeout = rest.find((value) => typeof value === "number");
  return [
    {
      ...(timeout === undefined ? {} : { timeout }),
      ...given,
      meta: { ...((given?.meta as object | undefined) ?? {}), ...meta },
    },
    body,
  ];
}

/**
 * A gate. `closed` is why the thing is missing here, or null when it is present.
 *
 * The body of a skipped `describe` is still read, to list its tests, so it must not need
 * the missing thing outside its tests and hooks.
 */
export function gate(name: GateName, closed: string | null): Gate {
  const required = requiredGates().has(name);
  if (closed === null) return { name, closed, required, describe, it };
  const meta: GateMeta = { gate: name, gateReason: closed };
  const refuse = (): never => {
    throw new Error(`This run requires the "${name}" gate (OUTPOST_TEST_STRICT or OUTPOST_TEST_REQUIRE), and it is closed: ${closed}.`);
  };
  const gatedDescribe = ((title: string, ...rest: unknown[]) => {
    if (required) {
      // One failure for the suite, by name, in place of every test in it.
      describe(title, () => {
        it(`needs the "${name}" gate`, refuse);
      });
      return;
    }
    const [options, body] = marked(rest, meta);
    (describe.skip as unknown as (title: string, options: object, body: Body) => void)(title, options, body);
  }) as typeof describe;
  const gatedIt = ((title: string, ...rest: unknown[]) => {
    if (required) {
      it(title, refuse);
      return;
    }
    const [options, body] = marked(rest, meta);
    (it.skip as unknown as (title: string, options: object, body: Body) => void)(title, options, body);
  }) as typeof it;
  return { name, closed, required, describe: gatedDescribe, it: gatedIt };
}

/** A gate for a program, closed when the program is not there. */
export function programGate(name: GateName, present: boolean): Gate {
  return gate(name, present ? null : `${GATES[name]} is not on this computer`);
}
