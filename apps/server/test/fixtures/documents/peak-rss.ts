/**
 * Test-only: reads one Word document in the extraction worker, as the server does, and prints
 * as JSON the most resident memory the process took above where it started, with what came
 * of it. Run in a child process (documents-docx.test.ts), so that the worker's heap limits are
 * in force whatever NODE_OPTIONS the test runner was started with.
 */
import { runExtraction, workerHeapLimitsHold } from "../../../src/modules/documents/extract-host.ts";

const file = process.argv[2]!;
await new Promise((resolve) => setTimeout(resolve, 100));
const base = process.memoryUsage().rss;
let peak = base;
const timer = setInterval(() => {
  peak = Math.max(peak, process.memoryUsage().rss);
}, 5);
let outcome: { notes?: string[]; sections?: number; error?: string };
try {
  const result = await runExtraction({ filePath: file, kind: "docx", maxPdfPages: 0 }, { signal: new AbortController().signal });
  outcome = { notes: result.notes, sections: result.sections.length };
} catch (error) {
  outcome = { error: error instanceof Error ? error.message : String(error) };
}
clearInterval(timer);
peak = Math.max(peak, process.memoryUsage().rss);
console.log(JSON.stringify({ limitsHold: workerHeapLimitsHold(), peakMb: (peak - base) / (1024 * 1024), ...outcome }));
