import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    // No test may reach a real Ollama on this machine: connections to its port are refused, and fail the test.
    // Nor anything but this computer: other connections, name lookups and datagrams are refused, and fail the test.
    // The folders a test file made with tempDir are removed when it ends (test/temp.ts).
    setupFiles: ["./test/no-ollama.ts", "./test/no-outbound.ts", "./test/temp-setup.ts"],
    // A temporary directory for the run, and a failure if a test left anything in it (test/global-temp.ts).
    globalSetup: ["./test/global-temp.ts"],
    // After vitest's own report: which gates were closed and how many tests each skipped (test/gates.ts).
    reporters: ["default", "./test/skip-summary.ts"],
    testTimeout: 20_000,
    hookTimeout: 20_000,
    pool: "forks",
    // The server under test runs in these processes and starts worker threads from TypeScript
    // files. See src/core/v8-flags.ts for the engine fault this steers round; index.ts sets the
    // same thing for a real server, and the tests do not start from index.ts.
    execArgv: ["--wasm-wrapper-tiering-budget=1000000000"],
  },
});
