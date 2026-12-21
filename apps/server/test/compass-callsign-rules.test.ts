/**
 * The one rule each for a bearing in words and for a callsign (audit finding CQ-5).
 * Before it there were five tables of the eight points, three of the sixteen, and three
 * rules for a callsign; these tests hold the rule that was chosen.
 */
import { COMPASS_POINTS, compassPoint, compassWord, isCallsign, normaliseCallsign, WIND_POINTS, windPointOf } from "@outpost/shared";
import { afterEach, describe, expect, it } from "vitest";
import { settingsSchema } from "../src/modules/settings/service.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

describe("a bearing in words", () => {
  it("is the nearest of the eight points, a half way going clockwise, for any number of degrees", () => {
    expect([0, 22.4, 22.5, 45, 67.4, 67.5, 180, 315, 337.4, 337.5, 359.9, 360].map(compassWord)).toEqual([
      "north",
      "north",
      "north-east",
      "north-east",
      "north-east",
      "east",
      "south",
      "north-west",
      "north-west",
      "north",
      "north",
      "north",
    ]);
    expect([-45, -22.6, 405, 720].map(compassWord)).toEqual(["north-west", "north-west", "north-east", "north"]);
  });

  it("is the nearest of the sixteen points, from the one table, for any number of degrees", () => {
    expect([0, 11.2, 11.25, 284, 348.74, 348.75, 360].map(compassPoint)).toEqual(["N", "N", "NNE", "WNW", "NNW", "N", "N"]);
    expect([-10, -22.5, 382.5].map(compassPoint)).toEqual(["N", "NNW", "NNE"]);
    // The barometer's wind points are the same sixteen.
    expect(WIND_POINTS).toBe(COMPASS_POINTS);
    expect(["sw", "225", "236", "360", "361", "north"].map(windPointOf)).toEqual(["SW", "SW", "SW", "N", null, null]);
  });
});

describe("a callsign", () => {
  it("is kept in capitals with no spaces anywhere", () => {
    expect(["m7abc", " M7 ABC/p ", "ei/g4xyz/mm", ""].map(normaliseCallsign)).toEqual(["M7ABC", "M7ABC/P", "EI/G4XYZ/MM", ""]);
  });

  it("is letters and figures in parts, with one stroke between them", () => {
    for (const good of ["M7ABC", "G4XYZ/P", "EI/G4XYZ/MM", "GB100RSGB", "BASE", "7"]) expect(isCallsign(good), good).toBe(true);
    for (const bad of ["", "/", "M7ABC/", "/P", "M7ABC//P", "M7 ABC", "m7abc", "M7-ABC", "M7<B>"]) expect(isCallsign(bad), bad).toBe(false);
  });

  let app: TestApp | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("is saved in Settings by that rule, and one saved before the rule is still read", async () => {
    app = await createTestApp();
    const save = (value: string) => app!.api("PATCH", "/api/settings", { "radio.callsign": value });
    expect((await save(" ei/ g4xyz /p ")).body.settings["radio.callsign"]).toBe("EI/G4XYZ/P");
    expect((await save("base")).body.settings["radio.callsign"]).toBe("BASE");
    expect((await save("")).body.settings["radio.callsign"]).toBe("");
    for (const bad of ["M7ABC/", "/P", "M7ABC//P"]) {
      const refused = await save(bad);
      expect(refused.status, bad).toBe(400);
      expect(JSON.stringify(refused.body)).toContain("A callsign is letters, digits and a stroke between its parts (G4XYZ/P).");
    }
    expect((await save("M7 <b>")).status).toBe(400);
    // As long as it was before: 20 characters, no more.
    expect((await save("A1234567890123456789")).status).toBe(200);
    expect((await save("A12345678901234567890")).status).toBe(400);
    // Saved before the rule, with strokes where the rule has none: read as it is, not lost
    // (what is stored is read through the schema; one that failed would read as "").
    expect(settingsSchema.shape["radio.callsign"].parse("M7ABC//P")).toBe("M7ABC//P");
    expect(settingsSchema.shape["radio.callsign"].parse(" /p ")).toBe("/P");
  });

  // A station of a plan: "a station's call sign" in propagation-plans.test.ts.
});
