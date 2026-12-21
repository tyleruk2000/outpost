/** The coverage maps kept under a name: the list of them, and the dialog that saves the one on screen. */
import { type CoverageResult, modeById } from "@outpost/shared";
import { Notice, Rows, Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/utils";
import { fetchCoverage, type useCoverageOverview, type useSaveCoverage } from "./data";

export function SavedCoverage({
  overview,
  opening,
  setOpening,
  show,
  setFailure,
  setRemoving,
}: {
  overview: ReturnType<typeof useCoverageOverview>;
  /** The saved map being fetched, by its id. */
  opening: string | null;
  setOpening: (id: string | null) => void;
  show: (coverage: CoverageResult) => void;
  setFailure: (failure: string | null) => void;
  setRemoving: (saved: { id: string; name: string }) => void;
}) {
  return overview.isError ? (
    <Notice tone="danger" title="The saved coverage maps could not be listed" className="mt-10">
      {errorMessage(overview.error)}
    </Notice>
  ) : overview.data && overview.data.saved.length > 0 ? (
    <Section
      title="Saved coverage maps"
      description="Each is shown with the figures it was saved with. They are not worked out again when opened."
    >
      <Rows className="border-y border-border">
        {overview.data.saved.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block truncate text-ink">{item.name}</span>
              <span className="tabular block text-small text-ink-muted">
                {item.request.frequencyMhz} MHz, {modeById(item.request.mode).label}, {item.request.powerWatts} W, for {item.request.date}{" "}
                at sunspot number {item.ssn}. {formatNumber(item.cells)} cells, worked out {formatDateTime(item.computedAt)}.
              </span>
            </span>
            <span className="flex gap-2">
              <Button
                size="sm"
                loading={opening === item.id}
                onClick={() => {
                  setOpening(item.id);
                  fetchCoverage(item.key)
                    .then((coverage) => {
                      show(coverage);
                      window.scrollTo({ top: 0 });
                    })
                    .catch((error) => setFailure(errorMessage(error)))
                    .finally(() => setOpening(null));
                }}
              >
                Open
              </Button>
              <Button size="sm" variant="danger-ghost" onClick={() => setRemoving({ id: item.id, name: item.name })}>
                Delete
              </Button>
            </span>
          </li>
        ))}
      </Rows>
    </Section>
  ) : null;
}

export function SaveCoverageDialog({
  saveName,
  setSaveName,
  result,
  save,
}: {
  /** The name typed so far; null when the dialog is closed. */
  saveName: string | null;
  setSaveName: (name: string | null) => void;
  result: CoverageResult | null;
  save: ReturnType<typeof useSaveCoverage>;
}) {
  return saveName !== null && result ? (
    <Dialog open onOpenChange={(open) => !open && setSaveName(null)}>
      <DialogContent
        title="Save this map"
        description="The map is kept under this name with the figures it has now. It is not worked out again when you open it."
      >
        <DialogBody>
          <Field label="Name">
            {(ids) => <Input {...ids} value={saveName} onChange={(event) => setSaveName(event.target.value)} maxLength={120} />}
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => setSaveName(null)}>Cancel</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() =>
              save.mutate({ name: saveName.trim() || "Coverage map", key: result.key }, { onSuccess: () => setSaveName(null) })
            }
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ) : null;
}
