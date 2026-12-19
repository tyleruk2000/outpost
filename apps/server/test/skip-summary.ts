/**
 * Says, at the end of a run of the server's tests, what was skipped and why.
 *
 * A reporter, beside vitest's own. Tests behind a gate (test/gates.ts) carry the gate's
 * name; this counts them per gate and prints one line, then how to open each closed gate.
 * Skips that no gate made (a test for another operating system, say) are counted as well,
 * by file, so that the figure at the end of a run is always accounted for.
 *
 * It also refuses to start a run whose OUTPOST_TEST_REQUIRE names something that is not a gate.
 */
import path from "node:path";
import { GATES, type GateMeta, type GateName, requiredGates } from "./gates.ts";

/** The part of vitest's reported test this needs. */
interface ReportedTest {
  result(): { state: string };
  meta(): Partial<GateMeta>;
}
interface ReportedModule {
  moduleId: string;
  children: { allTests(state?: string): Iterable<ReportedTest> };
}

export interface SkipSummary {
  total: number;
  gates: Array<{ gate: GateName; skipped: number; reason: string }>;
  /** Skipped by something that is not a gate: file name and count. */
  other: Array<{ file: string; skipped: number }>;
}

export function summarise(modules: Iterable<ReportedModule>): SkipSummary {
  const gates = new Map<GateName, { skipped: number; reason: string }>();
  const other = new Map<string, number>();
  let total = 0;
  for (const module of modules) {
    for (const test of module.children.allTests("skipped")) {
      total += 1;
      const meta = test.meta();
      if (meta.gate && Object.hasOwn(GATES, meta.gate)) {
        const entry = gates.get(meta.gate) ?? { skipped: 0, reason: meta.gateReason ?? "" };
        entry.skipped += 1;
        gates.set(meta.gate, entry);
      } else {
        const file = path.basename(module.moduleId);
        other.set(file, (other.get(file) ?? 0) + 1);
      }
    }
  }
  return {
    total,
    gates: [...gates].map(([gate, entry]) => ({ gate, ...entry })).sort((a, b) => b.skipped - a.skipped),
    other: [...other].map(([file, skipped]) => ({ file, skipped })).sort((a, b) => a.file.localeCompare(b.file)),
  };
}

/** The lines printed, or none when nothing was skipped. */
export function summaryLines(summary: SkipSummary, required: ReadonlySet<GateName>): string[] {
  const lines: string[] = [];
  if (required.size > 0) lines.push(` Strict mode: a closed gate fails (${[...required].join(", ")}).`);
  if (summary.total === 0) return lines;
  const otherCount = summary.other.reduce((sum, entry) => sum + entry.skipped, 0);
  const parts = summary.gates.map((entry) => `${entry.gate}: ${entry.skipped} skipped`);
  if (otherCount > 0) parts.push(`no gate (platform or permissions): ${otherCount} skipped`);
  lines.push(` Skipped tests by gate: ${parts.join("; ")}.`);
  for (const entry of summary.gates) lines.push(`   ${entry.gate}: ${entry.reason}.`);
  if (otherCount > 0) lines.push(`   no gate: ${summary.other.map((entry) => `${entry.file} ${entry.skipped}`).join(", ")}.`);
  if (summary.gates.length > 0 && required.size === 0) {
    lines.push("   OUTPOST_TEST_STRICT=1 makes these fail where they now skip (test/gates.ts).");
  }
  return lines;
}

export default class SkipSummaryReporter {
  onInit(): void {
    // Throws on a name that is not a gate, before a test is run.
    requiredGates();
  }

  onTestRunEnd(modules: ReadonlyArray<ReportedModule>): void {
    const lines = summaryLines(summarise(modules), requiredGates());
    if (lines.length > 0) console.log(`${lines.join("\n")}\n`);
  }
}
