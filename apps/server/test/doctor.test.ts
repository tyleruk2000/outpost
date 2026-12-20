/**
 * `pnpm run doctor` (src/cli/doctor.ts) against the gates the tests go through: every gate is answered there, by
 * the gate's own name and with the gate's own answer, so that the report and a test run cannot say different
 * things about the same computer.
 */
import { describe, expect, it } from "vitest";
import { doctorChecks, doctorReport } from "../src/cli/doctor.ts";
import { GATES, type GateName, STRICT_GATES } from "./gates.ts";
import { modelGate } from "./model-gate.ts";
import { voacapGate } from "./voacap-data.ts";

describe("the doctor's report", () => {
  const checks = doctorChecks({});
  const byId = new Map(checks.map((check) => [check.id, check]));

  it("answers for every gate, under the gate's name, and calls nothing else a gate", () => {
    expect(
      checks
        .filter((check) => check.gate)
        .map((check) => check.id)
        .sort(),
    ).toEqual(Object.keys(GATES).sort());
    expect(new Set(checks.map((check) => check.id)).size).toBe(checks.length);
  });

  it("says what the gates say of the two fetched sets", () => {
    expect(byId.get("voacap")!.present).toBe(voacapGate.closed === null);
    expect(byId.get("model")!.present).toBe(modelGate.closed === null);
  });

  it("expects of an ordinary machine exactly what strict mode requires of it, among the gates", () => {
    const expected = checks.filter((check) => check.gate && !check.optional).map((check) => check.id as GateName);
    expect(expected.sort()).toEqual([...STRICT_GATES].sort());
  });

  it("opens the two gates that a variable opens only when it is set", () => {
    const set = new Map(doctorChecks({ OUTPOST_TEST_VALHALLA: "1", OUTPOST_SCALE: "1" }).map((check) => [check.id, check]));
    expect([byId.get("valhalla")!.present, byId.get("scale")!.present]).toEqual([false, false]);
    expect([set.get("valhalla")!.present, set.get("scale")!.present]).toEqual([true, true]);
  });

  it("gives, for whatever is missing, what is lost without it and the command that gets it", () => {
    const all = checks.map((check) => ({ ...check, present: false }));
    const lines = doctorReport(all);
    for (const check of all) {
      expect(check.without).not.toBe("");
      expect(lines.some((line) => line.includes(`to get it:  ${check.get}`))).toBe(true);
    }
    // What the set-up script fetches is said by name; what it does not fetch is not promised.
    const fetched = all.filter((check) => check.setUp).map((check) => check.id);
    expect([...fetched].sort()).toEqual(["chromium", "map-assets", "model", "voacap"]);
    expect(lines.at(-1)).toBe(`pnpm setup:dev fetches ${fetched.join(", ")} (it uses the internet).`);
    const none = doctorReport(checks.map((check) => ({ ...check, present: true })));
    expect(none.at(-1)).toMatch(/^Everything setting a machine up provides is here\./);
    expect(none.join("\n")).not.toContain("to get it");
  });
});
