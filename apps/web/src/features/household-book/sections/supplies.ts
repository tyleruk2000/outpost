/** The household book's section “Supplies”. */
import { categoryLabel, daysWords } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { quantityWords } from "@/features/supplies/words";
import { callout, dataTable, figure, para } from "@/lib/print-kit";
import type { LastingRow } from "../book-figures";
import { lastingDrawing } from "../book-figures";
import type { Context, Section } from "./context";

/** "food for about 2 days", or "no food counted" where Supplies counts none: never "food for none". */
const lastsFor = (what: string, days: number | null) =>
  days !== null && days <= 0 ? `no ${what} counted` : `${what} for ${daysWords(days)}`;

export function supplies(c: Context): Section {
  const items = c.supplies?.items ?? [];
  const content: Content[] = [];
  if (c.outlook)
    content.push(
      callout(
        "know",
        "How long it lasts",
        para(
          `${lastsFor("food", c.outlook.food.days)}, ${lastsFor("water", c.outlook.water.days)}, for the household as set in Supplies. Planning figures, not dietary advice.`.replace(
            /^./,
            (first) => first.toUpperCase(),
          ),
          0,
        ),
        { keep: true },
      ),
    );
  if (c.outlook && items.length > 0) {
    const outlook = c.outlook;
    const rows: LastingRow[] = [
      { label: "Food", days: outlook.food.days, why: "no one to feed, or no food counted" },
      { label: "Water to drink", days: outlook.water.daysDrinking, why: "no water counted" },
      { label: "Water for all uses", days: outlook.water.daysAllUses, why: "no water counted" },
      ...(outlook.petFood ? [{ label: "Pet food", days: outlook.petFood.days, why: "no pet food counted" }] : []),
    ];
    content.push(
      figure(lastingDrawing(c.measure, rows, outlook.daysWanted).svg, {
        title: "How long it lasts, against the days we want",
        width: c.measure,
        caption:
          "As Supplies works it out from what is entered there, eaten and drunk in date order; what passes its use-by first is not counted.",
      }),
    );
  }
  if (items.length === 0) content.push(para("Nothing is kept in Supplies yet."));
  else
    content.push(
      dataTable(
        ["What", "How much", "Where", "Date"],
        [...items]
          .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
          .map((item) => [
            `**${item.name}** (${categoryLabel(item.category)})`,
            quantityWords(item.quantity, item.unit),
            item.location,
            item.date ?? "",
          ]),
      ),
    );
  c.summary.supplies = items.map((item) => item.name);
  return { subtitle: "What is kept, where and until when.", content };
}
