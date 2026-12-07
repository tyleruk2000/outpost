/**
 * A paper aid as it will print, filling the screen: the sheet on white paper, with
 * the ways to get it onto real paper above it.
 *
 * There are two ways, because no one of them works on every phone. "Print" asks the
 * browser, which prints the sheet and nothing round it (encryption.css). "Save as PDF"
 * makes the same sheet, laid out with the print kit (kit-aids.ts), as a file on this device, which any phone can open, share and
 * print; it is made here, in the page, and is never sent anywhere. Where the browser's
 * print cannot be counted on, the file is put first and the screen says why
 * (lib/printing.ts). The sheet being on the screen is itself a third way: the
 * browser's own Share menu prints it, and a screenshot keeps it.
 *
 * The view is a child of the page's body, which is what the print rules look for.
 *
 * "Add to library" is offered here as it is for every PDF Outpost makes
 * (features/library/made); the owner asked for it. A one-time pad is a secret meant to
 * exist on two sheets of paper and nowhere else, and the library is readable by everyone
 * who can reach Outpost and is in every backup, so for a pad the button asks first and
 * says exactly that. The cipher square is no secret and is added without a question.
 */
import { Download, LibraryBig, Printer, Share2, TriangleAlert, X } from "lucide-react";
import type { TDocumentDefinitions } from "pdfmake/interfaces";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Notice } from "@/components/page";
import { PrintNotice } from "@/components/print-notice";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, leaveToMessage } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/misc";
import { PdfStatus, useMadePdf } from "@/features/library/made/pdf-actions";
import { readStored, writeStored } from "@/features/maps/lib/view";
import { PAPERS } from "@/features/maps/print/paper";
import { kitPdfOf, useKitPdf } from "@/features/print-kit/use-kit-pdf";
import { usePrinting } from "@/lib/printing";
import { plural } from "@/lib/utils";
import { AID_PAPER_KEY, AID_PAPERS, type AidPaper, isAidPaper, likelyPaper } from "./paper-aids";
import "./encryption.css";
import { notify } from "@/lib/notify";

/** Which paper the PDF was last made for. The only thing this view remembers. */
const PAPER_KEY = AID_PAPER_KEY;

/** The paper on screen is as wide as A4, and drawn smaller where the screen is narrower than that. */
const PAPER_WIDTH_PX = (210 / 25.4) * 96;

export function PrintView({
  title,
  summary,
  secret,
  document: makeDocument,
  onClose,
  children,
}: {
  /** What the sheet is: the heading here, the title in the file and the file's name. */
  title: string;
  /** How much of it there is, in a line. */
  summary: string;
  /** The sheet is a secret (a one-time pad), so a saved file is a copy that has to be destroyed like the paper. */
  secret?: boolean;
  /** The sheet as a document for the print kit (kit-aids.ts). The file is made again whenever this function is a new one, so it has to keep its identity between renders. */
  document: (paper: AidPaper, made: Date) => TDocumentDefinitions;
  onClose: () => void;
  /** The sheet itself, as the browser prints it. */
  children: ReactNode;
}) {
  const printing = usePrinting();
  const [paper, setPaper] = useState<AidPaper>(() => readStored(PAPER_KEY, isAidPaper, likelyPaper(navigator.language)));
  const choosePaper = (next: AidPaper) => {
    setPaper(next);
    writeStored(PAPER_KEY, next);
  };

  // The file is made as the view opens, on this device, and again when the paper changes; "Save as PDF" is then a plain link to it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new moment for each new sheet
  const at = useMemo(() => new Date(), [makeDocument]);
  const make = useCallback(() => makeDocument(paper, at), [makeDocument, paper, at]);
  const kit = useKitPdf(make, {
    title,
    kind: secret ? "One-time pads" : "Cipher aid",
    from: { what: "the Encryption page", path: "/encryption" },
  });
  // The same file, as the library takes it: through the library's own upload, like every PDF Outpost makes.
  const forLibrary = kitPdfOf(kit);
  const file = forLibrary?.file ?? null;
  const library = useMadePdf(forLibrary);
  const [asking, setAsking] = useState(false);
  const adding = library.state.status === "adding";

  // The address is given back when the paper changes or the view closes; the browser then lets the bytes go.
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file) return;
    const address = URL.createObjectURL(file);
    setUrl(address);
    return () => {
      URL.revokeObjectURL(address);
      setUrl(undefined);
    };
  }, [file]);

  const canShare = file !== null && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  const share = async () => {
    if (!file) return;
    try {
      await navigator.share({ files: [file], title });
    } catch (error) {
      // Closing the share sheet without choosing is not a failure.
      if (!(error instanceof DOMException && error.name === "AbortError"))
        notify.error("This device would not share the file. Save it instead.");
    }
  };

  // The paper is fitted to the width of the screen, before it is first shown.
  const [room, setRoom] = useState<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    if (!room) return;
    const measure = () => {
      if (room.clientWidth > 0) setZoom(Math.min(1, room.clientWidth / PAPER_WIDTH_PX));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    return () => observer.disconnect();
  }, [room]);

  const leadWithFile = printing.lead === "other";
  const save =
    file && url ? (
      <Button asChild variant={leadWithFile ? "primary" : "secondary"}>
        <a href={url} download={file.name}>
          <Download /> Save as PDF
        </a>
      </Button>
    ) : null;
  const print = printing.canPrint ? (
    <Button variant={leadWithFile ? "secondary" : "primary"} onClick={printing.print}>
      <Printer /> Print
    </Button>
  ) : null;

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          onInteractOutside={leaveToMessage}
          className="print-sheet fixed inset-0 z-(--z-dialog) flex flex-col bg-surface-strong pt-[env(safe-area-inset-top)] focus:outline-none data-[state=open]:animate-fade"
          data-testid="print-view"
        >
          <header className="print-chrome shrink-0 border-b border-border bg-page">
            <div className="mx-auto flex max-w-[70rem] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="min-w-0 flex-1 basis-56">
                <DialogPrimitive.Title className="text-lead font-semibold text-ink">{title}</DialogPrimitive.Title>
                <DialogPrimitive.Description className="text-small text-ink-muted">{summary}</DialogPrimitive.Description>
              </div>
              <div className="flex flex-wrap items-center gap-2" data-testid="print-ways">
                {leadWithFile ? save : print}
                {leadWithFile ? print : save}
                <Button disabled={!forLibrary} loading={adding} onClick={() => (secret ? setAsking(true) : library.add())}>
                  {adding ? null : <LibraryBig aria-hidden />} Add to library
                </Button>
                {canShare ? (
                  <Button onClick={share}>
                    <Share2 /> Share the PDF
                  </Button>
                ) : null}
                <DialogPrimitive.Close asChild>
                  <Button variant="ghost">
                    <X /> Close
                  </Button>
                </DialogPrimitive.Close>
              </div>
            </div>
          </header>

          <div className="print-scroll scroll-quiet min-h-0 flex-1 overflow-auto overscroll-contain px-3 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:px-6 md:pt-5">
            <div className="print-chrome mx-auto mb-3 grid max-w-[210mm] gap-3">
              <PrintNotice
                printing={printing}
                instead="Save the PDF and print that. The browser’s own Share menu, then Print, prints this sheet too."
              />
              {kit.status === "failed" ? (
                <Notice tone="danger" title="The PDF could not be made">
                  {kit.error}
                </Notice>
              ) : (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <Segmented<AidPaper>
                    label="Paper for the PDF"
                    value={paper}
                    onChange={choosePaper}
                    options={AID_PAPERS.map((id) => ({ value: id, label: PAPERS[id].label }))}
                  />
                  <p className="text-small text-ink-muted" data-testid="pdf-summary">
                    {kit.status === "made"
                      ? `The PDF is ${plural(kit.pages, "page")} of ${PAPERS[paper].label}${secret ? "." : ", made on this device and sent nowhere."}`
                      : `The PDF is being made on this device, on ${PAPERS[paper].label}.`}
                  </p>
                </div>
              )}
              {secret ? (
                <Notice tone="warning" icon={<TriangleAlert />} title="A saved PDF is another copy of the pads">
                  It is made on this device and sent nowhere, and Outpost keeps nothing once this screen is left. The file you save stays:
                  delete it when it is printed, here and anywhere it was shared or backed up, as you would burn the paper. The same goes for
                  “Add to library”: the library can be read by everyone on this network and is copied into every backup, so a pad kept there
                  is no longer known only to the two people holding the paper.
                </Notice>
              ) : null}
              <PdfStatus made={library} />
            </div>

            <div ref={setRoom} className="print-room mx-auto max-w-[210mm]">
              <div className="print-paper" style={{ "--sheet-zoom": zoom } as CSSProperties} data-testid="print-paper">
                {children}
              </div>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Add these pads to the library?"
        description="A one-time pad protects a message only while nobody else has a copy. In the library this PDF can be read and searched by everyone who can reach Outpost on this network, and it is copied into every backup. Add it only if that is what you want: pads for practice, say, or a copy you accept is no longer secret."
        confirmLabel="Add to library"
        onConfirm={() => {
          setAsking(false);
          library.add();
        }}
      />
    </DialogPrimitive.Root>
  );
}
