/**
 * The card of a portable household's mark on the map: which household, where it was last said to be and when,
 * Directions to it, and "We're here now" to change it (outpost-x0q9). A fixed household's home is a saved place, whose
 * own card opens instead.
 */
import { type HouseholdDto, homeLabel } from "@outpost/shared";
import { MapPin, Route as RouteIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatPosition } from "@/features/maps/lib/coords";
import { MapCard } from "@/features/maps/map-chrome";
import { HereDialog } from "./here";

export function HouseholdCard({
  household,
  current,
  now,
  onDirections,
  onClose,
}: {
  household: HouseholdDto;
  /** The household the map's "near home" is for: Directions start from it, so none are offered to it. */
  current: boolean;
  now: number;
  onDirections?: (to: { name: string; lat: number; lon: number }) => void;
  onClose: () => void;
}) {
  const [changing, setChanging] = useState(false);
  const home = household.home;
  if (!home) return null;
  return (
    <MapCard title={<span className="font-title">{household.name}</span>} onClose={onClose} closeLabel="Close this card" labelled>
      <p className="text-small text-ink">{homeLabel(home, now)}</p>
      <p className="tabular mt-1 font-mono text-[0.8125rem] text-ink">{formatPosition(home.lat, home.lon, "decimal").text}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {onDirections && !current ? (
          <Button
            size="sm"
            variant="primary"
            onClick={() => onDirections({ name: household.name, lat: home.lat, lon: home.lon })}
            className="max-md:h-11 md:pointer-coarse:h-11"
          >
            <RouteIcon aria-hidden /> Directions
          </Button>
        ) : null}
        <Button size="sm" variant="secondary" onClick={() => setChanging(true)} className="max-md:h-11 md:pointer-coarse:h-11">
          <MapPin aria-hidden /> We're here now
        </Button>
      </div>
      <HereDialog household={household} open={changing} onOpenChange={setChanging} />
    </MapCard>
  );
}
