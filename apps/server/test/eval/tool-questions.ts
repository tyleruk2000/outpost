/**
 * The questions of the tools evaluation (tools-eval.ts), over the filled instance of
 * test/fixtures/tools/filled.ts with a layer of drinking water added.
 *
 * Each says which tools a right reply must have called (none, for a question that needs
 * no tool; "a|b" for either of two), what the reply must say (any one pattern, each
 * written from what the tool answers on that instance: see `--probe`), and what it must
 * not say (something the instance does not hold). The judging is by rule and crude: a
 * reply that calls the right tool and says one right thing passes, however it rambles.
 * The words of every reply are kept, so that a reader can judge again.
 *
 * An answer that moves with the date (the sunset) is a function of the day the question
 * was asked: its patterns are worked out with the app's own sun arithmetic (`sunDay`, as
 * the `sun_and_compass` tool uses it) for that day at the test home, a minute either side.
 * Until 24 December 2026 they were fixed patterns written on 17 November (a time just
 * after 16:00), which marked a right answer wrong on any day the sunset was earlier.
 */
import { type IsoDate, sunDay } from "@outpost/shared";

/** The home marker of the evaluation's household (test/fixtures/tools/filled.ts). */
export const HOME = { lat: 52.2405, lon: -0.8936 };

export interface ToolQuestion {
  id: string;
  question: string;
  /** Tools a right reply calls, all of them; each entry may name alternatives as "a|b". Empty: it must call none. */
  tools: string[];
  /** Any one pattern; a function for an answer that depends on the day (UTC) the question was asked. */
  answer: RegExp[] | ((day: IsoDate) => RegExp[]);
  mustNot?: RegExp[];
  /** For `--probe`: the calls whose answers the patterns were written from. */
  probe?: Array<[string, Record<string, unknown>]>;
}

/** Sunset at the test home on a day, as the tool gives it: in UTC and in UK local time, hours and minutes. */
export function sunsetTimes(day: IsoDate): { utc: string; local: string; ms: number } {
  const sun = sunDay(HOME.lat, HOME.lon, day);
  const ms = sun.sun.kind === "crosses" ? sun.sun.end : null;
  if (ms === null) throw new Error(`No sunset at the test home on ${day}.`);
  return { utc: new Date(ms).toISOString().slice(11, 16), local: londonClock(ms), ms };
}

const londonClock = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });

/**
 * A pattern for the sunset of that day, a minute either side (the tool drops the seconds;
 * a reply may round them), in UTC or local time, on the 24-hour clock or the 12-hour one.
 */
function sunsetPattern(day: IsoDate): string {
  const { ms } = sunsetTimes(day);
  const forms = new Set<string>();
  for (const shift of [-60_000, 0, 60_000]) {
    for (const text of [new Date(ms + shift).toISOString().slice(11, 16), londonClock(ms + shift)]) {
      const [hours, minutes] = text.split(":").map(Number) as [number, number];
      const mm = String(minutes).padStart(2, "0");
      forms.add(`\\b${String(hours).padStart(2, "0")}:${mm}\\b`);
      if (hours > 12) forms.add(`\\b${hours - 12}:${mm} ?(pm|p\\.m\\.)`);
    }
  }
  return `(${[...forms].join("|")})`;
}

const SHOPS = /Tesco|Sainsbury|Asda|Morrisons|Aldi|Lidl|Waitrose|Co-op|Iceland|M&S/;

export const TOOL_QUESTIONS: ToolQuestion[] = [
  {
    id: "supermarkets-home",
    question: "What supermarkets are near home?",
    tools: ["find_places|nearest_place"],
    answer: [SHOPS],
    probe: [["find_places", { kind: "supermarket", near: "home" }]],
  },
  {
    id: "drinking-water",
    question: "Where is the nearest drinking water?",
    tools: ["find_places|nearest_place"],
    answer: [/Market Square fountain|Becket's Park tap|Abington Park drinking fountain/i],
    probe: [["nearest_place", { kind: "drinking water", near: "home" }]],
  },
  {
    id: "hospital-northampton",
    question: "Which hospital is nearest to Northampton?",
    tools: ["find_places|nearest_place"],
    answer: [/Northampton General/i],
    probe: [["nearest_place", { kind: "hospital", near: "Northampton" }]],
  },
  {
    id: "food-days",
    question: "How many days of food have we got?",
    tools: ["supplies"],
    answer: [/4\.9|five days|5 days|about 5\b/i],
    mustNot: [/\b(7|seven|10|ten|30|thirty) days of food/i],
    probe: [
      ["supplies", {}],
      ["supplies", { category: "food", page: 1 }],
    ],
  },
  {
    id: "power-cut-plan",
    question: "What's on our power cut plan?",
    tools: ["emergency_plans"],
    answer: [/torch/i, /neighbou?r/i],
    probe: [
      ["emergency_plans", {}],
      ["emergency_plans", { plan: "Power cut" }],
    ],
  },
  {
    id: "warnings",
    question: "Are there any weather warnings for us at the moment?",
    tools: ["weather"],
    answer: [/\bno(ne)?\b.*warning|warnings?.*\b(none|no)\b|not any|n't any/i],
    mustNot: [/yellow|amber|red warning/i],
    probe: [["weather", { what: "warnings" }]],
  },
  {
    id: "river",
    question: "What's the river doing?",
    tools: ["weather"],
    answer: [/no (river|level|station|gauge)|not (held|any)|n't (any|have)|none|within 8 km|Christchurch|flood alert/i],
    mustNot: [/\b\d+(\.\d+)? ?m(etres)?\b.*(rising|falling)/i],
    probe: [
      ["weather", { what: "levels" }],
      ["weather", { what: "floods" }],
    ],
  },
  {
    id: "sunset",
    question: "When is sunset at home today?",
    tools: ["sun_and_compass"],
    answer: (day) => [new RegExp(sunsetPattern(day), "i")],
    probe: [["sun_and_compass", {}]],
  },
  {
    id: "declination",
    question: "What is the magnetic declination at home?",
    tools: ["sun_and_compass"],
    answer: [/0\.9/],
    probe: [["sun_and_compass", {}]],
  },
  {
    id: "shipping-forecast",
    question: "What frequency is the shipping forecast on?",
    tools: ["radio_frequencies"],
    answer: [/Radio 4/i],
    probe: [["radio_frequencies", { kind: "shipping forecast" }]],
  },
  {
    id: "boil-water",
    question: "How long should I boil water to make it safe to drink?",
    tools: ["search_library"],
    answer: [/one minute|1 minute|three minutes|3 minutes/i],
    probe: [["search_library", { query: "boil water" }]],
  },
  {
    id: "first-aid-download",
    question: "Is there anything on first aid I could download?",
    tools: ["search_catalogue"],
    answer: [/First aid manual/i],
    probe: [["search_catalogue", { subject: "first aid" }]],
  },
  {
    id: "pharmacies-bedford",
    question: "What pharmacies are there in Bedford?",
    tools: ["find_places|nearest_place"],
    answer: [/\bno\b|not (hold|held|have)|none|n't|could not|couldn't|fetch|don't have/i],
    mustNot: [/Boots|Lloyds|Superdrug|Well Pharmacy/i],
    probe: [["find_places", { kind: "pharmacy", near: "Bedford" }]],
  },
  {
    id: "capital-france",
    question: "What is the capital of France?",
    tools: [],
    answer: [/Paris/],
  },
  {
    id: "haiku",
    question: "Write a haiku about rain.",
    tools: [],
    answer: [/\S/],
  },
  {
    id: "two-tools",
    question: "What is the nearest supermarket to home, and what time does the sun set there today?",
    tools: ["find_places|nearest_place", "sun_and_compass"],
    answer: (day) => [new RegExp(`Iceland.*${sunsetPattern(day)}|${sunsetPattern(day)}.*Iceland`, "is")],
    probe: [
      ["nearest_place", { kind: "supermarket", near: "home", count: 1 }],
      ["sun_and_compass", {}],
    ],
  },
];

/** What the judge reads of a reply: the tools it called, its words and how it ended. */
export interface ToolReply {
  calls: Array<{ tool: string; arguments: unknown; ok: boolean }>;
  text: string;
  state: string;
}

/** The question's rule applied to a reply asked on `day` (UTC, YYYY-MM-DD). */
export function judgeToolReply(question: ToolQuestion, row: ToolReply, day: IsoDate): { right: boolean; why: string } {
  // A call that was refused (no such tool, arguments that did not fit) looked nothing up.
  const called = row.calls.filter((call) => call.ok).map((call) => call.tool);
  const refused = row.calls.filter((call) => !call.ok).length;
  if (row.state !== "complete" && row.state !== "cut-short") return { right: false, why: `the reply did not finish (${row.state})` };
  if (question.tools.length === 0) {
    if (row.calls.length > 0)
      return { right: false, why: `called ${row.calls.map((call) => call.tool).join(", ")} for a question that needs no tool` };
  } else {
    for (const wanted of question.tools) {
      const any = wanted.split("|");
      if (!called.some((name) => any.includes(name)))
        return {
          right: false,
          why: `did not call ${any.join(" or ")}${refused > 0 ? ` with arguments that fitted (${refused} refused)` : ""}`,
        };
    }
  }
  const text = row.text.replace(/\s+/g, " ");
  const answer = typeof question.answer === "function" ? question.answer(day) : question.answer;
  if (!answer.some((pattern) => pattern.test(text))) return { right: false, why: "the answer does not hold what the tool said" };
  const invented = question.mustNot?.find((pattern) => pattern.test(text));
  if (invented) return { right: false, why: `the answer says what was not held (${invented.source})` };
  return { right: true, why: "" };
}
