/**
 * "Print or save as PDF": a paper map of part of the map, on one page, for when the
 * phone is flat.
 *
 * Two steps. First, on the map: a box the shape of the page says what will be on it.
 * It is the same box, with the same handles, as the one for downloading a region, held
 * to the page's shape; paper, which way up and the scale are chosen here because they
 * decide that shape and size. Then the page itself (print-dialog.tsx): a preview, what
 * to put on it, and the file. The state of both is `usePrint` (use-print.ts).
 *
 * On a wide screen the first step is a card in the panel beside the map, or at the foot of the
 * map while the panel is put away. On a phone it is a
 * task (task/frame.tsx): "Print" and the paper in the bar at the top, the choices in the
 * sheet at the foot, and the box on the map between them.
 *
 * Loaded when the tool is first taken up, so the rest of the maps screen does not carry it.
 */
import { useCallback, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Segmented, Select } from "@/components/ui/misc";
import { formatScale, ROUND_SCALES } from "@/lib/map/scale";
import type { StyleInput } from "@/lib/map/style";
import { PAPER_IDS, PAPERS, paperName } from "@/lib/pdf/paper";
import { cn } from "@/lib/utils";
import type { ReadoutFormat } from "../lib/coords";
import type { MapEngine } from "../map/engine";
import type { OverlaySource } from "../map/overlays";
import { MapCard } from "../map-chrome";
import { sheetPad, TaskSheet } from "../task/frame";
import { TaskBar } from "../task/task-bar";
import { mapCardFoot } from "../ui";
import { PrintDialog } from "./print-dialog";
import { type Print, usePrint } from "./use-print";

const SCALE_USES: Record<number, string> = {
  10000: "A town or a village",
  25000: "Walking",
  50000: "Walking and cycling",
  100000: "Cycling and touring",
  250000: "A region",
};

const HOW = "The box on the map is the page. Drag its corners and edges, or move the map and choose “Centre the box here”.";

function Settings({ print }: { print: Print }) {
  const { prefs, held, scale } = print;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label="Paper"
          value={prefs.paper}
          onChange={(paper) => print.repaper({ paper })}
          options={PAPER_IDS.map((id) => ({ value: id, label: PAPERS[id].label, description: PAPERS[id].millimetres }))}
          className="w-auto min-w-[7.5rem] flex-1"
        />
        <Segmented
          label="Which way up"
          value={prefs.orientation}
          onChange={(orientation) => print.repaper({ orientation })}
          options={[
            { value: "portrait", label: "Portrait" },
            { value: "landscape", label: "Landscape" },
          ]}
        />
      </div>
      <Select
        aria-label="Scale"
        value={held === null ? "fit" : String(held)}
        onChange={print.rescale}
        options={[
          {
            value: "fit",
            label: held === null ? `Fit the box: ${formatScale(scale)}` : "Fit the box",
            description: "Whatever scale the box you draw comes to",
          },
          ...ROUND_SCALES.map((value) => ({ value: String(value), label: formatScale(value), description: SCALE_USES[value] })),
        ]}
      />
    </div>
  );
}

function Buttons({ print }: { print: Print }) {
  return (
    <>
      <Button variant="primary" onClick={() => print.setStep("page")}>
        Preview the page
      </Button>
      <Button onClick={print.centreHere}>Centre the box here</Button>
    </>
  );
}

export default function PrintTool({
  engine,
  style,
  format,
  onClose,
  phone = false,
}: {
  engine: MapEngine;
  /** The style of the map on screen: what is installed and how the map is set. */
  style: Omit<StyleInput, "overlays">;
  format: ReadoutFormat;
  onClose: () => void;
  /** A task with a bar and a sheet of its own, rather than a card over the map. */
  phone?: boolean;
}) {
  // On a phone its Back entry is made where the task is taken up (map-tasks.tsx), before this lazy part has arrived.
  // On a wide screen the box is fitted clear of the card where the card lies over the foot of the map (the panel put
  // away). In the panel beside the map (maps-body.tsx, `cardInPanel`) nothing of it is over the map: its height there is
  // the panel's, and kept clear it left the box a few dozen pixels across at 1024 by 768 (outpost-tsev). On a phone the
  // map already keeps clear of the sheet.
  const card = useRef<HTMLDivElement>(null);
  // Read when the page is laid out: what the map shows then is what the overlays that copy it put on paper.
  const onScreen = useCallback((source: OverlaySource) => engine.overlayShown(source), [engine]);
  const overMap = () => !phone && card.current !== null && card.current.closest(".outpost-panel-card") === null;
  const print = usePrint({ engine, clearBottom: () => (overMap() ? (card.current?.offsetHeight ?? 0) : 0) + 20 });

  // The box it starts with was fitted to the whole map; once the card has its height (a frame on), make room for that too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the tool is taken up
  useEffect(() => {
    if (phone) return;
    const frame = requestAnimationFrame(() => print.fitBox());
    return () => cancelAnimationFrame(frame);
  }, [engine]);

  // On a phone, fitted again once the sheet has its height and the map has made room for it.
  const fitted = useRef(false);
  const settle = useRef(0);
  useEffect(() => () => window.clearTimeout(settle.current), []);
  const onSheetHeight = (height: number) => {
    if (fitted.current || height === 0) return;
    fitted.current = true;
    settle.current = window.setTimeout(() => print.fitBox(), 120);
  };

  return (
    <>
      {phone ? (
        <>
          <TaskBar
            title="Print"
            detail={`${paperName(print.prefs.paper, print.prefs.orientation)} · ${formatScale(print.scale)}`}
            closeLabel="Stop: put the page away"
            onClose={onClose}
          />
          <TaskSheet label="Print or save as PDF" low onHeight={onSheetHeight}>
            {/* What is chosen and pressed first, what explains it last: on a short phone the last is what scrolls. */}
            <div className={cn("scroll-quiet grid min-h-0 grid-cols-[minmax(0,1fr)] content-start gap-2.5 overflow-y-auto", sheetPad)}>
              <Settings print={print} />
              <div className="flex flex-wrap gap-2">
                <Buttons print={print} />
              </div>
              <p className="tabular text-small text-ink" aria-live="polite">
                {print.onThePage}
              </p>
              <p className="text-small text-ink-muted">{HOW}</p>
            </div>
          </TaskSheet>
        </>
      ) : (
        <div ref={card} className="pointer-events-none flex w-full justify-center">
          <MapCard title="Print or save as PDF" onClose={onClose} closeLabel="Stop: put the page away">
            <p className="mt-1 text-small text-ink-muted">{HOW}</p>
            <div className="mt-3">
              <Settings print={print} />
            </div>
            <div className={cn(mapCardFoot, "mt-2")}>
              <p className="tabular mb-1 basis-full text-small text-ink" aria-live="polite">
                {print.onThePage}
              </p>
              <Buttons print={print} />
            </div>
          </MapCard>
        </div>
      )}

      {print.step === "page" ? (
        <PrintDialog
          geometry={print.geometry}
          bbox={print.box}
          scale={print.scale}
          style={style}
          format={format}
          resolution={print.prefs.resolution}
          onResolutionChange={(resolution) => print.setPrefs({ ...print.prefs, resolution })}
          onBack={() => print.setStep("area")}
          onScreen={onScreen}
        />
      ) : null}
    </>
  );
}
