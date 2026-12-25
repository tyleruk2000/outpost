/** Every household's home on the Maps screen (features/maps/map/overlay-screen.tsx): the hook that fills them, and a portable household's card. */
import { mapOverlayScreen } from "@/features/maps/map/overlay-screen";
import { useHouseholdsOnMap } from "./map";
import { HouseholdCard } from "./map-card";
import { householdsOverlay } from "./map-overlay";

export const householdsScreen = mapOverlayScreen(householdsOverlay, {
  stage: "after-links",
  useOnMap: (context) => useHouseholdsOnMap({ engine: context.engine, browsing: context.browsing, directions: context.directions }),
  // A portable household's card, opened from its mark.
  card: ({ open, close, onDirections }) =>
    open ? (
      <HouseholdCard household={open.household} current={open.current} now={open.now} onDirections={onDirections} onClose={close} />
    ) : null,
});
