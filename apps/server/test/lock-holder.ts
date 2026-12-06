/**
 * Another process holding a data folder's lock, as an Outpost running from it would
 * (core/instance-lock.ts). Ended with `stop()`, or when the test process ends.
 */
import { spawn } from "node:child_process";
import path from "node:path";

const LOCK_MODULE = path.join(import.meta.dirname, "../src/core/instance-lock.ts");

export async function holdDataFolder(dataDir: string): Promise<{ stop(): Promise<void> }> {
  const script = `import { takeInstanceLock } from ${JSON.stringify(LOCK_MODULE)};
takeInstanceLock(${JSON.stringify(dataDir)});
process.stdout.write("locked\\n");
process.stdin.on("end", () => process.exit(0));
process.stdin.resume();`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["pipe", "pipe", "inherit"] });
  await new Promise<void>((resolve, reject) => {
    child.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("locked")) resolve();
    });
    child.on("exit", (code) => reject(new Error(`the lock holder exited with ${code}`)));
  });
  return {
    stop: () =>
      new Promise<void>((resolve) => {
        child.removeAllListeners("exit");
        child.on("exit", () => resolve());
        child.kill("SIGKILL");
      }),
  };
}
