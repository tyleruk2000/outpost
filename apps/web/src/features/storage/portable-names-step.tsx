/**
 * Place names in "Also get for this drive": a list of place names downloaded from its publisher straight onto the
 * drive and read into the drive's own database while it is written, so that the drive finds a town by its name with
 * no connection. The world's towns are one row; a country's list is found by typing its name. Sizes are asked with
 * the maps', on the one press of Check size (portable-map-step.tsx).
 */
import { formatBytes, type PortableFetchableNames, type PortableNamesChoice } from "@outpost/shared";
import { useState } from "react";
import { Field, Input } from "@/components/ui/input";
import { plural } from "@/lib/utils";
import { CheckRow } from "./parts";

/** One name for a list, for the lists ticked and for the sizes its publisher gave: as the drive's own list names it. */
export const namesChoiceKey = (choice: Pick<PortableNamesChoice, "dataset">) => `names:${choice.dataset}`;

/** The lists ticked that are not on the drive yet, and so are downloaded: each needs its size before the drive is planned. */
export function namesToGet(names: PortableNamesChoice[], onDrive: ReadonlySet<string>): PortableNamesChoice[] {
  return names.filter((choice) => !onDrive.has(namesChoiceKey(choice)));
}

/** How many matches are listed before the person is asked to type more of the name. */
const MOST_LISTED = 8;

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

/** The countries whose name, or a word of it, starts with what was typed: those whose name starts with it first. */
export function namesMatching(lists: PortableFetchableNames[], typed: string): PortableFetchableNames[] {
  const query = plain(typed);
  if (!query) return [];
  const starts: PortableFetchableNames[] = [];
  const within: PortableFetchableNames[] = [];
  for (const list of lists) {
    const name = plain(list.name);
    if (name.startsWith(query)) starts.push(list);
    else if (name.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(query))) within.push(list);
  }
  return [...starts, ...within];
}

export function NamesToGet({
  offered,
  onDrive,
  names,
  onChange,
  sizes,
}: {
  offered: PortableFetchableNames[];
  /** The lists an earlier write got for this drive (`namesChoiceKey`): listed with what the drive holds, not here. */
  onDrive: ReadonlySet<string>;
  names: PortableNamesChoice[];
  onChange: (names: PortableNamesChoice[]) => void;
  /** What each publisher said its list is, by `namesChoiceKey`. */
  sizes: Record<string, number>;
}) {
  const [typed, setTyped] = useState("");
  const lists = offered.filter((list) => !onDrive.has(namesChoiceKey(list)));
  const has = (dataset: string) => names.some((choice) => choice.dataset === dataset);
  const toggle = (dataset: string, on: boolean) =>
    onChange(
      on ? [...names.filter((choice) => choice.dataset !== dataset), { dataset }] : names.filter((choice) => choice.dataset !== dataset),
    );

  const world = lists.filter((list) => list.world);
  const countries = lists.filter((list) => !list.world);
  const ticked = countries.filter((list) => has(list.dataset));
  const found = namesMatching(countries, typed);
  const matches = found.filter((list) => !has(list.dataset));
  const listed = [...world, ...ticked, ...matches.slice(0, MOST_LISTED)];

  if (lists.length === 0) return null;
  return (
    <div className="mt-4" data-testid="fetch-names">
      <p className="text-small font-medium text-ink">Place names</p>
      <p className="mt-0.5 text-small text-ink-muted">
        So that the drive finds a town, a village or a hill by its name with no connection. Each list is read into the drive’s own search
        while the drive is written, which takes a few minutes and more room than the download.
      </p>
      {countries.length > 0 ? (
        <Field
          label="Country"
          hint={`${plural(countries.length, "country", "countries")}. Type a name to find one.`}
          className="mt-3 max-w-sm"
        >
          {(ids) => <Input {...ids} type="search" autoComplete="off" value={typed} onChange={(event) => setTyped(event.target.value)} />}
        </Field>
      ) : null}
      {listed.length > 0 ? (
        <ul className="mt-2 divide-y divide-border border-y border-border">
          {listed.map((list) => {
            const on = has(list.dataset);
            const size = sizes[namesChoiceKey(list)];
            return (
              <CheckRow
                key={list.dataset}
                id={`fetch-names-${list.dataset}`}
                checked={on}
                onChange={(value) => toggle(list.dataset, value)}
                title={list.name}
                detail={list.detail}
                trailing={size !== undefined ? `About ${formatBytes(size)}` : on ? "Size not checked" : undefined}
              />
            );
          })}
        </ul>
      ) : null}
      {typed.trim() && found.length === 0 ? (
        <p className="mt-2 text-small text-ink-muted">No country by that name whose place names are not here already.</p>
      ) : matches.length > MOST_LISTED ? (
        <p className="mt-2 text-small text-ink-muted">
          {plural(matches.length - MOST_LISTED, "more country", "more countries")} by that name. Type more of it to find one.
        </p>
      ) : null}
    </div>
  );
}
