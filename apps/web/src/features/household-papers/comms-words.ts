/**
 * The communication plan in words: each step as it is read on screen and on paper, and
 * a page for each person. Links are named as they are now; one deleted since is said to
 * be missing, never dropped. Channels come from Outpost's own list of frequencies.
 * A radio channel step may link a communication plan under Radio: paper names it as it
 * is called now, says what it is a plan of and where it is, and gives no address, which
 * a page cannot follow. Nothing here touches the page or the network.
 */
import {
  type CommsPerson,
  type CommsPlan,
  type CommsResolved,
  type FrequencyEntry,
  formatKhz,
  megahertz,
  PACE_LEVELS,
  type PaceFrequency,
  type PaceStep,
  paceMeansLabel,
  planBandLabel,
} from "@outpost/shared";
import type { Block } from "@/features/propagation/plans/document";

/** The screen of the household check-in (outpost-7s31), when this version of Outpost has it. */
export const CHECK_IN_PATH = "/prepare/check-in";

/** The kinds of the list of frequencies a household transmits on itself. */
export const TRANSMIT_KINDS = new Set(["licence-free", "amateur"]);

/** One frequency of an entry as a choice: its channel name, or its frequency. */
export const channelKey = (frequency: FrequencyEntry["frequencies"][number]): string => frequency.channel ?? String(frequency.khz);

/** "PMR446, analogue walkie-talkies (Europe), channel 3, 446.03125 MHz", or null when the entry is not in this version's list. */
export function frequencyText(choice: PaceFrequency, entries: readonly FrequencyEntry[]): string | null {
  const entry = entries.find((each) => each.id === choice.entryId);
  if (!entry) return null;
  const frequency = entry.frequencies.find((each) => channelKey(each) === choice.channel) ?? entry.frequencies[0];
  if (!frequency) return entry.name;
  const channel = frequency.channel ? `channel ${frequency.channel}, ` : "";
  return `${entry.name}, ${channel}${formatKhz(frequency.khz)}`;
}

/** Where a linked radio plan is, as paper says it. The household book says its own place when the plan is in the book. */
export const RADIO_PLAN_IN_OUTPOST = "in Outpost under Radio › Communication plans";
/** The screen the plans are kept on, and one plan's own. */
export const RADIO_PLANS_PATH = "/radio/plans";
export const radioPlanPath = (id: string) => `${RADIO_PLANS_PATH}/${id}`;

/** The radio plan a step links: only a radio channel step has one (a plan is of HF bands between stations). */
export const linkedRadioPlan = (step: PaceStep): string | null => (step.means === "radio" ? (step.radioPlanId ?? null) : null);

/** "Home", "Home and Gran's", "Home, Gran's and The caravan". */
const listed = (names: string[]) =>
  names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/**
 * A linked radio plan in a sentence for paper: its name now, who it is between, its bands, and where the plan itself
 * is. Its hours are left out on purpose: they are the window it was worked out for, not when the household checks in,
 * which the step's own "when" says.
 */
function radioPlanSentence(plan: NonNullable<CommsResolved["radioPlans"][string]>, where: string): string {
  const between = plan.stations.length > 1 ? `, between ${listed(plan.stations)}` : "";
  const bands = plan.bands.length > 0 ? `, on ${listed(plan.bands.map(planBandLabel))}` : "";
  return `Radio plan “${plan.name}”${between}${bands}: which band to try at which hour is in the plan, ${where}.`;
}

/**
 * What a step says: the means, who or where, and when; what it links that has gone; and, for a radio channel that
 * links a plan under Radio, a sentence naming that plan (`where` says where the reader finds it).
 */
export function stepText(
  step: PaceStep,
  resolved: CommsResolved,
  entries: readonly FrequencyEntry[],
  where: string = RADIO_PLAN_IN_OUTPOST,
): { text: string; missing: string | null; radioPlan: string | null } {
  const parts: string[] = [];
  const gone: string[] = [];
  if (step.contactId) {
    const contact = resolved.contacts[step.contactId];
    if (contact) parts.push([contact.displayName, contact.phones[0]?.value].filter(Boolean).join(", "));
    else if (contact === null) gone.push("the contact is no longer in Contacts");
  }
  if (step.means === "radio" && step.frequency) {
    const text = frequencyText(step.frequency, entries);
    if (text) parts.push(text);
    else gone.push("the channel is not in this version's list of frequencies");
  }
  if (step.repeaterId) {
    const repeater = resolved.repeaters[step.repeaterId];
    if (repeater)
      parts.push(
        [
          repeater.callsign,
          repeater.place,
          `listen ${megahertz(repeater.outputHz)}`,
          repeater.inputHz && repeater.inputHz !== repeater.outputHz ? `send ${megahertz(repeater.inputHz)}` : "",
          repeater.ctcssHz ? `tone ${repeater.ctcssHz} Hz` : "",
        ]
          .filter(Boolean)
          .join(", "),
      );
    else if (repeater === null) gone.push("the repeater is no longer in Outpost");
  }
  if (step.meshChannel) {
    const label = resolved.mesh[step.meshChannel];
    if (label) parts.push(`channel ${label}`);
    else parts.push(`channel ${step.meshChannel.split(":").slice(1).join(":") || step.meshChannel}`);
  }
  if (step.markerId) {
    const place = resolved.places[step.markerId];
    if (place) parts.push(`${place.name} (${place.lat.toFixed(5)}, ${place.lon.toFixed(5)})`);
    else if (place === null) gone.push("the saved place is no longer on the map");
  }
  if (step.text.trim()) parts.push(step.text.trim());
  if (step.when.trim()) parts.push(step.when.trim());
  // The plan is read by its id each time, so a rename is followed; one deleted is said, and the step's words stay.
  const planId = linkedRadioPlan(step);
  const plan = planId ? resolved.radioPlans[planId] : undefined;
  if (plan === null) gone.push("the linked radio plan is no longer in Outpost");
  return {
    text: [paceMeansLabel(step.means), parts.join(", ")].filter(Boolean).join(": "),
    missing: gone.length > 0 ? gone.join("; ") : null,
    radioPlan: plan ? radioPlanSentence(plan, where) : null,
  };
}

/** A step on one line of a page: what it says, what has gone, then the radio plan it links. */
export function stepLine(said: ReturnType<typeof stepText>): string {
  const line = said.missing ? `${said.text} (${said.missing})` : said.text;
  return said.radioPlan ? `${line.replace(/[.\s]+$/, "")}. ${said.radioPlan}` : line;
}

export const levelLabel = (id: string) => PACE_LEVELS.find((level) => level.id === id)?.label ?? id;

/** Who to contact in a situation, as lines: name and first number. */
export function contactLines(ids: string[], resolved: CommsResolved): string[] {
  return ids.map((id) => {
    const contact = resolved.contacts[id];
    if (!contact) return "A contact no longer in Contacts";
    return [contact.displayName, contact.phones[0]?.value, contact.callsign].filter(Boolean).join(", ");
  });
}

/** One person's page: the plan with their own note at the top. */
export function commsBlocks(
  plan: CommsPlan,
  resolved: CommsResolved,
  person: CommsPerson | null,
  entries: readonly FrequencyEntry[],
  options: {
    checkIn: boolean;
    title?: boolean;
    /** Where the reader finds a linked radio plan, by its id: the household book says its own Radio plans when the plan is there. */
    radioPlanWhere?: (id: string) => string;
  } = { checkIn: false },
): Block[] {
  const blocks: Block[] = [];
  const heading = person ? `Keeping in touch: ${person.name}` : "Keeping in touch";
  blocks.push(options.title === false ? { kind: "heading", text: heading } : { kind: "title", text: heading });
  if (person?.note.trim()) blocks.push({ kind: "para", text: person.note.trim() });
  if (plan.checkIns.trim()) blocks.push({ kind: "para", text: `Check in: ${plan.checkIns.trim()}` });
  for (const situation of plan.situations) {
    blocks.push({ kind: "heading", text: situation.name });
    const ordered = PACE_LEVELS.flatMap((level) => situation.steps.filter((step) => step.level === level.id));
    if (ordered.length > 0)
      blocks.push({
        kind: "table",
        head: ["", "How"],
        rows: ordered.map((step) => {
          const planId = linkedRadioPlan(step);
          const where = planId ? options.radioPlanWhere?.(planId) : undefined;
          return [levelLabel(step.level), stepLine(stepText(step, resolved, entries, where))];
        }),
      });
    if (situation.checkIn.trim()) blocks.push({ kind: "para", text: `Check in: ${situation.checkIn.trim()}` });
    const who = contactLines(situation.contactIds, resolved);
    if (who.length > 0) blocks.push({ kind: "list", items: who.map((line, index) => `${index + 1}. ${line}`) });
  }
  if (plan.notes.trim()) blocks.push({ kind: "para", text: plan.notes.trim() });
  if (options.checkIn)
    blocks.push({
      kind: "para",
      text: "Where Outpost is reachable, send a check-in from its Check-in screen: OK, need help, where you are.",
    });
  blocks.push({
    kind: "para",
    text: "Our household's own plan, made in advance. In a real emergency, follow the emergency services and official warnings.",
  });
  return blocks;
}

/** The situations whose steps link a radio plan, by name: the plan's own page in the book says who names it. */
export function situationsNaming(plan: CommsPlan, radioPlanId: string): string[] {
  return plan.situations
    .filter((situation) => situation.steps.some((step) => linkedRadioPlan(step) === radioPlanId))
    .map((each) => each.name);
}

/** The entries of the list of frequencies the plan uses. */
export function usedEntries(plan: CommsPlan, entries: readonly FrequencyEntry[]): FrequencyEntry[] {
  const ids = new Set(plan.situations.flatMap((situation) => situation.steps.map((step) => step.frequency?.entryId).filter(Boolean)));
  return entries.filter((entry) => ids.has(entry.id));
}
