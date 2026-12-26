/** The household book's section “Food, toilet and hygiene”. */
import { daysWords } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { bullets, callout, figure, label, note, para, steps as stepList, twoColumns } from "@/lib/print-kit";
import { powerCutTimeline } from "../book-figures";
import { CDC_HYGIENE } from "../first-aid";
import { breakLong, type Context, needs, type Section, steps } from "./context";

/** The hours a step names ("over 4 hours"), or the figure given when it names none. */
const hoursIn = (words: string, otherwise: number) => Number(/(\d+) hours/.exec(words)?.[1] ?? otherwise);

export function foodHygiene(c: Context): Section {
  const n = needs(c);
  const left: Content[] = [label("Food")];
  if (n.kcal > 0)
    left.push(
      para(
        `The household needs about **${Math.round(n.kcal).toLocaleString("en-GB")} kcal a day**, ${Math.round(n.kcal * n.days).toLocaleString("en-GB")} kcal for ${n.days} days${n.petKcal > 0 ? `, and the pets ${Math.round(n.petKcal * n.days).toLocaleString("en-GB")} kcal` : ""}: from the energy figures in Supplies (a person's own figure where one is set). Planning figures, not dietary advice.${
          c.outlook?.food.days !== null && c.outlook
            ? c.outlook.food.days > 0
              ? ` The food kept lasts ${daysWords(c.outlook.food.days)}.`
              : " Supplies counts no food kept for the household."
            : ""
        }`,
      ),
    );
  left.push(stepList(steps(["power-cut.during.8", "flooding.after.8", "flooding.after.9", "flooding.after.10"], c.used)));
  const right: Content[] = [
    label("Keeping clean with little water"),
    bullets([...CDC_HYGIENE.lines]),
    note(`Quoted unchanged from ${CDC_HYGIENE.title}, ${breakLong(CDC_HYGIENE.url)}, read ${CDC_HYGIENE.read}. US spelling as written.`),
    bullets(steps(["shelter-at-home.during.11"], c.used)),
    callout(
      "warn",
      "The toilet: not covered",
      para(
        "Outpost holds no published guidance it may reprint on using a toilet when the water or the sewers are off. Your water company or local authority may publish some; ask them now, and write it on a notes page at the back.",
        0,
      ),
    ),
  ];
  c.used.cdc = true;
  const [doors, fridge, freezer] = steps(["power-cut.during.8", "flooding.after.9", "flooding.after.10"], c.used);
  const timeline: Content[] =
    doors && fridge && freezer
      ? [
          figure(
            powerCutTimeline(c.measure, {
              doors: doors.replace(/\.$/, ""),
              fridge: "throw away fridge food if it was off longer",
              freezer: "throw away freezer food if it was off longer",
              fridgeHours: hoursIn(fridge, 4),
              freezerHours: hoursIn(freezer, 24),
            }).svg,
            {
              title: "Food in the fridge and freezer when the power is off",
              width: c.measure,
              caption: `The steps “${fridge.replace(/\.$/, "")}” and “${freezer.replace(/\.$/, "")}”, drawn as hours: GOV.UK's guidance for after a flood, listed at the back. Keeping the doors closed is its power cut page's.`,
            },
          ),
        ]
      : [];
  c.summary["food-hygiene"] = [`${Math.round(n.kcal)} kcal a day`];
  return {
    subtitle: "Food in a power cut or a flood, and keeping clean with little water.",
    content: [twoColumns(left, right), ...timeline],
  };
}
