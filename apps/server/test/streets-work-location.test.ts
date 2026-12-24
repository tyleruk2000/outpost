/**
 * Where a walking and cycling build works (streets/tiles.ts): this device's own disk or another local disk, such as
 * a USB SSD, but never a network share. On a Pi 5 with a Synology share over SMB (24 Dec 2026) Valhalla's tiles stage
 * stopped with "cannot rename: Input/output error" on way_nodes.bin: it renames a file over one it still holds open,
 * which such a share refuses. A network share chosen now is refused; one remembered from before (a build queued, or
 * a download that builds once it is kept) works on this device's own disk instead, said once in its history. The
 * service is played by the stand-ins of streets.test.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STREETS_BUILD_JOB, streetsTimings } from "../src/modules/streets/tiles.ts";
import { waitFor } from "./fixtures/downloads/file-server.ts";
import { createValhallaStandIn, sidecarStatus, type ValhallaStandIn, writeSidecarStatus } from "./fixtures/streets/valhalla-stand-in.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const KENT = "europe/great-britain/england/kent";
const NETWORK_WORDS =
  "“NAS” is a network share, and a walking and cycling build cannot work on one: the routing engine renames its files in a way a network share refuses. Choose This device's own disk or a USB disk under Where it works. Source files kept on the share can still be read from there.";
const FELL_BACK = "“NAS” is a network share, where a build cannot work: working on this device's own disk instead";

const timings = { ...streetsTimings };
beforeAll(() => {
  Object.assign(streetsTimings, { followEveryMs: 25, takeWithinMs: 600, stopWithinMs: 300, lostAfterMs: 300, busyEveryMs: 25 });
});
afterAll(() => {
  Object.assign(streetsTimings, timings);
});

describe("where a walking and cycling build works", () => {
  let app: TestApp;
  let standIn: ValhallaStandIn;
  let dir: string;
  let nas: { id: string; path: string };
  let usb: { id: string; path: string };
  const request = () => path.join(dir, "request.json");
  const builds = () => app.ctx.jobs.list({ types: [STREETS_BUILD_JOB] });
  /** What is on the share besides the marker Storage keeps there. */
  const onShare = () => fs.readdirSync(nas.path).filter((name) => name !== ".outpost-location.json");

  beforeAll(async () => {
    standIn = await createValhallaStandIn();
    dir = tempDir("outpost-valhalla-work-");
    writeSidecarStatus(dir, sidecarStatus({ state: "idle", current: null }));
    app = await createTestApp({ OUTPOST_VALHALLA_URL: standIn.url, OUTPOST_VALHALLA_DIR: dir });
    for (const name of ["nas", "usb"]) fs.mkdirSync(path.join(app.dir, "storage", name), { recursive: true });
    nas = await app.ctx.services.storage.add({ name: "NAS", path: path.join(app.dir, "storage", "nas"), kind: "network" });
    usb = await app.ctx.services.storage.add({ name: "USB SSD", path: path.join(app.dir, "storage", "usb"), kind: "external" });
    // A person's own file on the share, which nothing here may touch.
    fs.writeFileSync(path.join(nas.path, "notes.txt"), "mine");
    const location = app.ctx.services.storage.getDefault();
    const relPath = "collections/country-files/kent.osm.pbf";
    fs.mkdirSync(path.join(location.path, "collections/country-files"), { recursive: true });
    fs.writeFileSync(path.join(location.path, relPath), Buffer.alloc(16));
    await app.ctx.services.collections.create({
      kind: "extract",
      title: "Country file: Kent",
      locationId: location.id,
      relPath,
      sizeBytes: 54_460_111,
      version: "2026-11-22",
      meta: {
        countryFile: {
          regionId: KENT,
          name: "Kent",
          country: "GB",
          dataDate: "2026-11-22",
          fileName: "kent.osm.pbf",
          sourceUrl: "http://stand-in/",
          md5: null,
        },
      },
    } as never);
  });
  afterAll(async () => {
    await app.close();
    await standIn.close();
  });

  /** Stops the build the service has been asked for, as the service would. */
  async function stop(jobId: string) {
    fs.rmSync(request(), { force: true });
    app.ctx.jobs.cancel(jobId);
    await app.ctx.jobs.whenIdle();
  }

  it("refuses a network share chosen to work on, in words, and starts nothing", async () => {
    const refused = await app.api("POST", "/api/streets/tiles", { regions: [KENT], workLocationId: nas.id });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toBe(NETWORK_WORDS);
    expect(builds()).toEqual([]);
    expect(onShare()).toEqual(["notes.txt"]);
  });

  it("refuses it from Add a place too, before any source file is fetched", async () => {
    const refused = await app.api("POST", "/api/maps/data/add", {
      regionId: KENT,
      kinds: ["extract"],
      keep: true,
      streets: { workLocationId: nas.id },
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toBe(NETWORK_WORDS);
    expect(builds()).toEqual([]);
    expect(onShare()).toEqual(["notes.txt"]);
  });

  it("still works on a USB disk", async () => {
    const { status, body } = await app.api("POST", "/api/streets/tiles", { regions: [KENT], workLocationId: usb.id });
    expect(status).toBe(200);
    await waitFor(() => fs.existsSync(request()), "the request", 10_000);
    const asked = JSON.parse(fs.readFileSync(request(), "utf8"));
    expect(asked.work).toBe(path.join(usb.path, "outpost-streets-work"));
    await stop(body.jobId);
  });

  it("works on this device's own disk where a network share was remembered from before, and says so once", async () => {
    // As a download kept for Add a place hands it on, or a build queued by an Outpost from before this one.
    const { jobId } = app.ctx.services.streets.tiles.buildOrWait({ regions: [KENT], workLocationId: nas.id });
    await waitFor(() => fs.existsSync(request()), "the request", 10_000);
    const asked = JSON.parse(fs.readFileSync(request(), "utf8"));
    expect(asked.work).toBeUndefined();
    expect(app.ctx.jobs.get(jobId)!.payload).toMatchObject({ workLocationId: null });
    const said = app.ctx.jobs.detail(jobId).events.filter((event) => event.message === FELL_BACK);
    expect(said).toHaveLength(1);
    // Nothing is made on the share, and nothing of the person's there is touched.
    expect(onShare()).toEqual(["notes.txt"]);
    expect(fs.readFileSync(path.join(nas.path, "notes.txt"), "utf8")).toBe("mine");
    await stop(jobId);
  });
});
