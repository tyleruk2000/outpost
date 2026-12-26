/** What a coverage map is asked for: the transmitter, the date, the frequency and mode, the antennas, the noise and the sunspot number. */
import {
  bandOf,
  HF_BANDS,
  isHorizontalAntenna,
  isSlopingAntenna,
  type ModeId,
  modeById,
  NOISE_ENVIRONMENTS,
  type NoiseEnvironment,
  OPERATING_MODES,
} from "@outpost/shared";
import type { Dispatch, SetStateAction } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Select } from "@/components/ui/misc";
import { AntennaPicker, antennaChoices } from "../antenna-picker";
import { antennaOf, type usePlaces, type useProfiles, wireHint } from "../data";
import { PlaceInput } from "../place-field";
import { type CoverageForm, emptyCoverageForm } from "./data";

export function CoverageFormFields({
  form,
  setForm,
  set,
  problem,
  setProblem,
  fieldError,
  antennas,
  places,
  run,
}: {
  form: CoverageForm;
  setForm: Dispatch<SetStateAction<CoverageForm>>;
  /** Sets one field, and clears what was said about it. */
  set: <K extends keyof CoverageForm>(key: K, value: CoverageForm[K]) => void;
  problem: { field: keyof CoverageForm; problem: string } | null;
  setProblem: (problem: { field: keyof CoverageForm; problem: string } | null) => void;
  fieldError: (field: keyof CoverageForm) => string | undefined;
  antennas: NonNullable<ReturnType<typeof useProfiles>["data"]>["antennas"];
  places: ReturnType<typeof usePlaces>;
  /** Asks for the map, as pressing Enter in the form does. */
  run: () => void;
}) {
  const antennaOptions = antennaChoices(antennas);
  const txAntenna = antennaOf(form.txAntennaId, antennas);
  const turns = txAntenna ? isHorizontalAntenna(txAntenna.spec.kind) || isSlopingAntenna(txAntenna.spec.kind) : false;
  const slopes = txAntenna ? isSlopingAntenna(txAntenna.spec.kind) : false;
  /** An antenna refused for the frequency is no longer refused once the frequency changes. */
  const clearWireProblem = () => {
    if (problem?.field === "txAntennaId" || problem?.field === "rxAntennaId") setProblem(null);
  };
  // A wire of a stated length: what it is on the frequency in the form, said before a map is asked for.
  const wireNote = (id: string) => {
    const chosen = antennaOf(id, antennas);
    return chosen ? wireHint(chosen.spec, form.frequencyMhz)?.note : undefined;
  };
  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)] content-start gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        run();
      }}
    >
      <PlaceInput
        label="Transmitter"
        what="the transmitter"
        value={form.tx}
        onChange={(value) => set("tx", value)}
        places={places.data ?? []}
        error={fieldError("tx")}
      />
      <Field label="Date (UTC)" hint="The model works by month: every day of a month gets the same map.">
        {(ids) => (
          <Input {...ids} type="date" value={form.date} onChange={(event) => set("date", event.target.value)} className="max-w-48" />
        )}
      </Field>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-4">
        <Field label="Band">
          {(ids) => (
            <Select
              {...ids}
              value={form.band}
              onChange={(id) => {
                const band = HF_BANDS.find((item) => item.id === id);
                setForm((current) => ({ ...current, band: id, frequencyMhz: band ? String(band.mhz) : current.frequencyMhz }));
                clearWireProblem();
              }}
              options={[
                ...HF_BANDS.map((band) => ({ value: band.id, label: band.label, description: `${band.mhz} MHz` })),
                { value: "other", label: "Another frequency" },
              ]}
            />
          )}
        </Field>
        <Field label="Frequency, MHz" error={fieldError("frequencyMhz")}>
          {(ids) => (
            <Input
              {...ids}
              value={form.frequencyMhz}
              onChange={(event) => {
                const text = event.target.value;
                setForm((current) => ({ ...current, frequencyMhz: text, band: bandOf(Number(text))?.id ?? "other" }));
                if (problem?.field === "frequencyMhz") setProblem(null);
                clearWireProblem();
              }}
              inputMode="decimal"
              className="tabular"
            />
          )}
        </Field>
      </div>
      <Field label="Mode" hint={modeById(form.mode).meaning}>
        {(ids) => (
          <Select<ModeId>
            {...ids}
            value={form.mode}
            onChange={(value) => set("mode", value)}
            options={OPERATING_MODES.map((item) => ({ value: item.id, label: item.label }))}
          />
        )}
      </Field>
      <Field label="Transmitter power, watts" error={fieldError("powerWatts")}>
        {(ids) => (
          <Input
            {...ids}
            value={form.powerWatts}
            onChange={(event) => set("powerWatts", event.target.value)}
            inputMode="decimal"
            className="tabular max-w-32"
          />
        )}
      </Field>
      <Field label="Transmitting antenna" hint={wireNote(form.txAntennaId)} error={fieldError("txAntennaId")}>
        {(ids) => (
          <AntennaPicker {...ids} value={form.txAntennaId} onChange={(value) => set("txAntennaId", value)} choices={antennaOptions} />
        )}
      </Field>
      {turns ? (
        <Field
          label={slopes ? "Its high end points towards, degrees" : "Its broadside faces, degrees"}
          hint={
            slopes
              ? "Empty turns the wire with its low end towards each cell in turn, which shows the best it can do in every direction and not the pattern of one fixed wire. The engine shows a sloping wire much weaker towards its high end."
              : "Empty turns the antenna towards each cell in turn, which shows the best it can do in every direction and not the pattern of one fixed wire."
          }
          error={fieldError("txBearing")}
        >
          {(ids) => (
            <Input
              {...ids}
              value={form.txBearing}
              onChange={(event) => set("txBearing", event.target.value)}
              inputMode="decimal"
              placeholder={
                slopes
                  ? String(txAntenna?.spec.highEndDeg ?? "")
                  : txAntenna?.spec.broadsideDeg === null
                    ? ""
                    : String(txAntenna?.spec.broadsideDeg ?? "")
              }
              className="tabular max-w-32"
            />
          )}
        </Field>
      ) : null}
      <Field
        label="Antenna assumed at every receiver"
        hint={`The same antenna in every cell, turned towards the transmitter.${wireNote(form.rxAntennaId) ? ` ${wireNote(form.rxAntennaId)}` : ""}`}
        error={fieldError("rxAntennaId")}
      >
        {(ids) => (
          <AntennaPicker {...ids} value={form.rxAntennaId} onChange={(value) => set("rxAntennaId", value)} choices={antennaOptions} />
        )}
      </Field>
      <Field label="Noise assumed at every receiver" hint="Man-made noise. Atmospheric and galactic noise come from the engine's maps.">
        {(ids) => (
          <Select<NoiseEnvironment>
            {...ids}
            value={form.noise}
            onChange={(value) => set("noise", value)}
            options={NOISE_ENVIRONMENTS.map((item) => ({
              value: item.id,
              label: item.label,
              description: `${item.dbwAt3Mhz} dBW in 1 Hz at 3 MHz`,
            }))}
          />
        )}
      </Field>
      <Field label="Sunspot number" hint="The one figure about the Sun the engine takes. Neither is a reading of today's conditions.">
        {(ids) => (
          <Select
            {...ids}
            value={form.solar}
            onChange={(value) => set("solar", value)}
            options={[
              { value: "table", label: "NOAA's forecast for the month", description: "From the solar cycle table installed" },
              { value: "manual", label: "A sunspot number of my own" },
            ]}
          />
        )}
      </Field>
      {form.solar === "manual" ? (
        <Field label="Smoothed sunspot number" error={fieldError("ssn")}>
          {(ids) => (
            <Input
              {...ids}
              value={form.ssn}
              onChange={(event) => set("ssn", event.target.value)}
              inputMode="decimal"
              className="tabular max-w-32"
            />
          )}
        </Field>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setForm(emptyCoverageForm());
            setProblem(null);
          }}
        >
          Clear the form
        </Button>
      </div>
    </form>
  );
}
