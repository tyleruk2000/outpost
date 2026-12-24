/**
 * The pieces the browsing sheets are made of: a sheet that rises from the foot of the screen as
 * a dialog (Layers, Tools), which on a wide screen is a popover from its named button over the
 * map with the same list in it; the "← Maps" head of a page in the sheet; and the 56 px named
 * row those lists are made of.
 */
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Dialog as DialogPrimitive, Popover as PopoverPrimitive } from "radix-ui";
import {
  type ComponentProps,
  type PointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { leaveToMessage, useFocusReturn } from "@/components/ui/dialog";
import { floating } from "@/components/ui/menu";
import { markSettled } from "@/lib/settled-mark";
import { cn } from "@/lib/utils";

/** How far the handle is dragged down before letting go closes the sheet. */
const CLOSE_DRAG = 72;

interface MapSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Its name: the dialog's accessible name, written at its head. */
  title: string;
  /** A page inside the sheet: the way back to its first page, at the leading edge of the head ("← Layers"). */
  back?: { label: string; onBack: () => void; ref?: Ref<HTMLButtonElement> };
  onCloseAutoFocus?: (event: Event) => void;
  /** On a wide screen, the named button over the map it opens from: the list is a popover beside it, not a sheet. */
  trigger?: ReactNode;
  children: ReactNode;
}

/**
 * A sheet over the map from the foot of the screen, edge to edge, with all the height there is
 * when its list needs it (DESIGN.md: on a phone a dialog is a sheet from the foot). It closes
 * with Done, with Escape, or by dragging its handle down. With a `trigger` (a wide screen) the
 * same head and list are a popover from that button.
 */
export function MapSheet(props: MapSheetProps) {
  return props.trigger ? <MapPopover {...props} /> : <FootSheet {...props} />;
}

/** The head of the sheet or popover: the way back to its first page, its name, and Done. */
function SheetHead({ back, title, close }: { back: MapSheetProps["back"]; title: ReactNode; close: ReactNode }) {
  return (
    <header className="flex min-h-[48px] shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border pr-2 pb-1 pl-4">
      {back ? (
        <Button ref={back.ref} variant="ghost" size="sm" onClick={back.onBack} className="-ml-2 min-h-[44px]">
          <ArrowLeft aria-hidden /> {back.label}
        </Button>
      ) : null}
      {title}
      {close}
    </header>
  );
}

function MapPopover({ open, onOpenChange, title, back, trigger, children }: MapSheetProps) {
  const heading = useId();
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side="left"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          aria-labelledby={heading}
          className={cn(
            floating,
            "outpost-touch flex max-h-(--radix-popover-content-available-height) w-[22rem] max-w-[calc(100vw-1.5rem)] flex-col p-0 focus:outline-none",
          )}
        >
          <SheetHead
            back={back}
            title={
              <h2 id={heading} className={cn("min-w-0 flex-1 font-semibold text-ink", back ? "text-body" : "text-lead")}>
                {title}
              </h2>
            }
            close={
              <PopoverPrimitive.Close asChild>
                <Button variant="ghost" size="sm" className="ml-auto min-h-[44px] font-semibold text-primary">
                  Done
                </Button>
              </PopoverPrimitive.Close>
            }
          />
          <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

function FootSheet({ open, onOpenChange, title, back, onCloseAutoFocus, children }: MapSheetProps) {
  const focusReturn = useFocusReturn(onCloseAutoFocus);
  const [drag, setDrag] = useState(0);
  // `data-settled` once the sheet has risen into place (lib/settled-mark.ts); never while its handle is dragged.
  const content = useRef<HTMLElement | null>(null);
  const stopMarking = useRef<(() => void) | null>(null);
  const noteFocus = focusReturn.ref;
  const contentRef = useCallback(
    (node: HTMLElement | null) => {
      noteFocus(node);
      stopMarking.current?.();
      stopMarking.current = node ? markSettled(node) : null;
      content.current = node;
    },
    [noteFocus],
  );
  useLayoutEffect(() => {
    const node = content.current;
    if (!node) return;
    stopMarking.current?.();
    stopMarking.current = null;
    if (drag > 0) node.dataset.settled = "false";
    else stopMarking.current = markSettled(node);
  }, [drag]);
  const start = useRef<number | null>(null);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    start.current = event.clientY;
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (start.current !== null) setDrag(Math.max(0, event.clientY - start.current));
  };
  const onPointerUp = () => {
    const pulled = drag;
    start.current = null;
    setDrag(0);
    if (pulled >= CLOSE_DRAG) onOpenChange(false);
  };
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-(--z-overlay) bg-overlay data-[state=open]:animate-fade" />
        <DialogPrimitive.Content
          ref={contentRef}
          aria-describedby={undefined}
          onCloseAutoFocus={focusReturn.onCloseAutoFocus}
          // A message over the sheet (location needs HTTPS, nothing downloaded yet) is hidden by its own close button, sheet open.
          onInteractOutside={leaveToMessage}
          className={cn(
            "outpost-touch outpost-map-sheet fixed inset-x-0 bottom-0 z-(--z-dialog) flex max-h-[calc(100dvh-env(safe-area-inset-top)-0.75rem)] flex-col",
            "rounded-t-[14px] border-t border-border bg-raised pb-[env(safe-area-inset-bottom)] shadow-dialog focus:outline-none data-[state=open]:animate-sheet",
          )}
          style={drag > 0 ? { transform: `translateY(${drag}px)` } : undefined}
        >
          {/* The handle: dragged down, the sheet goes. Done and Escape do the same for those who cannot drag. */}
          <div
            aria-hidden
            data-sheet-handle
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              start.current = null;
              setDrag(0);
            }}
            className="grid h-[24px] shrink-0 touch-none place-content-center"
          >
            <span className="h-1 w-10 rounded-full bg-border-strong" />
          </div>
          <SheetHead
            back={back}
            title={
              <DialogPrimitive.Title className={cn("min-w-0 flex-1 font-semibold text-ink", back ? "text-body" : "text-lead")}>
                {title}
              </DialogPrimitive.Title>
            }
            close={
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" size="sm" className="ml-auto min-h-[44px] font-semibold text-primary">
                  Done
                </Button>
              </DialogPrimitive.Close>
            }
          />
          <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** A heading over a group of rows in a sheet. */
export function SheetGroupHeading({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h3 id={id} className="px-4 pt-4 pb-1 text-small font-semibold text-ink-muted">
      {children}
    </h3>
  );
}

/**
 * One row of a sheet's list: an icon, a name and a line saying what it is or does, at least 56 px tall, the whole
 * row one press. `more` draws the chevron of a row that leads to a page.
 */
export function SheetRow({
  icon,
  name,
  line,
  trailing,
  more,
  className,
  ...props
}: Omit<ComponentProps<"button">, "children" | "name"> & {
  icon?: ReactNode;
  name: ReactNode;
  line?: ReactNode;
  /** A figure or a word at the trailing edge, before the chevron: a count, a distance, "In use". */
  trailing?: ReactNode;
  more?: boolean;
}) {
  return (
    <button
      type="button"
      className={cn(
        "flex min-h-[56px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface focus-visible:-outline-offset-2 aria-pressed:bg-primary-soft",
        className,
      )}
      {...props}
    >
      {icon ? <span className="grid size-6 shrink-0 place-content-center text-ink [&_svg]:size-5">{icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium text-ink [overflow-wrap:anywhere]">{name}</span>
        {line ? <span className="block text-small text-ink-muted">{line}</span> : null}
      </span>
      {trailing !== undefined && trailing !== null && trailing !== false ? (
        <span className="tabular shrink-0 text-small text-ink-muted">{trailing}</span>
      ) : null}
      {more ? <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-muted" /> : null}
    </button>
  );
}

/**
 * The first line of a page in the phone's sheet: the way back to the Maps list ("← Maps"), as the place form's
 * "← Places" leads back to its list. The page's name is its heading, for a screen reader.
 */
export function SheetPageHead({
  back,
  title,
  onBack,
  focusOnOpen,
}: {
  back: string;
  title: string;
  onBack: () => void;
  /** Opened from a row of the list, which has gone: the way back takes the keyboard (WCAG 2.4.3). */
  focusOnOpen?: boolean;
}) {
  const button = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the page opens
  useEffect(() => {
    if (focusOnOpen) button.current?.focus();
  }, []);
  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
      <Button ref={button} variant="ghost" size="sm" onClick={onBack} className="min-h-11">
        <ArrowLeft aria-hidden /> {back}
      </Button>
      <h2 className="sr-only">{title}</h2>
    </div>
  );
}
