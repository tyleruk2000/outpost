/**
 * What the household's receivers heard on the Maps screen (features/maps/map/overlay-screen.tsx): the hooks that draw
 * what was heard and a receiver's range, its cards over the map, and its group in the Layers sheet.
 */
import { Link } from "react-router";
import { mapOverlayScreen, onMapOf } from "@/features/maps/map/overlay-screen";
import { meshScreen } from "@/features/mesh/map-overlay-screen";
import { HeardGroup } from "./heard";
import { heardOverlay } from "./map-overlay";
import { useHeardOnMap } from "./use-heard-on-map";
import { useRangeOnMap } from "./use-range-on-map";

export const heardScreen = mapOverlayScreen(heardOverlay, {
  // After every household's home and before the reference layers, as they always were: APRS, aircraft and ships, the
  // mesh radios the mesh overlay found, and the one card for anything heard; then a receiver's range (/maps?range=…).
  stage: "late",
  useOnMap: (context) => {
    const mesh = onMapOf(context.onMap, meshScreen);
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
