/**
 * The environment variables the server reads, against the guide's account of them
 * (docs/deployment.md, "Environment variables").
 *
 * A variable added to the schema in src/config.ts without a line in the table fails here,
 * as a table in schema.ts without a decision fails table-coverage.test.ts. So does a guide
 * edited by hand, and a default changed in the schema and not in the guide.
 */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { guidePath, renderTables, tableFaults, VARIABLES, writeInto } from "../src/cli/config-table.ts";
import { envSchema, loadConfig, settingsSchema, standInSchema } from "../src/config.ts";

describe("the table of environment variables", () => {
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

  it("are unset in use, and read by a production start as by any other (the end-to-end suite runs the packaged app on them)", () => {
    const plain = loadConfig({ NODE_ENV: "production" });
    expect(plain.imagery).toBeUndefined();
    expect(plain.network.standIn).toBeNull();
    expect([plain.p533MapsManifest, plain.p533BuildManifest, plain.voacapDataManifest]).toEqual([null, null, null]);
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
      expect(plain[key], key).toBeUndefined();
    }

    const stood = loadConfig({
      NODE_ENV: "production",
      OUTPOST_WEATHER_STAND_IN: "http://127.0.0.1:9000/weather",
      OUTPOST_FSA_URL: "http://127.0.0.1:9000/fsa",
      OUTPOST_IMAGERY_STAC_URL: "http://127.0.0.1:9000/imagery/v1/search",
      OUTPOST_IMAGERY_SENTINEL_HOST: "LOCALHOST",
    });
    expect(stood.weatherStandIn).toBe("http://127.0.0.1:9000/weather");
    expect(stood.fsaUrl).toBe("http://127.0.0.1:9000/fsa");
    expect(stood.imagery?.endpoints).toMatchObject({ stacSearchUrl: "http://127.0.0.1:9000/imagery/v1/search", sentinelHost: "localhost" });
  });
});
