/**
 * The catch log: every kind of fish in the data, caught or not yet, by group, region and water,
 * with how far through it you are ("37 of 412"). Each kind opens its page of the field guide.
 * Reset… offers to clear it, and the past visits, after asking (visits.tsx).
 */
import { memo, useMemo, useState } from "react";
import { Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent } from "@/components/ui/dialog";
import { Segmented, Select } from "@/components/ui/misc";
import { formatNumber, plural } from "@/lib/utils";
import {
  type FishData,
  type FoodNote,
  HABITAT_NAMES,
  isThreatened,
  listWords,
  type Range,
  REGION_NAMES,
  REGIONS,
  type Region,
  type Species,
  STATUS_NAMES,
  sourcesOf,
  WATER_NAMES,
} from "./data";
import { metricWords, weightWords } from "./engine";
import { whenWords } from "./learn";
import { LibraryLinks } from "./library-links";
import type { Log, LogEntry } from "./log";
import { KIND_NAMES } from "./place";
import { FishMark } from "./scene";
import { hintWords, methodName } from "./words";

type WaterFilter = "all" | "fresh" | "sea";
type Show = "all" | "caught" | "not";
const PAGE = 60;

const inWater = (species: Species, water: WaterFilter) =>
  water === "all" ||
  (water === "fresh" ? species.water.includes("fresh") : species.water.includes("salt") || species.water.includes("brackish"));

/** The best of a kind, in words: "longest 41 cm · heaviest 2 lb 6 oz". */
export function bestWords(entry: LogEntry): string {
  const parts: string[] = [];
  if (entry.longestCm !== null) parts.push(`longest ${entry.longestCm} cm`);
  if (entry.heaviestG !== null) parts.push(`heaviest ${weightWords(entry.heaviestG)}`);
  return parts.join(" · ");
}

/** Drawn again only when the log or the data changes, not at every moment of a fight. */
export const CatchLog = memo(function CatchLog({ data, log, onAskReset }: { data: FishData; log: Log; onAskReset: () => void }) {
  const [water, setWater] = useState<WaterFilter>("all");
  const [group, setGroup] = useState("all");
  const [region, setRegion] = useState<"all" | Region>("all");
  const [show, setShow] = useState<Show>("all");
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);

  const caught = (species: Species) => !!log.entries[species.id];
  const total = data.species.length;
  const caughtCount = data.species.filter(caught).length;
  const fish = Object.values(log.entries).reduce((sum, entry) => sum + entry.caught, 0);
  const orphans = Object.keys(log.entries).filter((id) => !data.byId.has(id)).length;

  const groups = useMemo(() => {
    const counts = new Map<string, { total: number; caught: number }>();
    for (const species of data.species) {
      const count = counts.get(species.group) ?? { total: 0, caught: 0 };
      count.total += 1;
      if (log.entries[species.id]) count.caught += 1;
      counts.set(species.group, count);
    }
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b, "en-GB"));
  }, [data, log]);

  const regionCounts = useMemo(
    () =>
      REGIONS.map((each) => {
        const here = data.species.filter((species) => species.regions.includes(each));
        return { region: each, total: here.length, caught: here.filter((species) => log.entries[species.id]).length };
      }).filter((each) => each.total > 0),
    [data, log],
  );

  const shown = data.species.filter(
    (species) =>
      inWater(species, water) &&
      (group === "all" || species.group === group) &&
      (region === "all" || species.regions.includes(region)) &&
      (show === "all" || (show === "caught") === caught(species)),
  );
  const shownCaught = shown.filter(caught).length;
  const opened = open ? data.byId.get(open) : undefined;
  const reset = (next: () => void) => {
    next();
    setLimit(PAGE);
  };

  return (
    <Section
      className="mt-8"
      title="Catch log"
      description={`${formatNumber(caughtCount)} of ${formatNumber(total)} kinds caught${fish > 0 ? `, ${plural(fish, "fish", "fish")} in all` : ""}.`}
      actions={
        fish > 0 || orphans > 0 ? (
          <Button variant="secondary" size="sm" onClick={onAskReset}>
            Reset…
          </Button>
        ) : null
      }
    >
      <div className="mb-3 flex flex-wrap items-end gap-x-4 gap-y-3">
        <Segmented
          label="Water"
          value={water}
          onChange={(next) => reset(() => setWater(next))}
          options={[
            { value: "all", label: "All" },
            { value: "fresh", label: "Fresh water" },
            { value: "sea", label: "The sea" },
          ]}
        />
        <div className="grid min-w-[12rem] flex-1 gap-1 sm:max-w-[16rem]">
          <span className="text-small text-ink-muted">Group</span>
          <Select
            aria-label="Group"
            value={group}
            onChange={(next) => reset(() => setGroup(next))}
            options={[
              { value: "all", label: `All groups (${caughtCount} of ${total})` },
              ...groups.map(([name, count]) => ({
                value: name,
                label: `${name.charAt(0).toUpperCase()}${name.slice(1)} (${count.caught} of ${count.total})`,
              })),
            ]}
          />
        </div>
        <div className="grid min-w-[12rem] flex-1 gap-1 sm:max-w-[16rem]">
          <span className="text-small text-ink-muted">Region</span>
          <Select
            aria-label="Region"
            value={region}
            onChange={(next) => reset(() => setRegion(next))}
            options={[
              { value: "all", label: "Everywhere" },
              ...regionCounts.map((each) => ({
                value: each.region,
                label: `${capital(REGION_NAMES[each.region])} (${each.caught} of ${each.total})`,
              })),
            ]}
          />
        </div>
        <div className="grid min-w-[10rem] flex-1 gap-1 sm:max-w-[12rem]">
          <span className="text-small text-ink-muted">Show</span>
          <Select
            aria-label="Show"
            value={show}
            onChange={(next) => reset(() => setShow(next))}
            options={[
              { value: "all", label: "Every kind" },
              { value: "caught", label: "Caught" },
              { value: "not", label: "Not yet caught" },
            ]}
          />
        </div>
      </div>
      <p className="mb-2 text-small text-ink-muted">
        {shown.length === total ? "" : `In this view, ${shownCaught} of ${shown.length} caught. `}
        Choose a fish to read about it.
      </p>
      {shown.length === 0 ? (
        <p className="border-y border-border py-4 text-ink-muted">No fish in the list match these choices.</p>
      ) : (
        <ul aria-label="Catch log" className="divide-y divide-border border-y border-border">
          {shown.slice(0, limit).map((species) => {
            const entry = log.entries[species.id];
            return (
              <li key={species.id}>
                <button
                  type="button"
                  onClick={() => setOpen(species.id)}
                  className="flex min-h-11 w-full items-start gap-3 py-2.5 text-left hover:bg-surface focus-visible:bg-surface"
                >
                  <span className="pt-1">
                    <FishMark caught={!!entry} />
                  </span>
                  <span className="grid min-w-0 gap-0.5">
                    <span className={entry ? "font-medium text-ink" : "font-medium text-ink-muted"}>{species.name}</span>
                    {species.alsoCalled.length > 0 ? (
                      <span className="text-small text-ink-muted">Also called {species.alsoCalled.join(" or ")}</span>
                    ) : null}
                    <span className="tabular text-small text-ink">
                      {entry ? `Caught ${formatNumber(entry.caught)}${bestWords(entry) ? ` · ${bestWords(entry)}` : ""}` : "Not yet caught"}
                    </span>
                    {entry ? null : <span className="text-small text-ink-muted">{hintWords(species)}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {shown.length > limit ? (
        <Button variant="secondary" className="mt-3" onClick={() => setLimit((current) => current + PAGE)}>
          Show {Math.min(PAGE, shown.length - limit)} more of {shown.length - limit}
        </Button>
      ) : null}
      {orphans > 0 ? (
        <p className="mt-3 text-small text-ink-muted">
          {plural(orphans, "kind")} in your log {orphans === 1 ? "is" : "are"} not in this list of fish.{" "}
          {orphans === 1 ? "It is" : "They are"} kept, in case {orphans === 1 ? "it comes" : "they come"} back.
        </p>
      ) : null}

      <Dialog open={!!opened} onOpenChange={(next) => !next && setOpen(null)}>
        {opened ? <SpeciesPage data={data} species={opened} entry={log.entries[opened.id]} /> : null}
      </Dialog>
    </Section>
  );
});

const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const EAT_WORDS: Record<"yes" | "seldom", string> = { yes: "Eaten.", seldom: "Not usually eaten." };
/** Each safety note says what the caution is, and defers to local health advice; only the roe note says not to eat. */
export const FOOD_NOTE_WORDS: Record<FoodNote, string> = {
  ciguatera:
    "Some reef and coastal predators can carry ciguatera, a toxin from tiny reef algae that cooking does not destroy; where it occurs, local health advice says which fish, places and sizes to avoid.",
  "ciguatera-related":
    "Fish closely related to this one are known to carry ciguatera, a toxin from tiny reef algae that cooking does not destroy. None of the health authorities read for this game names this fish itself, so this caution is the game's own judgement; where ciguatera occurs, local health advice says which fish, places and sizes to avoid.",
  mercury:
    "A big, long-lived predator holds more mercury: health advice in many countries limits how often to eat it, especially for children and in pregnancy.",
  roe: "Its roe (eggs) is poisonous, cooked or not, and is not eaten.",
  parasites: "Eaten raw or undercooked it can pass on parasites: it is cooked through, or frozen first as local health advice says.",
};

/**
 * A fish as food: whether it is commonly eaten (nothing where that is not sure), its safety notes, and kcal per
 * 100 g of raw flesh from USDA FoodData Central where it lists the species (with the entry and how it was
 * matched), whatever its conservation status. None estimated, and never a total for a catch.
 */
function AsFood({ data, species, online }: { data: FishData; species: Species; online: boolean }) {
  const facts = data.food.get(species.id);
  if (!facts || (facts.eat === null && facts.notes.length === 0 && !facts.food)) return null;
  const figure = facts.food;
  const source = data.foodSource;
  return (
    <div className="border-t border-border pt-3 text-small" data-testid="fishing-food">
      <h3 className="mb-1 font-medium text-ink">As food</h3>
      {facts.eat ? <p className="font-medium text-ink">{EAT_WORDS[facts.eat]}</p> : null}
      {facts.notes.length > 0 ? (
        <ul className="mt-1 grid list-disc gap-1 pl-5 text-ink">
          {facts.notes.map((note) => (
            <li key={note}>{FOOD_NOTE_WORDS[note]}</li>
          ))}
        </ul>
      ) : null}
      {/* Always said, so that a fish with no note never reads as one with no known hazard. */}
      <p className="mt-1 text-ink">
        {facts.notes.length > 0
          ? "These safety notes are not a complete list, so check local advice before eating a fish you have caught."
          : "No note here does not mean a fish is safe to eat, so check local advice before eating a fish you have caught."}
      </p>
      {figure && source ? (
        <p className="mt-1 text-ink">
          About {figure.kcal} kcal per 100 g of raw flesh ({source.name}: &ldquo;{figure.description}&rdquo;,{" "}
          {online ? (
            <a
              href={`https://fdc.nal.usda.gov/food-details/${figure.fdcId}/nutrients`}
              target="_blank"
              rel="noreferrer"
              className="text-primary underline underline-offset-2"
            >
              FDC {figure.fdcId}
            </a>
          ) : (
            `FDC ${figure.fdcId}`
          )}
          {figure.match === "synonym"
            ? figure.synonym === "misspelling"
              ? `, listed under a misspelling of its name, ${figure.listedAs}`
              : `, listed under the older name ${figure.listedAs}`
            : figure.match === "shared"
              ? `, an entry shared with other fish: ${figure.listedAs}`
              : ""}
          ).
        </p>
      ) : null}
      <p className="mt-1 text-ink-muted">
        Whether a fish is eaten, and these notes, are a judgement for this game, not advice: local rules and health advice come first.
      </p>
    </div>
  );
}

/** One page of the field guide: what the data says of a kind, and your catches of it. */
function SpeciesPage({ data, species, entry }: { data: FishData; species: Species; entry: LogEntry | undefined }) {
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  const introduced = species.regions.filter((region) => !species.native.includes(region));
  // Each figure with where it is from. Sources differ (standard or total length, a record or a usual fish), so
  // a figure is "about", never exact.
  const from = (field: string) => {
    const names = sourcesOf(species, field);
    return names.length > 0 ? ` (${names.join(", ")})` : "";
  };
  const facts: Array<[string, string]> = [];
  const sized = (label: string, range: Range | null, field: string, words: (value: number) => string) => {
    if (range?.common != null) facts.push([`Usual ${label}`, `About ${words(range.common)}${from(`${field}.common`)}`]);
    if (range?.max != null) facts.push([`Biggest known ${label}`, `Up to about ${words(range.max)}${from(`${field}.max`)}`]);
  };
  sized("length", species.lengthCm, "lengthCm", (cm) => `${cm} cm`);
  sized("weight", species.weightKg, "weightKg", (kg) => metricWords(Math.round(kg * 1000)));
  facts.push(["Water", capital(listWords(species.water.map((each) => WATER_NAMES[each])))]);
  facts.push(["Lives in", capital(listWords(species.habitats.map((each) => HABITAT_NAMES[each])))]);
  facts.push([
    "Found in",
    `${capital(listWords(species.native.map((each) => REGION_NAMES[each])))}${introduced.length > 0 ? `; brought to ${listWords(introduced.map((each) => REGION_NAMES[each]))}` : ""}`,
  ]);
  if (species.depthM)
    facts.push([
      "Depth",
      `${species.depthM.min !== null ? `About ${species.depthM.min} to ${species.depthM.max} m` : `Down to about ${species.depthM.max} m`}${from("depthM")}`,
    ]);
  if (species.diet) facts.push(["Eats", capital(species.diet)]);
  if (species.methods.length > 0)
    facts.push(["Caught by", capital(listWords(species.methods.map((each) => methodName(data, each).toLowerCase())))]);
  if (species.baits.length > 0) facts.push(["Takes", capital(listWords(species.baits))]);
  facts.push(["Family", species.family]);
  return (
    <DialogContent
      title={species.name}
      description={
        <>
          {species.alsoCalled.length > 0 ? `Also called ${species.alsoCalled.join(" or ")}. ` : null}
          <i>{species.scientific}</i>
        </>
      }
      size="lg"
    >
      <DialogBody className="grid gap-4">
        <p className="font-title text-[1.0625rem] leading-[1.72] text-ink">{species.about}</p>
        {species.status ? (
          <p className="text-small text-ink">
            <span className="font-medium">Conservation: </span>
            {STATUS_NAMES[species.status]}, on the IUCN Red List.
            {isThreatened(species.status)
              ? " It is threatened: many places limit or ban taking it, so check the local rules. In this game it goes straight back."
              : ""}
          </p>
        ) : null}
        <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-1.5 text-small">
          {facts.map(([term, value]) => (
            <div key={term} className="contents">
              <dt className="text-ink-muted">{term}</dt>
              <dd className="text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <AsFood data={data} species={species} online={online} />
        <LibraryLinks species={species} />
        <div className="border-t border-border pt-3 text-small">
          <h3 className="mb-1 font-medium text-ink">When it bites, in this game</h3>
          <ul className="grid list-disc gap-1 pl-5 text-ink">
            {whenWords(species).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <div className="border-t border-border pt-3 text-small">
          <h3 className="mb-1 font-medium text-ink">Your catches</h3>
          {entry ? (
            <p className="text-ink">
              Caught {plural(entry.caught, "time")}
              {bestWords(entry) ? `; ${bestWords(entry)}` : ""}. The first on {entry.first.on}, at {entry.first.place} (
              {KIND_NAMES[entry.first.kind as keyof typeof KIND_NAMES] ?? entry.first.kind}, place {entry.first.seed}), by{" "}
              {methodName(data, entry.first.method).toLowerCase()}
              {entry.first.bait ? ` with ${entry.first.bait}` : ""}.
            </p>
          ) : (
            <p className="text-ink-muted">Not yet caught. {hintWords(species)}</p>
          )}
        </div>
        <div className="grid gap-1 text-micro text-ink-muted">
          <h3 className="font-medium text-ink">Sources</h3>
          <ul className="grid gap-1">
            {species.sources.map((source, index) => {
              const name = `${source.name}${source.id ? ` ${source.id}` : ""}`;
              return (
                <li key={`${source.name}${source.id ?? index}`}>
                  {/* A link is followed only when pressed; with no connection it is plain words. */}
                  {source.url && online ? (
                    <a href={source.url} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
                      {name}
                    </a>
                  ) : (
                    name
                  )}
                  {source.credit ? <span>. {source.credit}</span> : null}
                </li>
              );
            })}
            {data.food.get(species.id)?.food && data.foodSource ? (
              <li>
                {data.foodSource.name} ({data.foodSource.dataset}). {data.foodSource.licence}
              </li>
            ) : null}
          </ul>
        </div>
      </DialogBody>
    </DialogContent>
  );
}
