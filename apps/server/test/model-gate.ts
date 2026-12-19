/** The gate for tests that run the embedding model that comes with Outpost (see test/gates.ts). */
import { builtInInstallation, defaultModelDir } from "../src/modules/semantic/built-in-model.ts";
import { gate } from "./gates.ts";

export const modelGate = gate(
  "model",
  builtInInstallation(defaultModelDir()).installed
    ? null
    : `the built-in embedding model is not in ${defaultModelDir()} (fetch it once, with the internet, by: node scripts/fetch-embedding-model.mjs)`,
);
