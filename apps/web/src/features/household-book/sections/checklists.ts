import type { Content } from "pdfmake/interfaces";
import { quantityWords } from "@/features/supplies/words";
import { bullets, type ChecklistGroup, checklist, heading, note } from "@/lib/print-kit";
import { KIT_FROM_PAGES } from "../first-aid";
import { type Context, needs, type Section, steps, supplyLines } from "./context";

export function checklists(c: Context): Section {
  const n = needs(c);
  const people = (c.household?.members ?? []).filter((member) => member.kind === "person").length;
  const pets = (c.household?.members ?? []).filter((member) => member.kind === "pet");
  const content: Content[] = [];
  const subtitle = `Worked out for ${people} ${people === 1 ? "person" : "people"}${pets.length > 0 ? ` and ${pets.length} ${pets.length === 1 ? "pet" : "pets"}` : ""}, for ${n.days} days. Tick what you have.`;
  const food: ChecklistGroup = { heading: "Water and food", rows: [] };
  if (n.drinking > 0) food.rows.push({ what: "Drinking water", amount: `**${Math.ceil(n.drinking * n.days)} litres**` });
  if (n.kcal > 0)
    food.rows.push({ what: "Food that needs no cooking", amount: `**${Math.round(n.kcal * n.days).toLocaleString("en-GB")} kcal**` });
  if (n.petKcal > 0) food.rows.push({ what: "Pet food", amount: `${Math.round(n.petKcal * n.days).toLocaleString("en-GB")} kcal` });
  const house: ChecklistGroup = {
    heading: "Around the house",
    rows: supplyLines(
      [
        "shelter-at-home.supply.2",
        "shelter-at-home.supply.3",
        "shelter-at-home.supply.4",
        "shelter-at-home.supply.5",
        "shelter-at-home.supply.6",
        "shelter-at-home.supply.7",
        "shelter-at-home.supply.8",
        "shelter-at-home.supply.9",
        "shelter-at-home.supply.10",
        "shelter-at-home.supply.11",
      ],
      c.used,
    ).map((supply) => ({ what: supply.name, amount: supply.quantity === null ? "" : `${supply.quantity} ${supply.unit}` })),
  };
  const babies = (c.household?.members ?? []).some((member) => member.band === "under-1" || member.band === "1");
  const extras: ChecklistGroup = { heading: "Babies and pets", rows: [] };
  if (babies) for (const supply of supplyLines(["shelter-at-home.supply.12"], c.used)) extras.rows.push({ what: supply.name });
  if (pets.length > 0) for (const supply of supplyLines(["shelter-at-home.supply.13"], c.used)) extras.rows.push({ what: supply.name });
  const buy: ChecklistGroup = {
    heading: "What Supplies works out to buy, from what is kept now",
    rows: c.missing.map((line) => ({
      what: line.name,
      amount: line.quantity === null ? line.note : quantityWords(line.quantity, line.unit),
    })),
  };
  content.push(heading("Shopping list for home"), checklist([food, house, extras, buy]));
  content.push(bullets(steps(["shelter-at-home.before.3", "shelter-at-home.before.4"], c.used)));

  const grab = supplyLines(
    [
      "evacuate.supply.10",
      "evacuate.supply.11",
      "evacuate.supply.12",
      "evacuate.supply.13",
      "evacuate.supply.14",
      "evacuate.supply.7",
      "evacuate.supply.8",
    ],
    c.used,
  ).map((supply) => ({ what: supply.name, amount: "" }));
  if (pets.length > 0)
    grab.push(
      ...supplyLines(["evacuate.supply.9"], c.used).map((supply) => ({
        what: supply.name,
        amount: pets.map((pet) => pet.name).join(", "),
      })),
    );
  grab.push({ what: "This book, or a copy of it", amount: "" });
  const car = supplyLines(["cold.supply.9", "cold.supply.10", "cold.supply.11", "cold.supply.12", "heat.supply.5"], c.used).map(
    (supply) => {
      const name = supply.name.replace(/^Car: /, "");
      return { what: name.charAt(0).toUpperCase() + name.slice(1), amount: "" };
    },
  );
  content.push(
    heading("To take"),
    checklist([
      { heading: "Grab bag", rows: grab },
      {
        heading: c.answers.vehicles.length > 0 ? `The car: ${c.answers.vehicles.map((vehicle) => vehicle.name).join(", ")}` : "The car",
        rows: car,
      },
    ]),
    bullets(steps(["evacuate.before.1", "evacuate.before.2"], c.used)),
    heading("First aid kit"),
    note("What the NHS pages quoted under First aid name to use, and nothing else. A pharmacist can say what else to keep."),
    checklist([{ heading: "Named on the NHS pages", rows: KIT_FROM_PAGES.map((line) => ({ what: line.item, amount: line.page })) }], {
      amount: "Named on",
    }),
  );
  c.summary.checklists = food.rows.concat(house.rows).map((row) => `${row.what}: ${(row.amount ?? "").replace(/\*\*/g, "")}`);
  return { subtitle, content };
}
