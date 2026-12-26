import type { MapFilePreview, TrackImportResponse, TrackWithGeometryDto } from "@outpost/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readGeoJson } from "../src/modules/maps/geojson-reader.ts";
import { trackStats } from "../src/modules/maps/gpx.ts";
import { readKml } from "../src/modules/maps/kml-reader.ts";
import { MAP_FILE_LIMITS, plainText } from "../src/modules/maps/map-file-limits.ts";
import { mapFileFormat } from "../src/modules/maps/map-files.ts";
import { buildZip, multipart } from "./fixtures/documents/builders.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { threadMs } from "./thread-time.ts";

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
  <Document>
    <name>Lakes weekend</name>
    <description>Two days round Grasmere</description>
    <Folder>
      <name>Not the file's name</name>
      <Placemark>
        <name>Car park</name>
        <description><![CDATA[<p>Pay &amp; display<br/>Opens at 8</p>]]></description>
        <Point><coordinates>-3.0235,54.4589,64</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>Fairfield horseshoe</name>
        <LineString><coordinates>
          -2.962,54.432,100 -2.97,54.44,300
          -2.98, 54.45, 500
        </coordinates></LineString>
      </Placemark>
      <Placemark>
        <name>Access land</name>
        <Polygon>
          <outerBoundaryIs><LinearRing><coordinates>-3.0,54.4 -3.1,54.4 -3.1,54.5 -3.0,54.5 -3.0,54.4</coordinates></LinearRing></outerBoundaryIs>
          <innerBoundaryIs><LinearRing><coordinates>-3.05,54.45 -3.06,54.45 -3.06,54.46</coordinates></LinearRing></innerBoundaryIs>
        </Polygon>
      </Placemark>
      <Placemark>
        <name>Recorded</name>
        <gx:Track><when>2026-11-01T10:00:00Z</when><gx:coord>-3.01 54.41 90</gx:coord><gx:coord>-3.02 54.42 95</gx:coord></gx:Track>
      </Placemark>
      <Placemark>
        <name>Two summits</name>
        <MultiGeometry>
          <Point><coordinates>-3.01,54.49</coordinates></Point>
          <Point><coordinates>-3.02,54.50</coordinates></Point>
        </MultiGeometry>
        <ExtendedData><Data name="name"><value>ignored</value></Data></ExtendedData>
      </Placemark>
      <NetworkLink><Link><href>http://example.invalid/more.kml</href></Link></NetworkLink>
    </Folder>
  </Document>
</kml>`;

const GEOJSON = JSON.stringify({
  type: "FeatureCollection",
  name: "Council paths",
  features: [
    { type: "Feature", properties: { name: "Bench" }, geometry: { type: "Point", coordinates: [-1.5, 53.8] } },
    {
      type: "Feature",
      properties: { title: "Riverside path", description: "Surfaced" },
      geometry: {
        type: "LineString",
        coordinates: [
          [-1.5, 53.8],
          [-1.51, 53.81],
        ],
      },
    },
    {
      type: "Feature",
      properties: { NAME: "Park" },
      geometry: {
        type: "MultiPolygon",
        coordinates: [
          [
            [
              [-1.5, 53.8],
              [-1.6, 53.8],
              [-1.6, 53.9],
            ],
          ],
          [
            [
              [-1.4, 53.7],
              [-1.41, 53.7],
              [-1.41, 53.71],
              [-1.4, 53.7],
            ],
          ],
        ],
      },
    },
    {
      type: "Feature",
      properties: null,
      geometry: {
        type: "GeometryCollection",
        geometries: [
          {
            type: "MultiPoint",
            coordinates: [
              [-1.2, 53.1],
              [500, 900],
            ],
          },
        ],
      },
    },
  ],
});

describe("reading KML", () => {
  it("reads points as places, lines and tracks as lines, polygons as outlines", () => {
    const parsed = readKml(KML);
    expect(parsed.name).toBe("Lakes weekend");
    expect(parsed.description).toBe("Two days round Grasmere");
    expect(parsed.lines).toBe(2);
    expect(parsed.outlines).toBe(1);
    expect(parsed.waypoints).toBe(3);

    const [line, track, outline, carPark] = parsed.collection.features;
    expect(line?.properties.name).toBe("Fairfield horseshoe");
    expect(line?.geometry).toEqual({
      type: "LineString",
      coordinates: [
        [-2.962, 54.432, 100],
        [-2.97, 54.44, 300],
        [-2.98, 54.45, 500],
      ],
    });
    expect(track?.geometry).toEqual({
      type: "LineString",
      coordinates: [
        [-3.01, 54.41, 90],
        [-3.02, 54.42, 95],
      ],
    });
    expect(outline?.properties).toMatchObject({ name: "Access land", _outline: true });
    // Two rings; the inner one left open by its writer is closed.
    expect(outline?.geometry.type).toBe("MultiLineString");
    const rings = (outline!.geometry as { coordinates: number[][][] }).coordinates;
    expect(rings[1]?.at(-1)).toEqual(rings[1]?.[0]);
    expect(carPark?.properties).toEqual({ name: "Car park", desc: "Pay & display\nOpens at 8" });
    expect(carPark?.geometry).toEqual({ type: "Point", coordinates: [-3.0235, 54.4589, 64] });
  });

  it("refuses what is not KML, and declarations", () => {
    expect(() => readKml("<gpx></gpx>")).toThrow(/not KML/);
    expect(() => readKml("<kml><Placemark>")).toThrow(/not well-formed/);
    expect(() => readKml("<kml><Document><name>Empty</name></Document></kml>")).toThrow(/no points, lines or outlines/);
  });

  it("stops at its limits", () => {
    const point = "<Placemark><Point><coordinates>1,2</coordinates></Point></Placemark>";
    expect(() => readKml(`<kml>${point.repeat(MAP_FILE_LIMITS.places + 1)}</kml>`)).toThrow(/more than 20,000 points/);
    const line = "<Placemark><LineString><coordinates>1,2 1,3</coordinates></LineString></Placemark>";
    expect(() => readKml(`<kml>${line.repeat(MAP_FILE_LIMITS.lines + 1)}</kml>`)).toThrow(/more than 10,000 lines/);
  });
});

const FOLDERS = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Three walks</name>
    <Placemark><name>Loose line</name><LineString><coordinates>-3,54 -3.01,54.01</coordinates></LineString></Placemark>
    <Folder>
      <name>Monday</name>
      <Placemark><name>Out</name><LineString><coordinates>-3,54 -3.1,54.1</coordinates></LineString></Placemark>
      <Placemark><name>Back</name><LineString><coordinates>-3.1,54.1 -3,54</coordinates></LineString></Placemark>
      <Placemark><name>Lunch</name><Point><coordinates>-3.05,54.05</coordinates></Point></Placemark>
      <Folder>
        <name>Detour</name>
        <Placemark><name>Wood</name><Polygon><outerBoundaryIs><LinearRing><coordinates>-3,54 -3.02,54 -3.02,54.02 -3,54</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
      </Folder>
    </Folder>
    <Folder>
      <name>Only places</name>
      <Placemark><name>Pub</name><Point><coordinates>-3.2,54.2</coordinates></Point></Placemark>
    </Folder>
  </Document>
</kml>`;

describe("reading KML in folders", () => {
  it("makes one route for each folder that holds lines, and one of what lies in none", () => {
    const parsed = readKml(FOLDERS);
    expect(parsed.name).toBe("Three walks");
    expect(parsed.routes?.map((route) => [route.name, route.features.map((feature) => feature.properties.name)])).toEqual([
      ["Three walks", ["Loose line"]],
      ["Monday", ["Out", "Back"]],
      ["Detour", ["Wood"]],
    ]);
    // Points are places, whichever folder they are in.
    expect(parsed.waypoints).toBe(2);
  });

  it("keeps a file whose lines are all in one folder as one route", () => {
    expect(readKml(KML).routes).toBeUndefined();
  });
});

describe("reading GeoJSON", () => {
  it("reads every kind of geometry, and names from the usual properties", () => {
    const parsed = readGeoJson(GEOJSON);
    expect(parsed).toMatchObject({ name: "Council paths", lines: 1, outlines: 1, waypoints: 2 });
    const [line, outline, bench, other] = parsed.collection.features;
    expect(line?.properties).toEqual({ name: "Riverside path", desc: "Surfaced" });
    expect(outline?.properties).toEqual({ name: "Park", _outline: true });
    expect((outline!.geometry as { coordinates: number[][][] }).coordinates).toHaveLength(2);
    expect(bench?.properties.name).toBe("Bench");
    // The position nowhere on Earth is dropped.
    expect(other?.geometry).toEqual({ type: "Point", coordinates: [-1.2, 53.1] });
  });

  it("leaves outlines out of the distance but not out of the extent", () => {
    const parsed = readGeoJson(GEOJSON);
    const stats = trackStats({
      type: "FeatureCollection",
      features: parsed.collection.features.filter((f) => f.geometry.type !== "Point"),
    });
    const lineOnly = trackStats({ type: "FeatureCollection", features: [parsed.collection.features[0]!] });
    expect(stats.distanceMeters).toBe(lineOnly.distanceMeters);
    expect(stats.bounds).toEqual([-1.6, 53.7, -1.4, 53.9]);
    expect(stats.pointCount).toBe(2 + 4 + 4);
  });

  it("refuses another coordinate system, and positions in metres", () => {
    const grid = { type: "FeatureCollection", crs: { type: "name", properties: { name: "urn:ogc:def:crs:EPSG::27700" } }, features: [] };
    expect(() => readGeoJson(JSON.stringify(grid))).toThrow(/another coordinate system \(urn:ogc:def:crs:EPSG::27700\)/);
    const wgs = { ...grid, crs: { type: "name", properties: { name: "urn:ogc:def:crs:OGC:1.3:CRS84" } }, features: [GEOJSON_POINT] };
    expect(readGeoJson(JSON.stringify(wgs)).waypoints).toBe(1);
    const metres = { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [430000, 433000] } };
    expect(() => readGeoJson(JSON.stringify(metres))).toThrow(/not longitude and latitude/);
  });

  it("counts brackets before parsing anything", () => {
    expect(() => readGeoJson("[".repeat(MAP_FILE_LIMITS.depth + 1))).toThrow(/nests/);
    expect(() => readGeoJson(`[${"[],".repeat(MAP_FILE_LIMITS.jsonContainers)}[]]`)).toThrow(/more than Outpost reads at once/);
    // Brackets inside strings are text.
    expect(readGeoJson(JSON.stringify({ ...GEOJSON_POINT, properties: { name: "[[[[".repeat(100) } })).waypoints).toBe(1);
    expect(() => readGeoJson("{not json")).toThrow(/not valid JSON/);
    expect(() => readGeoJson('{"type":"Topology"}')).toThrow(/not GeoJSON/);
  });
});

const GEOJSON_POINT = { type: "Feature", properties: { name: "Here" }, geometry: { type: "Point", coordinates: [-1, 52] } };

describe("telling formats apart", () => {
  it("goes by the name, then by the first bytes", () => {
    expect(mapFileFormat("a.KML", Buffer.from(""))).toBe("kml");
    expect(mapFileFormat("a.json", Buffer.from(""))).toBe("geojson");
    expect(mapFileFormat("download", Buffer.from("PK\u0003\u0004"))).toBe("kmz");
    expect(mapFileFormat("download", Buffer.from('﻿  {"type":"Feature"}'))).toBe("geojson");
    expect(mapFileFormat("download", Buffer.from('<?xml version="1.0"?><kml xmlns="x">'))).toBe("kml");
    expect(mapFileFormat("download", Buffer.from("<gpx version='1.1'>"))).toBe("gpx");
    expect(mapFileFormat("notes.txt", Buffer.from("hello"))).toBeUndefined();
  });

  it("makes descriptions plain text", () => {
    expect(plainText("<b>Bold</b>&nbsp;and <i>more</i><br>next")).toBe("Bold and more\nnext");
  });

  it("reads a name of unclosed angle brackets in a moment", () => {
    // A GeoJSON name is not capped before it is made plain; each unclosed "<" once sent
    // the search to the end of the text.
    // This thread's own time (`thread-time.ts`), not the clock's, which a busy machine runs on.
    const started = threadMs();
    plainText("<".repeat(200_000));
    plainText("<br".repeat(100_000));
    expect(threadMs() - started).toBeLessThan(2000);
  });
});

describe("importing map files", () => {
  let app: TestApp;
  beforeEach(async () => {
    app = await createTestApp();
  });
  afterEach(async () => {
    await app.close();
  });

  const send = (url: string, name: string, content: string | Buffer, fields: Record<string, string> = {}) => {
    const { payload, headers } = multipart(fields, [{ name, content }]);
    return app.api<TrackImportResponse & MapFilePreview & { error?: { message: string } }>("POST", url, payload, { headers });
  };

  it("says what a file would make, and saves nothing", async () => {
    const preview = await send("/api/maps/files/preview", "lakes.kml", KML);
    expect(preview.status).toBe(200);
    expect(preview.body).toEqual({ format: "kml", name: "Lakes weekend", points: 3, lines: 2, outlines: 1, linePoints: 3 + 2 + 5 + 4 });
    expect((await app.api("GET", "/api/maps/tracks")).body.tracks).toEqual([]);
    expect((await app.api("GET", "/api/maps/markers")).body.markers).toEqual([]);
  });

  it("imports KML as one new route and new places, beside what is there", async () => {
    const before = await app.api("POST", "/api/maps/markers", { name: "Home", lat: 54, lon: -3 });
    expect(before.status).toBe(200);
    const first = await send("/api/maps/files/import", "lakes.kml", KML, { color: "violet" });
    expect(first.status).toBe(200);
    expect(first.body.track).toMatchObject({
      name: "Lakes weekend",
      description: "Two days round Grasmere",
      color: "violet",
      sourceFilename: "lakes.kml",
    });
    expect(first.body.outlines).toBe(1);
    expect(first.body.markers.map((marker) => marker.name)).toEqual(["Car park", "Two summits", "Two summits"]);
    expect(first.body.markers[0]?.note).toBe("Pay & display\nOpens at 8");

    const track = (await app.api<{ track: TrackWithGeometryDto }>("GET", `/api/maps/tracks/${first.body.track!.id}`)).body.track;
    expect(track.geojson.features).toHaveLength(3);
    // Reshaping the route's line keeps its outline.
    const reshaped = await app.api("PUT", `/api/maps/tracks/${track.id}/points`, {
      points: [
        { lat: 54.43, lon: -2.96 },
        { lat: 54.44, lon: -2.97 },
      ],
    });
    expect(reshaped.status).toBe(200);
    const after = (await app.api<{ track: TrackWithGeometryDto }>("GET", `/api/maps/tracks/${track.id}`)).body.track;
    expect(after.geojson.features.filter((feature) => (feature as { properties: { _outline?: true } }).properties._outline)).toHaveLength(
      1,
    );
    // The same file again makes another of each; nothing is replaced.
    await send("/api/maps/files/import", "lakes.kml", KML);
    expect((await app.api("GET", "/api/maps/tracks")).body.tracks).toHaveLength(2);
    expect((await app.api("GET", "/api/maps/markers")).body.markers).toHaveLength(7);
  });

  it("imports a KML file with lines in several folders as a route for each", async () => {
    const preview = await send("/api/maps/files/preview", "walks.kml", FOLDERS);
    expect(preview.body).toMatchObject({ routes: 3, lines: 3, outlines: 1, points: 2 });
    const done = await send("/api/maps/files/import", "walks.kml", FOLDERS, { color: "blue" });
    expect(done.status).toBe(200);
    expect([done.body.track, ...(done.body.moreTracks ?? [])].map((track) => [track?.name, track?.color])).toEqual([
      ["Three walks", "blue"],
      ["Monday", "blue"],
      ["Detour", "blue"],
    ]);
    expect(done.body.markers.map((marker) => marker.name)).toEqual(["Lunch", "Pub"]);
    expect((await app.api("GET", "/api/maps/tracks")).body.tracks).toHaveLength(3);
  });

  it("exports routes as KML and GeoJSON, outlines as areas, and reads its own KML back as the same routes", async () => {
    const lakes = (await send("/api/maps/files/import", "lakes.kml", KML, { color: "violet" })).body.track!;
    const walks = await send("/api/maps/files/import", "walks.kml", FOLDERS);
    const ids = [walks.body.track!.id, ...walks.body.moreTracks!.map((track) => track.id)];

    const one = await app.api("GET", `/api/maps/tracks/${lakes.id}/export.kml`);
    expect(one.status).toBe(200);
    expect(one.headers["content-type"]).toContain("application/vnd.google-earth.kml+xml");
    expect(one.headers["content-disposition"]).toContain("Lakes weekend.kml");
    expect(one.headers["content-security-policy"]).toContain("sandbox");
    const kml = one.body as unknown as string;
    expect(kml).toContain("<name>Lakes weekend</name>");
    // The outline is a polygon again, with its hole.
    expect(kml).toMatch(/<Polygon><outerBoundaryIs>.*<innerBoundaryIs>/);
    expect(kml).toContain("<color>ffcc628d</color>");

    const geo = await app.api("GET", `/api/maps/tracks/${lakes.id}/export.geojson`);
    expect(geo.headers["content-type"]).toContain("application/geo+json");
    const collection = geo.body as unknown as {
      features: Array<{ geometry: { type: string; coordinates: unknown[] }; properties: { kind: string; route: string } }>;
    };
    const area = collection.features.find((feature) => feature.properties.kind === "area")!;
    expect(area.geometry.type).toBe("Polygon");
    expect(area.geometry.coordinates).toHaveLength(2);
    expect(collection.features.filter((feature) => feature.properties.kind === "route")).toHaveLength(2);

    // Everything chosen, with the places, as one KML file: a folder for each route and one for the places.
    const all = await app.api("GET", `/api/maps/export.kml?markers=1&tracks=${ids.join(",")}`);
    expect(all.status).toBe(200);
    const text = all.body as unknown as string;
    expect(text.match(/<Folder>/g)).toHaveLength(4);
    expect(text).toContain("<name>Saved places</name>");
    const back = await send("/api/maps/files/preview", "back.kml", text);
    expect(back.body).toMatchObject({ routes: 3 });

    expect((await app.api("GET", "/api/maps/export.geojson")).status).toBe(400);
    expect((await app.api("GET", `/api/maps/tracks/${lakes.id}/export.shp`)).status).toBe(400);
    // GPX is as it was.
    expect((await app.api("GET", `/api/maps/tracks/${lakes.id}/export.gpx`)).headers["content-type"]).toContain("gpx");
  });

  it("opens a KMZ and reads its doc.kml", async () => {
    const kmz = await buildZip([
      { name: "files/other.kml", content: "<kml><Placemark><Point><coordinates>9,9</coordinates></Point></Placemark></kml>" },
      { name: "doc.kml", content: KML },
      { name: "files/picture.png", content: Buffer.from([1, 2, 3]) },
    ]);
    const preview = await send("/api/maps/files/preview", "lakes.kmz", kmz);
    expect(preview.body).toMatchObject({ format: "kmz", name: "Lakes weekend", points: 3 });
    const empty = await buildZip([{ name: "readme.txt", content: "no map here" }]);
    const refused = await send("/api/maps/files/preview", "empty.kmz", empty);
    expect(refused.status).toBe(400);
    expect(refused.body.error?.message).toMatch(/holds no KML document/);
    const broken = await send("/api/maps/files/preview", "broken.kmz", Buffer.from("PK not really"));
    expect(broken.status).toBe(400);
  });

  it("refuses a KMZ whose KML unpacks to more than the limit", async () => {
    const big = `<kml><Document><name>${"x".repeat(21 * 1024 * 1024)}</name></Document></kml>`;
    const kmz = await buildZip([{ name: "doc.kml", content: big }]);
    expect(kmz.length).toBeLessThan(1024 * 1024);
    const refused = await send("/api/maps/files/preview", "big.kmz", kmz);
    expect(refused.status).toBe(400);
    expect(refused.body.error?.message).toMatch(/larger than 20 MB once unpacked/);
  });

  it("imports GeoJSON, with a file of points alone making places and no route", async () => {
    const result = await send("/api/maps/files/import", "paths.geojson", GEOJSON);
    expect(result.status).toBe(200);
    expect(result.body.track?.name).toBe("Council paths");
    expect(result.body.markers).toHaveLength(2);
    const points = await send(
      "/api/maps/files/import",
      "benches.json",
      JSON.stringify({ type: "FeatureCollection", features: [GEOJSON_POINT] }),
    );
    expect(points.body.track).toBeNull();
    expect(points.body.markers.map((marker) => marker.name)).toEqual(["Here"]);
  });

  it("keeps a GPX file's waypoints on its route unless asked", async () => {
    const gpx =
      '<gpx xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="54" lon="-3"><name>Top</name></wpt><rte><rtept lat="54" lon="-3"/><rtept lat="54.1" lon="-3"/></rte></gpx>';
    const kept = await send("/api/maps/files/import", "walk.gpx", gpx);
    expect(kept.body.markers).toEqual([]);
    const asPlaces = await send("/api/maps/files/import", "walk.gpx", gpx, { importWaypointsAsMarkers: "1" });
    expect(asPlaces.body.markers.map((marker) => marker.name)).toEqual(["Top"]);
    expect((await send("/api/maps/files/preview", "walk.gpx", gpx)).body).toMatchObject({
      format: "gpx",
      points: 1,
      lines: 1,
      outlines: 0,
    });
  });

  it("refuses files it cannot read, and says why", async () => {
    const other = await send("/api/maps/files/import", "notes.txt", "hello");
    expect(other.status).toBe(400);
    expect(other.body.error?.message).toMatch(/GPX, KML, KMZ or GeoJSON/);
    const doctype = await send("/api/maps/files/import", "bad.kml", '<!DOCTYPE kml [<!ENTITY a "a">]><kml/>');
    expect(doctype.body.error?.message).toMatch(/DOCTYPE/);
    const tooBig = await send("/api/maps/files/import", "huge.geojson", Buffer.alloc(20 * 1024 * 1024 + 1, 0x20));
    expect(tooBig.status).toBe(413);
  });
});

describe("an export read back (outpost-b77z)", () => {
  let app: TestApp;
  beforeEach(async () => {
    app = await createTestApp();
  });
  afterEach(async () => {
    await app.close();
  });

  const send = (url: string, name: string, content: string | Buffer, fields: Record<string, string> = {}) => {
    const { payload, headers } = multipart(fields, [{ name, content }]);
    return app.api<TrackImportResponse & { error?: { message: string } }>("POST", url, payload, { headers });
  };
  const text = async (url: string) => (await app.app.inject({ method: "GET", url, headers: { host: "localhost" } })).body;

  /** A recording, with a time at each point and heights, and a waypoint on it with all a waypoint holds. */
  const TIMED = `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="54.45" lon="-3.2"><ele>978</ele><time>2026-11-01T11:00:00Z</time><name>Top &amp; cairn</name><desc>A &lt;windy&gt; place</desc><sym>Summit</sym></wpt>
  <trk><name>Morning</name><trkseg>
    <trkpt lat="54.4" lon="-3.1"><ele>100</ele><time>2026-11-01T10:00:00Z</time></trkpt>
    <trkpt lat="54.42" lon="-3.15"><ele>420.5</ele><time>2026-11-01T10:30:00Z</time></trkpt>
    <trkpt lat="54.45" lon="-3.2"><ele>978</ele><time>2026-11-01T11:00:00Z</time></trkpt>
  </trkseg></trk>
</gpx>`;

  /** Everything a person can save on the map, in every kind there is. */
  async function saveEverything() {
    const red = await app.api("POST", "/api/maps/markers", {
      name: "Red hut & co <b>",
      note: "Line one\nLine two <i>",
      lat: 54.5,
      lon: -3.25,
      color: "red",
      icon: "home",
      isFavorite: true,
    });
    expect(red.status).toBe(200);
    await app.api("POST", "/api/maps/markers", { name: "Plain", lat: 54.51, lon: -3.26 });
    const drawn = await app.api<{ track: { id: string } }>("POST", "/api/maps/tracks", {
      name: "Drawn route",
      description: "Route desc",
      color: "violet",
      points: [
        { lat: 54.4, lon: -3.0 },
        { lat: 54.41, lon: -3.02 },
        { lat: 54.43, lon: -3.01 },
      ],
    });
    expect(drawn.status).toBe(200);
    // A second route of the same name: the two must stay two.
    const area = (await send("/api/maps/files/import", "area.kml", KML)).body.track!;
    await app.api("PATCH", `/api/maps/tracks/${area.id}`, { name: "Drawn route", color: "blue", description: "Has an area" });
    const timed = (await send("/api/maps/files/import", "timed.gpx", TIMED)).body.track!;
    await app.api("PATCH", `/api/maps/tracks/${timed.id}`, { name: "Timed walk", color: "amber", description: "Two\nlines" });
    // The KML's own places are not what is checked here.
    for (const marker of (await app.api<{ markers: Array<{ id: string; name: string }> }>("GET", "/api/maps/markers")).body.markers)
      if (marker.name !== "Plain" && marker.name !== "Red hut & co <b>") await app.api("DELETE", `/api/maps/markers/${marker.id}`);
    return [drawn.body.track.id, area.id, timed.id];
  }

  /** What is saved, as a person would compare it: every field of every route, line, waypoint and place. */
  async function saved() {
    const near = (value: unknown): unknown =>
      Array.isArray(value) ? value.map(near) : typeof value === "number" ? Math.round(value * 1e5) / 1e5 : value;
    const list = (
      await app.api<{ tracks: Array<{ id: string; name: string; description: string; color: string }> }>("GET", "/api/maps/tracks")
    ).body.tracks;
    const routes = [];
    for (const item of list) {
      const track = (await app.api<{ track: TrackWithGeometryDto }>("GET", `/api/maps/tracks/${item.id}`)).body.track;
      routes.push({
        name: track.name,
        description: track.description,
        color: track.color,
        features: (track.geojson.features as Array<{ geometry: { type: string; coordinates: unknown }; properties: object }>).map(
          (feature) => {
            // How a line was made (drawn, with its sampled heights) and the GPX element it was are not part of what it is.
            const { _drawn, _elevation, _profile, _gpxType, name, ...properties } = feature.properties as Record<string, unknown>;
            return {
              type: feature.geometry.type,
              coordinates: near(feature.geometry.coordinates),
              properties: feature.geometry.type === "Point" ? { name, ...properties } : properties,
            };
          },
        ),
      });
    }
    routes.sort((a, b) => `${a.name}${a.color}`.localeCompare(`${b.name}${b.color}`));
    const markers = (await app.api<{ markers: Array<Record<string, unknown>> }>("GET", "/api/maps/markers")).body.markers.map(
      ({ name, note, lat, lon, color, icon, isFavorite }) => ({ name, note, lat, lon, color, icon, isFavorite }),
    );
    markers.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return { routes, markers };
  }

  it.each(["gpx", "kml", "geojson"])("gives back every route and place as they were, from %s", async (format) => {
    const ids = await saveEverything();
    const before = await saved();
    expect(before.routes).toHaveLength(3);
    expect(before.markers).toHaveLength(2);
    const file = await text(`/api/maps/export.${format}?markers=1&tracks=${ids.join(",")}`);

    for (const track of (await app.api<{ tracks: Array<{ id: string }> }>("GET", "/api/maps/tracks")).body.tracks)
      await app.api("DELETE", `/api/maps/tracks/${track.id}`);
    for (const marker of (await app.api<{ markers: Array<{ id: string }> }>("GET", "/api/maps/markers")).body.markers)
      await app.api("DELETE", `/api/maps/markers/${marker.id}`);

    // Before it is read in, the dialog is told which points were places and which are waypoints on the routes.
    expect((await send("/api/maps/files/preview", `outpost-map-export.${format}`, file)).body).toMatchObject({
      points: 3,
      places: 2,
      routes: 3,
    });
    const back = await send("/api/maps/files/import", `outpost-map-export.${format}`, file);
    expect(back.status).toBe(200);
    expect(await saved()).toEqual(before);
  });

  it("gives back one route exported alone, by its own name, from each format", async () => {
    const [drawn] = await saveEverything();
    for (const format of ["gpx", "kml", "geojson"]) {
      const file = await text(`/api/maps/tracks/${drawn}/export.${format}`);
      const back = await send("/api/maps/files/import", `drawn.${format}`, file);
      expect(back.body.track).toMatchObject({ name: "Drawn route", color: "violet", description: "Route desc" });
      expect(back.body.moreTracks).toBeUndefined();
      expect(back.body.markers).toEqual([]);
    }
  });

  it("reads a planned route's file as its line: the directions in it, marked as such, are not a second line", async () => {
    // As Directions writes it (apps/web/src/features/maps/road-route/route-gpx.ts): the ends as waypoints, every line
    // of the directions as a route point, the line as a track.
    const planned = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Outpost" xmlns="http://www.topografix.com/GPX/1/1" xmlns:outpost="urn:outpost:map:1">
  <metadata><name>Leatherhead to Box Hill</name></metadata>
  <wpt lat="51.296500" lon="-0.330300"><name>Start: Leatherhead</name><type>start</type></wpt>
  <wpt lat="51.255600" lon="-0.310600"><name>End: Box Hill</name><type>end</type></wpt>
  <rte>
    <name>Leatherhead to Box Hill</name>
    <extensions><outpost:directions/></extensions>
    <rtept lat="51.296500" lon="-0.330300"><name>Walk south on Station Road</name></rtept>
    <rtept lat="51.280000" lon="-0.300000"><name>Turn left onto Church Street (B2450)</name></rtept>
    <rtept lat="51.255600" lon="-0.310600"><name>Arrive at Box Hill</name></rtept>
  </rte>
  <trk>
    <name>Leatherhead to Box Hill</name>
    <trkseg>
      <trkpt lat="51.296500" lon="-0.330300"/>
      <trkpt lat="51.280000" lon="-0.325000"/>
      <trkpt lat="51.255600" lon="-0.310600"/>
    </trkseg>
  </trk>
</gpx>`;
    const preview = await send("/api/maps/files/preview", "planned.gpx", planned);
    expect(preview.body).toMatchObject({ lines: 1, points: 2 });
    const back = await send("/api/maps/files/import", "planned.gpx", planned);
    expect(back.status).toBe(200);
    const track = back.body.track!;
    expect(track.name).toBe("Leatherhead to Box Hill");
    // The track alone: the route points' straight lines would add their own length to it.
    const line: [number, number][] = [
      [-0.3303, 51.2965],
      [-0.325, 51.28],
      [-0.3106, 51.2556],
    ];
    expect(track.distanceMeters).toBeCloseTo(
      trackStats({
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line } }],
      }).distanceMeters,
      0,
    );
    expect(track.pointCount).toBe(3);
    // The ends stay on the route, as any GPX file's waypoints do unless asked to be places.
    expect(back.body.markers).toEqual([]);
  });
});
