import { radioPlansContent } from "../book-radio";
import { bookPlans, bookRadioPlans, type Context, type Section } from "./context";

export function radioPlans(c: Context): Section {
  const plans = bookRadioPlans(c);
  for (const each of plans) if (each.result) c.used.radio.add(`${each.result.engine.name} (${each.result.engine.model})`);
  const made = radioPlansContent({
    plans,
    emergencyPlans: bookPlans(c),
    comms: c.comms?.plan.updatedAt ? c.comms.plan : null,
    contacts: c.emergencyContacts,
    timeZone: c.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC",
    made: c.made,
    measure: c.measure,
  });
  c.summary["radio-plans"] = made.summary;
  return {
    subtitle:
      plans.length > 0
        ? `Our ${plans.length === 1 ? "radio plan" : `${plans.length} radio plans`}: when to listen and call, in local time and UTC, and the bands to try, best first.`
        : "Our radio plans from Radio › Plans: none is in the book yet.",
    content: made.content,
  };
}
