/**
 * What the household's receivers heard on the map, as the map's list of overlays takes it
 * (features/maps/map/overlay-entry.tsx): what is drawn, what is printed, and the hooks that draw what was heard and a
 * receiver's range, its group in the Layers sheet, and its cards over the map.
 */
import { Link } from "react-router";
import { mapOverlay, onMapOf } from "@/features/maps/map/overlay-entry";
import { meshOverlay } from "@/features/mesh/map-overlay";
import { formatDateTime, plural } from "@/lib/utils";
import { HEARD_CLUSTER, HeardGroup, heardLayers, heardSnapshot } from "./heard";
import { useHeardOnMap } from "./use-heard-on-map";
import { useRangeOnMap } from "./use-range-on-map";

export const heardOverlay = mapOverlay({
  id: "heard",
  // Each kind of thing heard (`HEARD_SOURCES`) is gathered into counts when zoomed out; the trail of the one opened, a
  // receiver's range and the household's own stations, pinned, are not.
  sources: [
    { id: "o-heard-trail" },
    { id: "o-heard-range" },
    { id: "o-heard-mesh", options: HEARD_CLUSTER },
    { id: "o-heard-aprs", options: HEARD_CLUSTER },
    { id: "o-heard-adsb", options: HEARD_CLUSTER },
    { id: "o-heard-ais", options: HEARD_CLUSTER },
    { id: "o-heard-pinned" },
  ],
  // Above the reference layers, under satellites and saved places.
  layers: { things: heardLayers },
  print: [
    {
      // As the map on screen shows it at this moment.
      id: "heard",
      label: "Heard on the radio",
      unavailable: () => (heardSnapshot().count === 0 ? "Nothing heard on the radio is showing on the map." : undefined),
      hint: () => `${plural(heardSnapshot().count, "mark")} as the map shows them now, with the time they were taken.`,
      initially: () => heardSnapshot().count > 0,
      apply: (draft) => {
        const snapshot = heardSnapshot();
        for (const [source, data] of snapshot.data) draft.data[source] = data;
        draft.notes.push(`Heard on the radio as at ${formatDateTime(snapshot.at)}; each mark gives its age at that time.`);
      },
    },
  ],
  // After every household's home and before the reference layers, as they always were: APRS, aircraft and ships, the
  // mesh radios the mesh overlay found, and the one card for anything heard; then a receiver's range (/maps?range=…).
  stage: "late",
  useOnMap: (context) => {
    const mesh = onMapOf(context.onMap, meshOverlay);
    const heard = useHeardOnMap({
      engine: context.engine,
      browsing: context.browsing,
      meshRadios: mesh.radios,
      home: context.home ? { lat: context.home.lat, lon: context.home.lon, name: context.home.name } : null,
      tools: context.tools,
    });
    const rangeCard = useRangeOnMap({
      engine: context.engine,
      home: context.home ? { lat: context.home.lat, lon: context.home.lon, name: context.home.name } : null,
      tools: context.tools,
    });
    return { ...heard, rangeCard, layerSources: [...(mesh.source ? [mesh.source] : []), ...heard.sources] };
  },
  // The card of anything heard, else a receiver's range: after the lines of position, before a repeater or a record.
  card: (heard) => heard.card ?? heard.rangeCard,
  // Its group in the Layers sheet, first of the overlays' rows: the mesh radios' switch, then each kind of thing heard.
  layerRows: (heard) => (
    <HeardGroup
      sources={heard.layerSources}
      footer={
        <p className="mt-1 text-small">
          <Link to="/radio/heard" className="text-primary underline underline-offset-2">
            Receivers, and the list of what was heard
          </Link>
        </p>
      }
    />
  ),
});
