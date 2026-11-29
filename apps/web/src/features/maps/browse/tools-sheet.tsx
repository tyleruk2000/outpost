/**
 * The Tools sheet on a phone, opened by the Tools button over the map (on a wide screen the same
 * list is a popover from that button): every tool of the map's
 * list (`mapTools`) that is not a layer, Where I am or North up, by name and with a line saying
 * what it does, then the three that act on the centre of the map as the menu of a long press
 * does on a point. Choosing one closes the sheet and takes the tool up as the column of icons did.
 */
import { Clock, Radio, Sunrise } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useBackLayer } from "../back/use-back";
import type { MapTool } from "../map-chrome";
import { MapSheet, SheetRow } from "./sheet";

/** The name and the line of each tool, in the order they are listed. */
const TOOL_WORDS: Record<string, { name: string; line: string }> = {
  measure: { name: "Measure a distance", line: "The length of a path across the map, leg by leg" },
  draw: { name: "Draw a route", line: "Place points to make a route to keep" },
  "add-place": { name: "Save a place", line: "Keep a point with a name and a note" },
  record: { name: "Record a track", line: "Keep the way you go, from this device's position" },
  sight: { name: "Line of sight", line: "Whether two points can see each other over the ground" },
  resection: { name: "Find where you are from bearings", line: "From compass bearings to landmarks you can see" },
  print: { name: "Print or save as PDF", line: "A paper map of part of this one" },
};
const ORDER = Object.keys(TOOL_WORDS);

/** What the three tools that act on the centre of the map do. */
export interface HereTools {
  onReach: () => void;
  onSun: () => void;
  onRange: () => void;
}

export interface ToolRow {
  id: string;
  name: string;
  line: string;
  icon: ReactNode;
  /** In hand (a tool) or running (a recording); undefined for one that is only done. */
  pressed?: boolean;
  disabled?: boolean;
  onChoose: () => void;
}

export function toolRows(tools: MapTool[], here: HereTools): ToolRow[] {
  const listed = tools
    .filter((tool) => !tool.layer && !tool.choices && tool.id !== "locate" && tool.id !== "north")
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((tool): ToolRow => {
      const words = TOOL_WORDS[tool.id];
      return {
        id: tool.id,
        // A recording's own state ("Recording: show the figures") is its name while it runs.
        name: tool.id === "record" && tool.pressed ? tool.label : (words?.name ?? tool.label),
        line: words?.line ?? "",
        icon: tool.icon,
        pressed: tool.pressed,
        disabled: tool.disabled,
        onChoose: tool.onPress,
      };
    });
  return [
    ...listed,
    {
      id: "reach",
      name: "Reachable from here",
      line: "How far you get in a set time from the centre of the map",
      icon: <Clock />,
      onChoose: here.onReach,
    },
    { id: "sun", name: "Sun times here", line: "Sunrise and sunset at the centre of the map", icon: <Sunrise />, onChoose: here.onSun },
    {
      id: "range",
      name: "Estimated radio range",
      line: "How far a radio at the centre of the map could reach",
      icon: <Radio />,
      onChoose: here.onRange,
    },
  ];
}

const rank = (id: string) => {
  const at = ORDER.indexOf(id);
  return at < 0 ? ORDER.length : at;
};

export function ToolsSheet({
  open,
  onOpenChange,
  tools,
  here,
  trigger,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tools: MapTool[];
  here: HereTools;
  /** On a wide screen, the Tools button over the map: the list is its popover. */
  trigger?: ReactNode;
}) {
  /**
   * A row chosen: the sheet has gone, and its tool is about to be taken up. The sheet keeps its place in Back until
   * then, so that the tool's own entry takes the sheet's in the same step (back/back-stack.ts) rather than the sheet's
   * being taken back first and the tool left with none until the next press.
   */
  const [handing, setHanding] = useState(false);
  useBackLayer(open || handing ? "sheet:tools" : null, () => onOpenChange(false));
  const rows = toolRows(tools, here);
  return (
    <MapSheet open={open} onOpenChange={onOpenChange} title="Tools" trigger={trigger}>
      <ul className="divide-y divide-border border-b border-border">
        {rows.map((row) => (
          <li key={row.id}>
            <SheetRow
              icon={row.icon}
              name={row.name}
              line={row.line}
              trailing={row.pressed ? "In use" : undefined}
              aria-pressed={row.pressed}
              disabled={row.disabled}
              className="disabled:opacity-50"
              onClick={() => {
                setHanding(true);
                onOpenChange(false);
                // Once the sheet has gone and given the keyboard back to the Tools button: a tool that takes the
                // keyboard (drawing gives it to the map) then has it.
                window.setTimeout(() => {
                  row.onChoose();
                  setHanding(false);
                }, 0);
              }}
            />
          </li>
        ))}
      </ul>
    </MapSheet>
  );
}
