import { describe, expect, it } from "vitest";
import { GATES, type GateName, requiredGates, STRICT_GATES } from "./gates.ts";
import { summarise, summaryLines } from "./skip-summary.ts";

describe("which gates a run requires", () => {
  it("requires none unless asked", () => {
    expect([...requiredGates({})]).toEqual([]);
    expect([...requiredGates({ OUTPOST_TEST_STRICT: "0", OUTPOST_TEST_REQUIRE: "" })]).toEqual([]);
  });

  it("requires the provisionable gates under OUTPOST_TEST_STRICT=1, and the named ones besides", () => {
    expect([...requiredGates({ OUTPOST_TEST_STRICT: "1" })].sort()).toEqual([...STRICT_GATES].sort());
    expect(STRICT_GATES).toContain("voacap");
    expect(STRICT_GATES).toContain("model");
    const both = requiredGates({ OUTPOST_TEST_STRICT: "1", OUTPOST_TEST_REQUIRE: " p533 , valhalla" });
    expect(both.has("p533")).toBe(true);
    expect(both.has("valhalla")).toBe(true);
    expect(both.has("voacap")).toBe(true);
    expect([...requiredGates({ OUTPOST_TEST_REQUIRE: "voacap" })]).toEqual(["voacap"]);
  });

  it("refuses a name that is no gate, and a strict setting it cannot read, so a slip cannot require nothing", () => {
    expect(() => requiredGates({ OUTPOST_TEST_REQUIRE: "voacap,vocap" })).toThrow(/"vocap", which is not a gate/);
    expect(() => requiredGates({ OUTPOST_TEST_STRICT: "true" })).toThrow(/should be 1 or 0/);
  });

  it("says what opens every gate", () => {
    for (const name of Object.keys(GATES) as GateName[]) expect(GATES[name].length).toBeGreaterThan(5);
  });
});

describe("the end-of-run account of skipped tests", () => {
  const test = (state: string, gate?: GateName) => ({
    result: () => ({ state }),
    meta: () => (gate ? { gate, gateReason: `${gate} is missing` } : {}),
  });
  const module = (moduleId: string, tests: Array<ReturnType<typeof test>>) => ({
    moduleId,
    children: {
      *allTests(state?: string) {
        for (const each of tests) if (!state || each.result().state === state) yield each;
      },
    },
  });
  const modules = [
    module("/x/test/propagation.test.ts", [test("skipped", "voacap"), test("skipped", "voacap"), test("passed")]),
    module("/x/test/semantic.test.ts", [test("skipped", "model")]),
    module("/x/test/https.test.ts", [test("skipped"), test("passed")]),
  ];

  it("counts skipped tests per gate, and by file where no gate made the skip", () => {
    expect(summarise(modules)).toEqual({
      total: 4,
      gates: [
        { gate: "voacap", skipped: 2, reason: "voacap is missing" },
        { gate: "model", skipped: 1, reason: "model is missing" },
      ],
      other: [{ file: "https.test.ts", skipped: 1 }],
    });
  });

  it("prints one line naming each closed gate with its count, then how to open each", () => {
    const lines = summaryLines(summarise(modules), new Set());
    expect(lines[0]).toBe(" Skipped tests by gate: voacap: 2 skipped; model: 1 skipped; no gate (platform or permissions): 1 skipped.");
    expect(lines.join("\n")).toContain("   voacap: voacap is missing.");
    expect(lines.join("\n")).toContain("https.test.ts 1");
    expect(lines.join("\n")).toContain("OUTPOST_TEST_STRICT=1");
  });

  it("prints nothing when nothing was skipped, and says so when the run is strict", () => {
    expect(summaryLines(summarise([]), new Set())).toEqual([]);
    expect(summaryLines(summarise([]), new Set<GateName>(["voacap"]))).toEqual([" Strict mode: a closed gate fails (voacap)."]);
  });
});
