/**
 * Where to fish and with what: the place (a region, fresh water or the sea, a kind of place,
 * and its number, or simply another place), and the tackle (the kind of fishing, the rod, the
 * line, the hook and the bait). Everything is there from the start. Beside each choice, what it
 * is, from the data, and how it plays in the game.
 */
import { type FormEvent, memo, useId, useState } from "react";
import { Disclosure } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented, Select } from "@/components/ui/misc";
import { type FishData, REGION_NAMES, type Region } from "./data";
import { type Kind, kindName, kindsFor, LAND, OCEANS, type Place, type Water, watersFor } from "./place";
import {
  baitsFor,
  HOOKS,
  LINES,
  lineKgOf,
  linesFor,
  METHOD_NAMES,
  METHOD_PLAY,
  METHODS_FOR_KIND,
  type MethodId,
  type Rig,
  rodById,
  rodsFor,
} from "./tackle";

const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
/** A tackle item's name from the data, or its id where the data has none. */
export const tackleName = (data: FishData, id: string) => data.tackle.get(id)?.name ?? LINES.find((line) => line.id === id)?.name ?? id;

/** The rig in a line: "Float fishing · Float rod · Light line … · Small hooks … · worm". */
export function rigWords(data: FishData, rig: Rig): string {
  return [
    data.methods.get(rig.method)?.name ?? METHOD_NAMES[rig.method],
    tackleName(data, rig.rod),
    tackleName(data, rig.line),
    tackleName(data, HOOKS[rig.hook] ?? ""),
    rig.bait,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * What a piece of tackle or a kind of fishing is, what it is used for, when and why it is the right choice,
 * and a tip: from the data. And how it plays here.
 */
function Learn({ item, play }: { item?: { what: string; when: string; why: string; tip: string }; play?: string }) {
  if (!item && !play) return null;
  return (
    <Disclosure summary="What is it?">
      {item?.what ? <p>{item.what}</p> : null}
      {item?.when ? <p>{item.when}</p> : null}
      {item?.why ? <p>When to use it: {item.why}</p> : null}
      {item?.tip ? <p>Tip: {item.tip}</p> : null}
      {play ? <p className="text-ink-muted">In the game: {play}</p> : null}
    </Disclosure>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <span className="text-small text-ink-muted">{label}</span>
      {children}
    </div>
  );
}

export const PlaceChooser = memo(function PlaceChooser({
  place,
  disabled,
  onChoose,
}: {
  place: Place;
  disabled: boolean;
  onChoose: (next: { region: Region; water: Water; kind?: Kind; seed?: number }) => void;
}) {
  const id = useId();
  const [number, setNumber] = useState("");
  const waters = watersFor(place.region);
  const go = (event: FormEvent) => {
    event.preventDefault();
    const seed = Number(number.trim());
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return;
    onChoose({ region: place.region, water: place.water, kind: place.kind, seed });
    setNumber("");
  };
  return (
    <Disclosure summary="Choose the place">
      {disabled ? <p className="text-ink-muted">The place can be changed between casts.</p> : null}
      <Field label="Region">
        <Select
          aria-label="Region"
          disabled={disabled}
          value={place.region}
          onChange={(region) => onChoose({ region, water: watersFor(region).includes(place.water) ? place.water : "sea" })}
          options={[...LAND, ...OCEANS].map((region) => ({ value: region, label: capital(REGION_NAMES[region]) }))}
        />
      </Field>
      {waters.length > 1 ? (
        <Field label="Water">
          <Segmented
            label="Water"
            value={place.water}
            disabled={disabled}
            onChange={(water) => !disabled && onChoose({ region: place.region, water })}
            options={waters.map((water) => ({ value: water, label: water === "fresh" ? "Fresh water" : "The sea" }))}
          />
        </Field>
      ) : null}
      <Field label="Kind of place">
        <Select
          aria-label="Kind of place"
          disabled={disabled}
          value={place.kind}
          onChange={(kind) => onChoose({ region: place.region, water: place.water, kind })}
          options={kindsFor(place.region, place.water).map((kind) => ({
            value: kind,
            label: capital(kindName({ kind, water: place.water })),
          }))}
        />
      </Field>
      <form onSubmit={go} className="grid gap-1">
        <label htmlFor={`${id}-number`} className="text-small text-ink-muted">
          A place by its number
        </label>
        <div className="flex gap-2">
          <Input
            id={`${id}-number`}
            inputMode="numeric"
            value={number}
            disabled={disabled}
            onChange={(event) => setNumber(event.target.value.replace(/\D/g, ""))}
            placeholder={String(place.seed)}
            className="max-w-[12rem]"
          />
          <Button type="submit" disabled={disabled || number === ""}>
            Go there
          </Button>
        </div>
        <span className="text-small text-ink-muted">The same region, water, kind and number always make the same place.</span>
      </form>
    </Disclosure>
  );
});

export const TackleChooser = memo(function TackleChooser({
  data,
  place,
  rig,
  disabled,
  onMethod,
  onRig,
}: {
  data: FishData;
  place: Place;
  rig: Rig;
  disabled: boolean;
  onMethod: (method: MethodId) => void;
  onRig: (rig: Rig) => void;
}) {
  const rods = rodsFor(rig.method);
  const baits = baitsFor(data, place, rig.method);
  const rod = rodById(rig.rod);
  return (
    <Disclosure summary="Choose the tackle">
      {disabled ? <p className="text-ink-muted">The tackle can be changed between casts.</p> : null}
      <Field label="Kind of fishing">
        <Select
          aria-label="Kind of fishing"
          disabled={disabled}
          value={rig.method}
          onChange={onMethod}
          options={METHODS_FOR_KIND[place.kind].map((method) => ({
            value: method,
            label: data.methods.get(method)?.name ?? METHOD_NAMES[method],
          }))}
        />
      </Field>
      <Learn item={data.methods.get(rig.method)} play={METHOD_PLAY[rig.method]} />
      <Field label="Rod">
        <Select
          aria-label="Rod"
          disabled={disabled}
          value={rig.rod}
          onChange={(next) => onRig({ ...rig, rod: next })}
          options={rods.map((each) => ({ value: each.id, label: tackleName(data, each.id) }))}
        />
      </Field>
      <Learn
        item={data.tackle.get(rig.rod)}
        play={
          rod
            ? `${rod.reach === 0 ? "It reaches the near spot only. " : rod.reach === 1 ? "It casts to the near and middle spots only. " : ""}${rod.cushion > 1 ? "Its give lets the tension climb more slowly." : rod.cushion < 1 ? "It is stiff: tension climbs faster, but it brings a fish in quicker." : "A rod for most fishing."}`
            : undefined
        }
      />
      <Field label="Line">
        <Select
          aria-label="Line"
          disabled={disabled}
          value={rig.line}
          onChange={(line) => onRig({ ...rig, line })}
          options={linesFor(rig.method).map((line) => ({ value: line.id, label: tackleName(data, line.id) }))}
        />
      </Field>
      <Learn
        item={data.tackle.get(LINES.find((line) => line.id === rig.line)?.about ?? rig.line)}
        play={`The game treats it as ${lineKgOf(rig.line)} kg breaking strain. A fish heavy for the line pulls harder, and breaks a weak one easily; a line far heavier than the fish puts small fish off.`}
      />
      <Field label="Hook">
        <Select
          aria-label="Hook"
          disabled={disabled}
          value={String(rig.hook)}
          onChange={(next) => onRig({ ...rig, hook: Number(next) })}
          options={HOOKS.map((id, index) => ({ value: String(index), label: tackleName(data, id) }))}
        />
      </Field>
      <Learn
        item={data.tackle.get(HOOKS[rig.hook] ?? "")}
        play="A hook too big will not go into a small fish's mouth; one much too small for a big fish can pull free."
      />
      <Field label={rig.method === "fly" ? "Fly" : rig.method === "spinning" || rig.method === "lure" ? "Lure" : "Bait"}>
        {baits.length > 0 ? (
          <Select
            aria-label="Bait"
            disabled={disabled}
            value={rig.bait}
            onChange={(bait) => onRig({ ...rig, bait })}
            options={baits.map((each) => ({
              value: each.bait,
              label: capital(each.bait),
              description: each.here > 0 ? `Taken by ${each.here} ${each.here === 1 ? "kind" : "kinds"} here` : "Nothing here takes it",
            }))}
          />
        ) : (
          <p className="text-small text-ink-muted">No fish in the list are taken this way.</p>
        )}
      </Field>
      <Learn item={data.tackleByName.get(rig.bait.toLowerCase())} />
    </Disclosure>
  );
});
