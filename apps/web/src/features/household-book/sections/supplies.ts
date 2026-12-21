/** The household book's section “Supplies”. */
import { categoryLabel, daysWords } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { callout, dataTable, figure, para } from "@/features/print-kit";
import type { LastingRow } from "../book-figures";
import { lastingDrawing } from "../book-figures";
import type { Context, Section } from "./context";

export function supplies(c: Context): Section {
  const items = c.supplies?.items ?? [];
  const content: Content[] = [];
  if (c.outlook)
    content.push(
      callout(
        "know",
        "How long it lasts",
        para(
          `Food for ${daysWords(c.outlook.food.days)}, water for ${daysWords(c.outlook.water.days)}, for the household as set in Supplies. Planning figures, not dietary advice.`,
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
            `${item.quantity} ${item.unit}`.trim(),
            item.location,
            item.date ?? "",
          ]),
      ),
    );
  c.summary.supplies = items.map((item) => item.name);
  return { subtitle: "What is kept, where and until when.", content };
}
