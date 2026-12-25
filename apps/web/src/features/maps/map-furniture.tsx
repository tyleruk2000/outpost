/**
 * Where things sit over the map: the one place that decides it, for every tool.
 *
 * On a wide screen little lies over the map and nothing over its middle: search at the
 * top left, the column of controls at the top right, and at the foot the card of the
 * tool in hand with the readout, the scale and the credits under it.
 *
 * On a phone the same things share a much smaller map with the sheet, so each kind of
 * thing owns one place and gives way in a set order. They are laid out as one column
 * from the top of the map to the top of the sheet, so nothing can lie over anything else:
 *
 *   search, and Layers at its end           the top edge, always
 *   Where I am, North up, Tools             under the end of the search box (browse/map-buttons.tsx);
 *                                           a compact wide screen has its icons and More here instead
 *   (the clear map)                         the centre of the map is two fifths of the way down it
 *   the cards                               the lower three fifths of the clear map, at most
 *   the readout, the scale, the credits     just above the sheet
 *
 * - A card may take the lower three fifths of the clear map, less a margin. The camera
 *   keeps the centre of the map two fifths of the way down, so the centre and the cross
 *   that marks it are never under a card, and the map does not move when one comes up.
 *   With more to say than that, a card scrolls inside itself; its title and its close
 *   button stay put.
 * - On a compact wide screen the column of icons shows what fits above the cards and stops
 *   there, with every tool by name in More under it. On a phone every tool is named in the
 *   Tools sheet and every layer in the Layers sheet.
 * - As the room gets shorter (larger text, a small phone, the sheet raised), things step
 *   aside in this order: the icons, which show only what fits; then the coordinates of
 *   the centre, with the scale bar; then the line of sun times that is under them while
 *   the sheet is lowered. The credits and the search box never do. What fits is worked
 *   out here from what each of them measures, so it holds for any size of text and any
 *   length of credits: `data-room` on the column says which, and maps.css does the rest.
 * - With the sheet at its full height only the search box is left, as the way back.
 *
 * The space the top and the foot take is measured and handed to `onClear`, so the camera
 * can keep the centre of the map in the part that is left.
 */
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useMoreBelow } from "./use-more-below";

/**
 * How much of the readout there is room for: all of it; the line of sun times without the coordinates
 * and the scale; or none of it, where there would be no clear map left with a cross on it.
 */
type Room = "all" | "sun" | "none";

/**
 * The least height of clear map kept before anything of the readout is shown: room for the cross and a little round it.
 * Where the map is that short the camera keeps the centre 48 px under the top of what is clear (use-map-padding.ts), and
 * the cross is 1.25rem across (centre-mark.tsx): 56 px holds it up to the app's largest text, with the 8 px between the
 * clear map and the readout; at 200% text the cross is 40 px and its foot lay 4 px over the readout (outpost-yhga).
 */
/**
 * Where a message's left-hand side is on a wide map, in px from the left of the window: messages are sonner's 356 px
 * wide (`--width`), 24 px and 5.5rem in from the right, left of the column of buttons (maps.css).
 */
export function messagesLeft(): number {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return window.innerWidth - 24 - 5.5 * rem - 356;
}

export const clearMin = (rem: number) => Math.max(56, 42 + 0.625 * rem);

/**
 * The clear map kept before the magnetic line is given a line of its own under the sun's times, in rem: the height of
 * Tools with its name under its icon (browse/map-buttons.tsx), so that the line never costs the button its name.
 */
const CLEAR_FOR_A_LINE_REM = 3.5;

/**
 * What of the readout shows in `free` px (what is left of the column once the search box, the credits and the least of
 * clear map are taken out), given the heights of the coordinates, of the line of sun times, and of what the magnetic
 * line adds where it has gone under the times (`extra`; nothing where it is beside them).
 *
 * That line of its own is the first thing to step aside, before the coordinates: it shows where there is room for it
 * with the buttons' names still in theirs. Then the coordinates with the scale, then the sun's times.
 */
export function readoutRoom(sizes: { free: number; coordinates: number; sun: number; extra: number; rem: number }): {
  room: Room;
  magnetic: boolean;
} {
  const { free, coordinates, sun, extra, rem } = sizes;
  const room: Room = free >= coordinates + sun ? "all" : sun > 0 && free >= sun ? "sun" : "none";
  const shown = room === "all" ? coordinates + sun : sun;
  const spare = Math.max(0, CLEAR_FOR_A_LINE_REM * rem - clearMin(rem));
  return { room, magnetic: extra <= 0 || (room !== "none" && free >= shown + extra + spare) };
}

export interface ClearSpace {
  /** From the top of the map to the top of the clear part of it. */
  top: number;
  /** From the top of the sheet up to the foot of the clear part. */
  bottom: number;
}

export function MapFurniture({
  phone,
  covered,
  search,
  tools,
  notice,
  cards,
  footer,
  onClear,
  docked = false,
  dockRoom,
}: {
  phone: boolean;
  /** The sheet is at its full height: only the search box is left showing. */
  covered: boolean;
  /**
   * On a phone: something is in hand and its card has taken the sheet's place at the foot of the map. The
   * readout steps aside, and the card has the whole width and everything up to just below the centre.
   */
  docked?: boolean;
  /** How tall the card at the foot, with the credits over it, may be: from the foot of the map to just below the centre. */
  dockRoom?: number;
  search: ReactNode;
  /** The column of controls: beside the search box on a wide screen, under its end on a phone. */
  tools: ReactNode;
  /** Something gone wrong with the map itself, said under the search box. */
  notice?: ReactNode;
  /** The cards of what is in hand, in the order they stack. */
  cards: ReactNode;
  footer: ReactNode;
  /** On a phone: how much of the map the top and the foot take, whenever that changes. */
  onClear?: (space: ClearSpace) => void;
}) {
  const column = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const wideCards = useRef<HTMLDivElement>(null);
  const notices = useRef<HTMLDivElement>(null);
  /** Whether anything is said under the search box: its height is measured from when it is there. */
  const saying = Boolean(notice);
  /** The keys under the search box scroll inside their share of the map; their foot fades while there is more below. */
  const keysMore = useMoreBelow(notices, `${saying} ${phone} ${covered}`);
  const latest = useRef(onClear);
  latest.current = onClear;
  const [room, setRoom] = useState<Room>("all");
  /** The magnetic line has gone under the sun's times and there is no room for a line of its own: it steps aside. */
  const [magneticAside, setMagneticAside] = useState(false);
  /**
   * The heights of the coordinates and of the sun line as last seen, for when they are out of sight and cannot be
   * measured; `extra` is what the magnetic line added under the sun line, and `where` the width and readout that was seen in.
   */
  const natural = useRef({ coordinates: 0, sun: 0, extra: 0, where: "" });

  useLayoutEffect(() => {
    // With the sheet at its full height the map is out of sight; what was measured before still stands for when it comes back.
    // With a card at the foot the readout is out of sight, and the camera keeps the room it had before (maps-page.tsx).
    if (!phone || covered || docked || typeof ResizeObserver === "undefined") return;
    const report = () => {
      const top = head.current?.getBoundingClientRect().height ?? 0;
      const bottom = foot.current?.getBoundingClientRect().height ?? 0;
      // What the readout has room for. Worked out from the heights its parts have when they show, not from
      // whether they show now, so that hiding one does not change the answer and bring it back.
      const all = column.current;
      if (all) {
        const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
        const height = (selector: string) => all.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0;
        // The line under the coordinates: the sun's times, with the magnetic line beside them or, where its longest word
        // does not fit there, under them on a line of its own (compass/magnetic-glance.tsx).
        const lines = all.querySelector<HTMLElement>(".outpost-centre-lines, .outpost-sun-line");
        const sunLine = lines !== null;
        if (height(".outpost-readout-coords") > 0) natural.current.coordinates = height(".outpost-readout-coords");
        // What the magnetic line adds to the times' height, where it is in sight to be measured.
        let seen: number | null = null;
        if (lines && lines.offsetHeight > 0) {
          const times = all.querySelector<HTMLElement>(".outpost-sun-line");
          const magnetic = lines.querySelector<HTMLElement>("[data-magnetic-glance]");
          if (!magnetic) seen = 0;
          else if (magnetic.offsetHeight > 0) {
            const under = times !== null && magnetic.getBoundingClientRect().top >= times.getBoundingClientRect().bottom - 1;
            seen = under ? magnetic.offsetHeight : 0;
          }
          natural.current.sun = lines.offsetHeight - (seen ?? 0) + 1;
        }
        const coordinates = natural.current.coordinates || 3 * rem;
        const sun = sunLine ? natural.current.sun || 3 * rem : 0;
        // What is left once the search box, the credits (which have a line of their own on a phone) and the least
        // of clear map are taken out, with the gaps between them (8 px each side of the clear map; 0.375rem between the
        // readout and the credits, map-footer.tsx). None of these depends on the answer.
        const free = all.clientHeight - top - 16 - height(".outpost-credits") - 0.375 * (rem || 16) - clearMin(rem || 16);
        const sizes = { free, coordinates, sun, rem: rem || 16 };
        // What the magnetic line adds is remembered while it is aside, as the other heights are. It holds for the width
        // and the readout it was seen in: in another (the coordinates and the scale gone, the phone turned) it may fit
        // beside the times, so it is forgotten there, the line shown, and the answer worked out from what is seen.
        const where = `${all.clientWidth} ${readoutRoom({ ...sizes, extra: 0 }).room}`;
        if (seen !== null) natural.current.extra = seen;
        else if (where !== natural.current.where) natural.current.extra = 0;
        natural.current.where = where;
        const fits = readoutRoom({ ...sizes, extra: sunLine ? natural.current.extra : 0 });
        setRoom(fits.room);
        setMagneticAside(!fits.magnetic);
      }
      // The insets and gaps of the column: 12 px above the search box, 8 px between rows, 16 px above the sheet (the
      // sheet's handle reaches 8 px up, and the credits' "N more" reaches 8 px down to be 44 px to touch).
      latest.current?.({ top: 12 + top + 8, bottom: bottom > 0 ? 16 + bottom + 8 : 16 });
      // Messages (toasts) stand above the readout and the credits as well as the sheet (main.tsx), not over them.
      document.documentElement.style.setProperty("--map-foot-lift", `${bottom > 0 ? 16 + bottom : 0}px`);
    };
    report();
    const observer = new ResizeObserver(report);
    for (const part of [column.current, head.current, foot.current]) if (part) observer.observe(part);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--map-foot-lift");
    };
  }, [phone, covered, docked]);

  // On a compact wide map messages are no wider than the map leaves beside its column of buttons (maps.css), whatever is
  // at the foot.
  useLayoutEffect(() => {
    const all = column.current;
    if (!phone || !all || typeof ResizeObserver === "undefined") return;
    const report = () => document.documentElement.style.setProperty("--map-lane-width", `${all.clientWidth}px`);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(all);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--map-lane-width");
    };
  }, [phone]);

  // A card in the sheet's place lifts messages as the sheet does. The Maps list is out of sight then and lifts nothing
  // (side-panel.tsx), and the readout's lift above is let go, so a message stood on the bar of screens, over the card's
  // title and its close button (outpost-8q97). It stands on the whole block at the foot: the credits and the card.
  useLayoutEffect(() => {
    const block = dock.current;
    if (!phone || covered || !docked || !block || typeof ResizeObserver === "undefined") return;
    const report = () =>
      document.documentElement.style.setProperty("--map-foot-lift", `${Math.round(block.getBoundingClientRect().height)}px`);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(block);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--map-foot-lift");
    };
  }, [phone, covered, docked]);

  // On a wide screen messages stand above the readout and the credits too, not over them (outpost-22bx): maps.css
  // lifts them by the height of the foot under the two lanes. The search box at the top and that foot are handed to
  // `onClear` too, for a fit to stay clear of (use-map-padding.ts): the camera's centre does not move for them.
  //
  // A card at the foot of the left lane is centred in it: on a map under about 1,300 px wide its right-hand side reaches
  // under where messages come up, and the Night style's message lay over the card's Print button and its close button
  // for its six seconds (outpost-x0q9). While a card reaches there, messages stand above it as well.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when what is said under the search box comes or goes
  useLayoutEffect(() => {
    const box = lanes.current?.querySelector<HTMLElement>("[data-map-footer]");
    if (phone || !box || typeof ResizeObserver === "undefined") return;
    const report = () => {
      const foot = Math.round(box.getBoundingClientRect().height);
      // The cards' own right-hand side: the box round them is the lane's width, the cards centred in it.
      const held = wideCards.current;
      const reach = Math.max(0, ...[...(held?.children ?? [])].map((card) => card.getBoundingClientRect().right));
      const tall = held ? Math.round(held.getBoundingClientRect().height) : 0;
      const height = foot + (tall > 0 && reach > messagesLeft() ? tall + 8 : 0);
      document.documentElement.style.setProperty("--map-foot-lift", `${height}px`);
      // The lanes' insets (12 px at the top, 10 px at the foot), and 8 px more, as on a phone. At the top, what is said
      // under the search box too (the grey line's key, the ranges' key): a print box fitted under the box alone had its
      // corner and a handle under the grey line's key (outpost-tsev).
      const searched = head.current?.getBoundingClientRect().height ?? 0;
      const said = notices.current?.getBoundingClientRect().height ?? 0;
      latest.current?.({ top: 12 + searched + 8 + (said > 0 ? said + 8 : 0), bottom: 10 + foot + 8 });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(box);
    if (head.current) observer.observe(head.current);
    if (notices.current) observer.observe(notices.current);
    if (wideCards.current) observer.observe(wideCards.current);
    if (lanes.current) observer.observe(lanes.current);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--map-foot-lift");
    };
  }, [phone, saying]);

  if (!phone) {
    return (
      // Two lanes over the map and the foot under both. The column of buttons has the right-hand lane to itself, from
      // the top of the map to the foot; the search box, what is said under it (a notice, the grey line's key) and the
      // cards have the rest. Laid over the map each at a place of its own, a key or a card on a narrow map lay over the
      // buttons, and Layers could not be pressed to put it away (outpost-oqir).
      <div ref={lanes} className="pointer-events-none absolute inset-x-3 top-3 bottom-2.5 z-10 flex flex-col gap-2">
        <div className="flex min-h-0 flex-1 items-start gap-2">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 self-stretch">
            {/* Over what is under it, so that the search box's list of results is never under a key or a card. */}
            <div ref={head} className="relative z-[1] flex min-w-0 shrink-0">
              {search}
            </div>
            {notice ? (
              <div
                ref={notices}
                data-more-below={keysMore ? "" : undefined}
                className="outpost-more-below scroll-quiet flex max-h-[50%] min-h-0 flex-col items-start gap-2 overflow-y-auto"
              >
                {notice}
              </div>
            ) : null}
            {/* Two cards at once (a recording's and a tool's) share the height there is, and each scrolls inside itself. */}
            <div className="flex min-h-0 flex-1 flex-col items-center justify-end gap-2">
              <div ref={wideCards} className="flex min-h-0 w-full shrink flex-col items-center justify-end gap-2 empty:hidden">
                {cards}
              </div>
            </div>
          </div>
          {tools}
        </div>
        {footer}
      </div>
    );
  }

  return (
    // Insets and gaps in pixels, like the 44 px of what is pressed: they do not grow with the text.
    <div
      ref={column}
      data-room={room}
      data-magnetic={magneticAside ? "aside" : undefined}
      data-docked={docked && !covered ? "" : undefined}
      className={cn(
        "outpost-furniture pointer-events-none absolute inset-x-[12px] top-[12px] flex flex-col gap-[8px]",
        // With the sheet at its full height only the search box is left above it, and its list of results drops over
        // the sheet (z 20), not under it, where nothing in it could be seen or pressed.
        covered ? "z-[21]" : "z-10",
        docked && !covered ? "bottom-0" : "bottom-[calc(var(--sheet-height,0px)+16px)]",
      )}
    >
      {/* Above the rest of the column: the search box's list of results drops over the tools and the cards under it (a
          card's title row is z 1), and a finger on the end of a result pressed "Show where I am" or a card instead. */}
      <div ref={head} className="relative z-[2] grid shrink-0 grid-cols-[minmax(0,1fr)] gap-[8px]">
        {/* A veil from the top of the map to a little under the search box: a saved place's label drawn just under the
            box, its mark hidden behind it, read as part of the box, and a mark poked out above it (outpost-1f3k). The
            map's padding moves its camera, not where its labels are drawn, so it is covered here instead. */}
        {covered ? null : (
          <div
            aria-hidden="true"
            data-map-veil=""
            className="pointer-events-none absolute -inset-x-[12px] -top-[12px] -bottom-[28px] -z-[1] bg-linear-to-b from-surface/90 from-70% to-transparent"
          />
        )}
        {search}
        {covered || !notice ? null : (
          <div
            ref={notices}
            data-more-below={keysMore ? "" : undefined}
            className="outpost-furniture-notice outpost-more-below grid gap-[8px]"
          >
            {notice}
          </div>
        )}
      </div>
      {covered ? null : docked ? (
        <>
          <div className="flex min-h-[56px] flex-1 flex-col">{tools}</div>
          {/* The foot of the map, edge to edge: the credits, then the card in the sheet's place. Never above the
              centre: what does not fit scrolls inside the card, under its title and close button. */}
          <div ref={dock} className="-mx-[12px] flex min-h-0 shrink flex-col gap-[6px]" style={{ maxHeight: dockRoom }}>
            <div className="shrink-0 px-[12px]">{footer}</div>
            <div className="outpost-furniture-dock flex min-h-0 flex-col">{cards}</div>
          </div>
        </>
      ) : (
        <>
          <div className="outpost-furniture-clear flex min-h-0 flex-1 flex-col gap-[8px]">
            {tools}
            <div className="outpost-furniture-cards flex min-h-0 shrink flex-col items-center justify-end gap-[8px] empty:hidden">
              {cards}
            </div>
          </div>
          <div ref={foot} className="shrink-0">
            {footer}
          </div>
        </>
      )}
    </div>
  );
}
