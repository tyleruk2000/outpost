/** The household book's last numbered part, “Sources”: every source a section used, with the date it was read. */
import { energyTableOf, energyTableSource, FNNE_SOURCE, type PlanSource, REFERENCE_LAYER_INFO, sourceById, termsOf } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { bullets, label, note } from "@/features/print-kit";
import { WATER_SOURCES } from "@/features/tools/water/guidance";
import { CDC_HYGIENE, FIRST_AID_PAGES, NHS_CREDIT, NHS_READ, RECOVERY_POSITION } from "../first-aid";
import { CDC_SAFE_WATER, FM_21_76 } from "../water-words";
import { breakLong, type Context, type Section } from "./context";

export function sourcesSection(c: Context): Section {
  const content: Content[] = [];
  const plan = [...c.used.plan].map((id) => sourceById(id)).filter((source): source is PlanSource => !!source);
  if (plan.length > 0) {
    content.push(label("Official guidance"));
    content.push(
      bullets(
        plan.map((source) =>
          breakLong(`${source.publisher}, “${source.title}”, ${source.url}. ${source.pageDate}; read ${source.checked}.`),
        ),
      ),
    );
    for (const source of plan) {
      const attribution = termsOf(source)?.attribution;
      if (attribution) c.attributions.add(attribution);
    }
  }
  if (c.used.nhs.size > 0 || c.used.fema) {
    content.push(label("First aid"));
    content.push(
      bullets([
        ...FIRST_AID_PAGES.filter((page) => c.used.nhs.has(page.id)).map((page) =>
          breakLong(`NHS website, “${page.title}”, ${page.url}. Page last reviewed ${page.reviewed}; read ${NHS_READ}.`),
        ),
        ...(c.used.fema
          ? [breakLong(`${RECOVERY_POSITION.title}, ${RECOVERY_POSITION.url}; read ${RECOVERY_POSITION.read}. ${RECOVERY_POSITION.terms}`)]
          : []),
      ]),
    );
    if (c.used.nhs.size > 0) content.push(note(`${NHS_CREDIT} Lines are quoted unchanged.`));
  }
  if (c.used.cdc) content.push(bullets([breakLong(`${CDC_HYGIENE.title}, ${CDC_HYGIENE.url}; read ${CDC_HYGIENE.read}.`)]));
  if (c.used.water) {
    content.push(label("Water"));
    content.push(
      bullets([
        ...Object.values(WATER_SOURCES)
          .filter((source): source is { name: string; url: string; read: string } => "url" in source && "read" in source)
          .map((source) => breakLong(`${source.name}, ${source.url}; read ${source.read}.`)),
        breakLong(
          `${CDC_SAFE_WATER.name}, ${CDC_SAFE_WATER.url}; read ${CDC_SAFE_WATER.read}. Source: CDC; the CDC does not endorse this book.`,
        ),
        breakLong(`${FM_21_76.name}, a US federal work with no copyright, read from a reprint, ${FM_21_76.url}; read ${FM_21_76.read}.`),
      ]),
    );
  }
  const figures: string[] = [];
  if (c.used.tobler)
    figures.push(
      "Walking pace: W. Tobler, “Three presentations on geographical analysis and modeling”, NCGIA Technical Report 93-1 (1993), the hiking function W = 6 exp(-3.5 |S + 0.05|) km/h.",
    );
  if (c.used.nasa)
    figures.push(
      "Climate and the wind's direction: The data was obtained from National Aeronautics and Space Administration (NASA) Langley Research Center's Prediction Of Worldwide Energy Resources (POWER) project funded through the NASA Earth Science Division.",
    );
  if (c.used.layers.size > 0)
    figures.push(
      `Places near home: the reference layers installed on this Outpost (${[...c.used.layers]
        .map((id) => REFERENCE_LAYER_INFO[id]?.label)
        .filter(Boolean)
        .join(
          ", ",
        )}); each layer's publisher and licence is listed under Maps › Layers. OpenStreetMap data © OpenStreetMap contributors, Open Database Licence.`,
    );
  figures.push(`Energy needs: ${c.household ? energyTableSource(energyTableOf(c.household)) : FNNE_SOURCE}, as Supplies uses them.`);
  if (c.used.radio.size > 0)
    figures.push(
      `Radio plans: worked out on this Outpost with ${[...c.used.radio].join(", ")}, as each plan's own paper says. The rule that picks the bands is printed under Radio › Plans.`,
    );
  figures.push("The drawings are Outpost's own, each of the words printed beside it.");
  content.push(label("Figures, places and drawings"), bullets(figures));
  if (c.attributions.size > 0) content.push(label("Licences"), bullets([...c.attributions]));
  content.push(
    note(
      "The typeface is Atkinson Hyperlegible Next, by the Braille Institute of America, under the SIL Open Font License; letters it lacks are set in Noto Sans, by the Noto Project Authors, under the same licence.",
    ),
  );
  return {
    subtitle: "Where every piece of advice in this book comes from, with the date it was read. Pages change: these are as they stood then.",
    content,
  };
}
