/**
 * Routes in "What goes on it": the road networks held here, each ticked to copy it into the drive's own data, so
 * that the drive plans a drive with no connection. Nothing is downloaded: a network is a file this Outpost built.
 */
import { formatBytes, type RoadNetworksResponse } from "@outpost/shared";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { CheckRow } from "./parts";

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "roads from 20 Nov 2026", from the day the map data is of. */
function roadsFrom(dataDate: string | null): string {
  const at = dataDate ? Date.parse(`${dataDate}T00:00:00Z`) : Number.NaN;
  return Number.isFinite(at) ? `Roads from ${day.format(at)}` : "Roads for planning a drive";
}

export function RoutesToTake({ chosen, onChange }: { chosen: string[]; onChange: (ids: string[]) => void }) {
  const networks = useQuery({
    // The key the Maps screen reads the same list under, so both follow a network added or removed.
    queryKey: ["roads", "networks"],
    queryFn: () => api.get<RoadNetworksResponse>("/api/roads/networks"),
  });
  const toggle = (id: string, on: boolean) => onChange(on ? [...new Set([...chosen, id])] : chosen.filter((item) => item !== id));
  const held = networks.data?.networks ?? [];

  return (
    <div className="mt-4" data-testid="drive-routes">
      <p className="text-small font-medium text-ink">Routes</p>
      {networks.isPending ? (
        <div className="mt-1 grid gap-2" aria-busy>
          <Skeleton />
          <Skeleton className="w-2/3" />
        </div>
      ) : networks.isError ? (
        <Notice
          tone="danger"
          icon={<CircleAlert />}
          title="The routes held here could not be read"
          className="mt-1"
          action={
            <Button size="sm" onClick={() => void networks.refetch()}>
              Try again
            </Button>
          }
        >
          {errorMessage(networks.error)} The drive can still be made without them.
        </Notice>
      ) : held.length === 0 ? (
        <p className="mt-0.5 text-small text-ink-muted">
          No routes are held here. Add a place’s routes under Offline maps to take them: the drive then plans a drive with no connection.
        </p>
      ) : (
        <>
          <p className="mt-0.5 text-small text-ink-muted">
            The roads of a place, for planning a drive from the drive with no connection. Walking and cycling stays here.
          </p>
          <ul className="mt-1 divide-y divide-border border-y border-border">
            {held.map((network) => (
              <CheckRow
                key={network.id}
                id={`routes-${network.id}`}
                checked={chosen.includes(network.id)}
                disabled={!network.available}
                onChange={(on) => toggle(network.id, on)}
                title={network.name}
                detail={
                  network.available
                    ? roadsFrom(network.dataDate)
                    : "Its file is missing from this computer: add its routes again under Offline maps"
                }
                trailing={formatBytes(network.sizeBytes)}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
