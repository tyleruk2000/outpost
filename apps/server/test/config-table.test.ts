/**
 * The environment variables the server reads, against the guide's account of them
 * (docs/deployment.md, "Environment variables").
 *
 * A variable added to the schema in src/config.ts without a line in the table fails here,
 * as a table in schema.ts without a decision fails table-coverage.test.ts. So does a guide
 * edited by hand, and a default changed in the schema and not in the guide.
 */
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { guidePath, renderTables, tableFaults, VARIABLES, writeInto } from "../src/cli/config-table.ts";
import { type Config, envSchema, ignoredStandInsNotice, loadConfig, settingsSchema, standInSchema } from "../src/config.ts";
import { unusedPort, waitFor } from "./fixtures/downloads/file-server.ts";
import { standInWorld } from "./fixtures/network/stand-in.ts";
import { createTestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

describe("the table of environment variables", () => {
  it("allows two decimal gigabytes per file by default and respects a configured limit", () => {
    expect(loadConfig({}).maxUploadBytes).toBe(2_000_000_000);
    expect(loadConfig({ OUTPOST_MAX_UPLOAD_MB: "2048" }).maxUploadBytes).toBe(2_048_000_000);
  });

  it("has a line for every variable the server reads, and no other", () => {
    expect(tableFaults()).toEqual([]);
    expect(Object.keys(VARIABLES).sort()).toEqual(Object.keys(envSchema.shape).sort());
  });

  it("is what the guide holds: `pnpm config:table` would change nothing", () => {
    const guide = fs.readFileSync(guidePath, "utf8");
    expect(writeInto(guide)).toBe(guide);
    for (const name of Object.keys(envSchema.shape)) expect(guide, name).toContain(`| \`${name}\` |`);
  });

  it("fails for a variable with no line, a line with no variable, and a default the guide gets wrong", () => {
    expect(tableFaults({ ...envSchema.shape, OUTPOST_NEW_THING: z.string().optional() })).toEqual([
      expect.stringContaining("OUTPOST_NEW_THING is read by the server"),
    ]);
    const { OUTPOST_PORT: _port, ...without } = envSchema.shape;
    expect(tableFaults(without)).toEqual([expect.stringContaining("OUTPOST_PORT has a line")]);
    expect(tableFaults({ ...envSchema.shape, OUTPOST_PORT: z.coerce.number().default(9090) })).toEqual([
      expect.stringContaining("OUTPOST_PORT defaults to 9090"),
    ]);
  });

  it("lists the tests' stand-ins apart from the configuration", () => {
    const tables = renderTables();
    for (const name of Object.keys(standInSchema.shape)) {
      expect(tables["stand-ins"], name).toContain(`\`${name}\``);
      expect(tables.settings, name).not.toContain(`\`${name}\``);
      expect(name in settingsSchema.shape, name).toBe(false);
    }
  });
});

describe("the tests' stand-ins", () => {
  // The names the suites set (e2e/playwright.config.ts, test/helpers.ts and the tests themselves).
  // Moving one into or out of the stand-ins is a decision; renaming one breaks the suites.
  it("are these twenty, by these names", () => {
    expect(Object.keys(standInSchema.shape).sort()).toEqual([
      "OUTPOST_FLOOD_ZONES_URL",
      "OUTPOST_FSA_URL",
      "OUTPOST_GEOFABRIK_URL",
      "OUTPOST_GEONAMES_URL",
      "OUTPOST_IMAGERY_LINZ_BASE",
      "OUTPOST_IMAGERY_NAIP_HOST",
      "OUTPOST_IMAGERY_NAIP_SEARCH_URL",
      "OUTPOST_IMAGERY_NAIP_TOKEN_URL",
      "OUTPOST_IMAGERY_SENTINEL_HOST",
      "OUTPOST_IMAGERY_STAC_URL",
      "OUTPOST_IMAGERY_WORLD_BYTES",
      "OUTPOST_IMAGERY_WORLD_URL",
      "OUTPOST_NETWORK_STAND_IN",
      "OUTPOST_OS_DOWNLOADS_URL",
      "OUTPOST_OURAIRPORTS_URL",
      "OUTPOST_P533_BUILD_MANIFEST",
      "OUTPOST_P533_MAPS_MANIFEST",
      "OUTPOST_SATELLITES_STAND_IN",
      "OUTPOST_VOACAP_DATA_MANIFEST",
      "OUTPOST_WEATHER_STAND_IN",
    ]);
  });

  it("are unset in use", () => {
    const plain = loadConfig({ NODE_ENV: "production" });
    expectNoStandIns(plain);
    expect(plain.ignoredStandIns).toEqual([]);
    expect(ignoredStandInsNotice(plain)).toBeNull();
  });

  it("are ignored, every one, by a start that does not allow them, which names them and not their values", () => {
    // One value for each, of the kind it takes; the last would not pass the schema, and must not stop the start.
    const set: Record<string, string> = Object.fromEntries(
      Object.keys(standInSchema.shape).map((name) => [name, `http://127.0.0.1:9000/secret-${name.toLowerCase()}`]),
    );
    set.OUTPOST_IMAGERY_WORLD_BYTES = "not a number";
    for (const allow of [undefined, "", "false", "0"]) {
      const config = loadConfig({
        NODE_ENV: "production",
        ...set,
        ...(allow === undefined ? {} : { OUTPOST_ALLOW_TEST_STAND_INS: allow }),
      });
      expectNoStandIns(config);
      expect(config.ignoredStandIns.sort(), String(allow)).toEqual(Object.keys(standInSchema.shape).sort());
      const notice = ignoredStandInsNotice(config) ?? "";
      for (const name of Object.keys(standInSchema.shape)) expect(notice, name).toContain(name);
      expect(notice).toContain("OUTPOST_ALLOW_TEST_STAND_INS is not set");
      expect(notice).not.toMatch(/127\.0\.0\.1|secret|not a number/);
    }
    // Only the ones that were set are named; an empty one is not set.
    const two = loadConfig({
      OUTPOST_FSA_URL: "http://127.0.0.1:9000/fsa",
      OUTPOST_NETWORK_STAND_IN: "/tmp/network.json",
      OUTPOST_GEONAMES_URL: "",
    });
    expect(two.ignoredStandIns).toEqual(["OUTPOST_NETWORK_STAND_IN", "OUTPOST_FSA_URL"]);
    // The settings beside them are read as ever.
    expect(loadConfig({ ...set, OUTPOST_PORT: "9001", OUTPOST_ALLOW_PRIVATE_DOWNLOADS: "true" })).toMatchObject({
      port: 9001,
      allowPrivateDownloads: true,
    });
  });

  it("are obeyed by a start that allows them, a production one included (the end-to-end suite runs the packaged app on them)", () => {
    const stood = loadConfig({
      NODE_ENV: "production",
      OUTPOST_ALLOW_TEST_STAND_INS: "true",
      OUTPOST_WEATHER_STAND_IN: "http://127.0.0.1:9000/weather",
      OUTPOST_FSA_URL: "http://127.0.0.1:9000/fsa",
      OUTPOST_IMAGERY_STAC_URL: "http://127.0.0.1:9000/imagery/v1/search",
      OUTPOST_IMAGERY_SENTINEL_HOST: "LOCALHOST",
      OUTPOST_NETWORK_STAND_IN: "/tmp/network.json",
    });
    expect(stood.weatherStandIn).toBe("http://127.0.0.1:9000/weather");
    expect(stood.fsaUrl).toBe("http://127.0.0.1:9000/fsa");
    expect(stood.imagery?.endpoints).toMatchObject({ stacSearchUrl: "http://127.0.0.1:9000/imagery/v1/search", sentinelHost: "localhost" });
    expect(stood.network.standIn).toBe(path.resolve("/tmp/network.json"));
    expect(stood.ignoredStandIns).toEqual([]);
    expect(ignoredStandInsNotice(stood)).toBeNull();
    // Allowed, a stand-in that is malformed stops the start, as any setting does.
    expect(() => loadConfig({ OUTPOST_ALLOW_TEST_STAND_INS: "true", OUTPOST_FSA_URL: "not an address" })).toThrow();
  });

  it("are what createTestApp allows, so a test's stand-in is obeyed", async () => {
    const app = await createTestApp({ OUTPOST_FSA_URL: "http://127.0.0.1:9000/fsa" }, undefined, { voacapData: false });
    try {
      expect(app.ctx.config.fsaUrl).toBe("http://127.0.0.1:9000/fsa");
      expect(app.ctx.config.ignoredStandIns).toEqual([]);
    } finally {
      await app.close();
    }
  });
});

describe("a server started with stand-ins it was not allowed", () => {
  const children: ChildProcess[] = [];
  const dirs: string[] = [];
  afterEach(() => {
    for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  /** The real entry point, as a person runs it, with its log read: what it wrote by the time it answered, and what it answers. */
  async function started(env: Record<string, string>): Promise<{ log: string; origin: string }> {
    const dir = tempDir("outpost-stand-ins-");
    dirs.push(dir);
    const port = await unusedPort();
    const child = spawn(process.execPath, ["src/index.ts"], {
      cwd: path.resolve(import.meta.dirname, ".."),
      env: {
        PATH: process.env.PATH ?? "",
        NODE_ENV: "production",
        OUTPOST_LOG_LEVEL: "warn",
        OUTPOST_PORT: String(port),
        OUTPOST_HTTPS_PORT: "0",
        OUTPOST_DATA_DIR: path.join(dir, "data"),
        OUTPOST_STORAGE_ROOTS: path.join(dir, "storage"),
        OUTPOST_CATALOG_DIR: path.join(dir, "catalog"),
        OUTPOST_WEB_DIR: path.join(dir, "web"),
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    let log = "";
    child.stdout?.on("data", (chunk) => {
      log += String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      log += String(chunk);
    });
    const origin = `http://127.0.0.1:${port}`;
    await waitFor(
      async () => {
        if (child.exitCode !== null) throw new Error(`the server exited with ${child.exitCode} before it was ready:\n${log}`);
        return fetch(`${origin}/api/health`).then(
          (response) => response.ok,
          () => false,
        );
      },
      "the server to answer",
      30_000,
    );
    return { log, origin };
  }

  const network = () => {
    const dir = tempDir("outpost-stand-in-network-");
    dirs.push(dir);
    const file = path.join(dir, "made-up-network.json");
    fs.writeFileSync(file, JSON.stringify(standInWorld()));
    return file;
  };

  it("says so once in its log, by name and without the values, and does not use them", async () => {
    const { log } = await started({
      OUTPOST_NETWORK_STAND_IN: network(),
      OUTPOST_WEATHER_STAND_IN: "http://127.0.0.1:9/weather-secret",
    });
    const lines = log.split("\n").filter((line) => line.includes("OUTPOST_ALLOW_TEST_STAND_INS"));
    expect(lines, log).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({
      level: 40,
      msg: expect.stringContaining("OUTPOST_ALLOW_TEST_STAND_INS is not set: OUTPOST_NETWORK_STAND_IN, OUTPOST_WEATHER_STAND_IN."),
    });
    expect(log).not.toMatch(/made-up-network|weather-secret/);
    // The made-up network was not taken up: the line a start writes when it is (modules/network/service.ts) is absent.
    expect(log).not.toContain("using a made-up network");
  }, 60_000);

  it("uses them, and says nothing of the kind, when it was allowed", async () => {
    const { log } = await started({
      OUTPOST_ALLOW_TEST_STAND_INS: "true",
      OUTPOST_NETWORK_STAND_IN: network(),
    });
    expect(log).not.toContain("OUTPOST_ALLOW_TEST_STAND_INS");
    expect(log).toContain("using a made-up network from OUTPOST_NETWORK_STAND_IN");
  }, 60_000);
});

/** Nothing in `config` came from a stand-in. */
function expectNoStandIns(config: Config): void {
  expect(config.imagery).toBeUndefined();
  expect(config.network.standIn).toBeNull();
  expect([config.p533MapsManifest, config.p533BuildManifest, config.voacapDataManifest]).toEqual([null, null, null]);
  for (const key of [
    "weatherStandIn",
    "satellitesStandIn",
    "floodZonesUrl",
    "fsaUrl",
    "geofabrikUrl",
    "geonamesUrl",
    "ourAirportsUrl",
    "osDownloadsUrl",
  ] as const) {
    expect(config[key], key).toBeUndefined();
  }
}
