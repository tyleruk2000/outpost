/** The household book's section “Water”. */
import { daysWords, FOOD_WORDS, WATER_FIGURES } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { BLEACH_STEPS, METHODS, PLANNING_FIGURES } from "@/features/tools/water/guidance";
import { purificationBlocks } from "@/features/tools/water/purification-sheet";
import {
  boiling,
  bottleFilter,
  bullets,
  callout,
  dataTable,
  figure,
  heading,
  label,
  note,
  PRINT_COLOURS,
  para,
  quote,
  rainCatch,
  steps as stepList,
  twoColumns,
} from "@/lib/print-kit";
import { safeWaterFlow, waterNeedsDrawing } from "../book-figures";
import { CDC_SAFE_WATER, FM_21_76 } from "../water-words";
import { type Context, fromBlocks, needs, notHeld, placesTable, type Section, steps } from "./context";

const methodQuotes = (id: string) => METHODS.find((method) => method.id === id)?.quotes ?? [];

export function water(c: Context): Section {
  const n = needs(c);
  c.used.water = true;
  const content: Content[] = [];
  // The rule over everything else on the page: what none of the methods makes safe.
  content.push(
    callout("act", "Water from anywhere but a working tap", [
      quote(CDC_SAFE_WATER.cloudy[0], "CDC"),
      quote(methodQuotes("boil")[0]?.text ?? "", "CDC"),
    ]),
  );

  // The steps in order, drawn; then each in words, quoted.
  content.push(
    figure(safeWaterFlow(c.measure).svg, {
      title: "Making water safe, in order",
      width: c.measure,
      caption: "The two steps below, as a path. Which way to clear it, and which way to kill the germs, is in the words under it.",
    }),
  );

  // Clear it, then kill the germs; beside it, the filter and the bottle method.
  const boil = methodQuotes("boil");
  const chlorine = methodQuotes("chlorine");
  const uv = methodQuotes("uv");
  content.push(
    twoColumns(
      [
        label("Step 1: clear it", PRINT_COLOURS.act),
        stepList(
          [
            {
              text: [
                { text: "Filter it. ", bold: true },
                `“${CDC_SAFE_WATER.cloudy[0]}” `,
                { text: "CDC", color: PRINT_COLOURS.muted, fontSize: 7.5 },
              ],
            },
            {
              text: [
                { text: "Or let it settle. ", bold: true },
                `“${CDC_SAFE_WATER.cloudy[1]} ${CDC_SAFE_WATER.cloudy[2]}” `,
                { text: "CDC", color: PRINT_COLOURS.muted, fontSize: 7.5 },
              ],
            },
            { text: [{ text: "Very muddy? ", bold: true }, "A layered filter (right) clears it. It does not make it safe."] },
          ],
          { mark: "letter", colour: PRINT_COLOURS.act },
        ),
        label("Step 2: kill the germs", PRINT_COLOURS.know),
        stepList(
          [
            {
              text: [
                { text: "Boil it. ", bold: true },
                `“${boil[0]?.text ?? ""}” `,
                { text: boil[0]?.who ?? "", color: PRINT_COLOURS.muted, fontSize: 7.5 },
              ],
            },
            {
              text: [
                { text: "Or tablets or drops. ", bold: true },
                `“${chlorine[0]?.text ?? ""}” `,
                { text: chlorine[0]?.who ?? "", color: PRINT_COLOURS.muted, fontSize: 7.5 },
              ],
            },
            {
              text: [
                { text: "Or bleach, ", bold: true },
                "by the tables at the end of this section, then: ",
                `“${BLEACH_STEPS.find((step) => step.who === "CDC")?.text ?? ""}” `,
                { text: "CDC", color: PRINT_COLOURS.muted, fontSize: 7.5 },
              ],
            },
          ],
          { colour: PRINT_COLOURS.know },
        ),
        note(`“${chlorine[1]?.text ?? ""}” (${chlorine[1]?.who ?? ""})`),
      ],
      [
        figure(bottleFilter().svg, {
          title: "A layered filter",
          width: c.half * 0.82,
          caption: `“${FM_21_76.filter[0]}” “${FM_21_76.filter[1]}” (${FM_21_76.short}). It names no order and no bottle: the drawing puts them in one.`,
        }),
        callout("warn", "Sunny days only: the bottle method", [
          quote(uv[1]?.text ?? "", uv[1]?.who ?? "CDC"),
          quote(uv[0]?.text ?? "", uv[0]?.who ?? "CDC"),
        ]),
      ],
    ),
  );

  // Boiling and catching rain, drawn, with the words they draw.
  content.push(
    twoColumns(
      [
        figure(boiling().svg, {
          title: "Boiling",
          width: c.half,
          caption: "Outpost's drawing of the words on boiling quoted on this page.",
        }),
      ],
      [figure(rainCatch().svg, { title: "Catching rain", width: c.half * 0.9, caption: `“${FM_21_76.rain}” (${FM_21_76.short})` })],
    ),
    label("Boiling, in their words"),
    twoColumns(
      boil.slice(1, 2).map((line) => quote(line.text, line.who)),
      boil.slice(2).map((line) => quote(line.text, line.who)),
    ),
  );

  if (n.list.length > 0) {
    content.push(
      heading(`How much, for ${n.days} days`),
      twoColumns(
        [
          dataTable(
            ["Who", "Drinking, a day", "All uses, a day"],
            [
              ...n.list.map((need) => [
                need.name || "Unnamed",
                need.drinking === null ? "" : `${need.drinking} l`,
                need.allUses === null ? "" : `${need.allUses} l`,
              ]),
              ["**Everyone**", `**${round1(n.drinking)} l**`, `**${round1(n.allUses)} l**`],
              [`**For ${n.days} days**`, `**${Math.ceil(n.drinking * n.days)} l**`, `**${Math.ceil(n.allUses * n.days)} l**`],
            ],
            { right: [1, 2] },
          ),
        ],
        [
          note(
            `Drinking: ${WATER_FIGURES.drinking.litres} litres a person a day, from ${WATER_FIGURES.drinking.source}. All uses: ${WATER_FIGURES.allUses.litres} litres, the low end of ${WATER_FIGURES.allUses.source}. A figure set on a person in Supplies is used in place of these.`,
          ),
          figure(
            waterNeedsDrawing(
              c.half,
              n.list.map((need) => ({ name: need.name, drinking: need.drinking, allUses: need.allUses })),
            ).svg,
            {
              title: "Litres a day",
              width: c.half,
              caption: "The figures in the table, drawn to one scale.",
            },
          ),
          ...(c.outlook && c.outlook.water.days !== null
            ? [
                callout(
                  "know",
                  "What is kept",
                  para(
                    c.outlook.water.days > 0
                      ? `The water kept, as entered in Supplies, lasts the household ${daysWords(c.outlook.water.days)}.`
                      : "Supplies counts no water kept for the household.",
                    0,
                  ),
                ),
              ]
            : []),
        ],
      ),
    );
  } else content.push(note("No people are listed for the household, so how much water is needed is not worked out."));
  content.push(
    label("What official bodies plan for"),
    dataTable(
      ["Who", "Litres a person a day", "Covers", "Keep for"],
      PLANNING_FIGURES.map((figure) => [
        figure.who,
        figure.litres[0] === figure.litres[1] ? round1(figure.litres[0]).toString() : `${figure.litres[0]} to ${figure.litres[1]}`,
        figure.covers,
        figure.days,
      ]),
      { bold: [0] },
    ),
  );
  content.push(bullets(steps(["shelter-at-home.during.11", "flooding.after.11", "shelter-at-home.after.2"], c.used)));
  content.push(...fromBlocks(c, purificationBlocks()));
  const points = c.facts.help.find((group) => group.id === "water");
  content.push(heading("Drinking water near home"));
  if (!c.facts.home) content.push(note(c.noHome));
  else if (!points?.held) content.push(note(points ? notHeld(points, c.country) : "Not held."));
  else if (points.places.length === 0) content.push(note("No drinking water point is mapped near home in the layer held."));
  else {
    content.push(placesTable(points, null));
    content.push(note(`${FOOD_WORDS.osm} ${FOOD_WORDS.emergency} Water from anywhere but a working tap is made safe as above.`));
  }
  c.summary.water = [`${Math.ceil(n.drinking * n.days)} litres to drink for ${n.days} days`];
  return { subtitle: "How much to keep, and making water safe to drink with no tap and no power.", content };
}

const round1 = (value: number) => Math.round(value * 10) / 10;
