/**
 * The Layers sheet on a phone, opened by the Layers button at the end of the search bar (on a wide
 * screen the same list is a popover from the Layers button over the map): one
 * list of everything that can be drawn on the map, in the order a person looks for it. The map's
 * style; the layers of the map's own list (`mapTools`, `layer: true`) as switches; the things on
 * the map that the Layers tab held (heard on the radio, satellites, the reference layers); and
 * Offline maps, a page inside the sheet.
 */
import { CloudDownload } from "lucide-react";
import { RadioGroup } from "radix-ui";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { RadioItem, Switch } from "@/components/ui/misc";
import { useBackLayer } from "../back/use-back";
import type { MapTool } from "../map-chrome";
import { MapSheet, SheetGroupHeading, SheetRow } from "./sheet";
import type { LayersAt } from "./sheet-page";

/** Each layer's name in the list, where its label in the map's list carries more (a reason it is not drawn). */
const LAYER_NAMES: Record<string, string> = {
  hillshade: "Hill shading",
  contours: "Contour lines",
  satellite: "Satellite imagery",
};

/**
 * Where what a layer draws is kept and managed, for the layers that draw data held on this device rather than worked
 * out on the spot: said under the name while nothing is wrong (a reason it is not drawn is said instead).
 */
export const LAYER_WHERE: Record<string, string> = {
  hillshade: "From hills and heights, kept on Offline maps",
  contours: "From hills and heights, kept on Offline maps",
  satellite: "From satellite pictures, kept on Offline maps",
  repeaters: "From your list in Radio, under Repeaters",
};

export interface LayerRow {
  id: string;
  name: string;
  /** Why it is not drawn just now, when it is switched on or cannot be: "No terrain is downloaded yet". */
  why?: string;
  /** Where its data is kept and managed (`LAYER_WHERE`), for a layer that draws data held. */
  where?: string;
  on: boolean;
  disabled?: boolean;
  onChange: () => void;
}

/** The map's layers as switch rows: every entry of `mapTools` that is a layer and not a choice of several. */
export function layerRows(tools: MapTool[]): LayerRow[] {
  return tools
    .filter((tool) => tool.layer && !tool.choices)
    .map((tool) => {
      const [before, ...after] = tool.label.split(": ");
      const reason = after.join(": ");
      return {
        id: tool.id,
        name: LAYER_NAMES[tool.id] ?? before ?? tool.label,
        why: reason ? reason.charAt(0).toUpperCase() + reason.slice(1) : undefined,
        where: LAYER_WHERE[tool.id],
        on: tool.pressed ?? false,
        disabled: tool.disabled,
        onChange: tool.onPress,
      };
    });
}

/** The map's styles, one to choose, as 56 px rows named as the menu named them. */
function StyleChoices({ style }: { style: MapTool }) {
  const id = useId();
  return (
    <RadioGroup.Root
      aria-label="Map style"
      value={style.value}
      onValueChange={(value) => style.onChoose?.(value)}
      className="divide-y divide-border border-y border-border"
    >
      {style.choices?.map((choice) => (
        <div key={choice.value} className="flex min-h-[56px] items-center gap-3 px-4 py-2">
          <RadioItem id={`${id}-${choice.value}`} value={choice.value} disabled={style.disabled} className="mt-0" />
          <label htmlFor={`${id}-${choice.value}`} className="min-w-0 flex-1 cursor-pointer text-body font-medium text-ink">
            {choice.label}
          </label>
        </div>
      ))}
    </RadioGroup.Root>
  );
}

function LayerSwitch({ row }: { row: LayerRow }) {
  const id = useId();
  return (
    <li className="flex min-h-[56px] items-center gap-3 px-4 py-2">
      {/* Named by its name; why it is not drawn is its description, so the name stays the same whatever the reason. */}
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block cursor-pointer text-body font-medium text-ink">
          {row.name}
        </label>
        {row.why || row.where ? (
          <span id={`${id}-why`} className="block text-small text-ink-muted">
            {row.why ?? row.where}
          </span>
        ) : null}
      </div>
      <Switch
        id={id}
        checked={row.on}
        disabled={row.disabled}
        onCheckedChange={row.onChange}
        aria-describedby={row.why || row.where ? `${id}-why` : undefined}
      />
    </li>
  );
}

/** The map's layers as one list of named switches: "Shown on the map" in the Layers sheet or popover. */
export function LayerSwitches({ tools }: { tools: MapTool[] }) {
  return (
    <ul className="divide-y divide-border border-y border-border">
      {layerRows(tools).map((row) => (
        <LayerSwitch key={row.id} row={row} />
      ))}
    </ul>
  );
}

export function LayersSheet({
  at,
  onAt,
  tools,
  things,
  offline,
  trigger,
}: {
  /** Open, and at which page; null while closed. */
  at: LayersAt | null;
  /** Moves to a page, or closes the sheet with null. */
  onAt: (at: LayersAt | null) => void;
  /** The map's list of tools and layers: its layers and its style are listed here. */
  tools: MapTool[];
  /** What the Layers tab held: heard on the radio, satellites, the reference layers and their switches. */
  things: ReactNode;
  /** What the Offline tab held, shown as a page inside the sheet. */
  offline: ReactNode;
  /** On a wide screen, the Layers button over the map: the list is its popover. */
  trigger?: ReactNode;
}) {
  // Back closes the sheet; from Offline maps, back to the sheet's first page.
  useBackLayer(at ? "sheet:layers" : null, () => onAt(null));
  useBackLayer(at === "offline" ? "sheet:layers:offline" : null, () => onAt("top"));
  const style = tools.find((tool) => tool.id === "map-style" && tool.choices);
  // Moving between the sheet's two pages, the keyboard goes to the new page's way back, and back to the row that
  // opened it (WCAG 2.4.3): the button pressed has gone each time.
  const moved = useRef<LayersAt | null>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const offlineRow = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!moved.current || moved.current !== at) return;
    moved.current = null;
    (at === "offline" ? backButton : offlineRow).current?.focus();
  }, [at]);
  const rows = layerRows(tools);
  const styleHeading = useId();
  const shownHeading = useId();
  const thingsHeading = useId();
  return (
    <MapSheet
      trigger={trigger}
      open={at !== null}
      onOpenChange={(open) => onAt(open ? (at ?? "top") : null)}
      title={at === "offline" ? "Offline maps" : "Layers"}
      back={
        at === "offline"
          ? {
              label: "Layers",
              ref: backButton,
              onBack: () => {
                moved.current = "top";
                onAt("top");
              },
            }
          : undefined
      }
    >
      {at === "offline" ? (
        <div className="flex min-h-0 flex-col">{offline}</div>
      ) : (
        <div className="pb-4">
          {style?.choices ? (
            <section aria-labelledby={styleHeading}>
              <SheetGroupHeading id={styleHeading}>Map style</SheetGroupHeading>
              {/* Names only, as the menu had them: a line under each made the styles a screenful before any layer. */}
              <StyleChoices style={style} />
            </section>
          ) : null}
          {rows.length > 0 ? (
            <section aria-labelledby={shownHeading}>
              <SheetGroupHeading id={shownHeading}>Shown on the map</SheetGroupHeading>
              <LayerSwitches tools={tools} />
            </section>
          ) : null}
          <section aria-labelledby={thingsHeading}>
            <SheetGroupHeading id={thingsHeading}>Things on the map</SheetGroupHeading>
            {things}
          </section>
          <div className="mt-4 border-y border-border">
            <SheetRow
              icon={<CloudDownload aria-hidden />}
              name="Offline maps"
              line="What covers this view, and adding a place to keep"
              more
              ref={offlineRow}
              onClick={() => {
                moved.current = "offline";
                onAt("offline");
              }}
            />
          </div>
        </div>
      )}
    </MapSheet>
  );
}
