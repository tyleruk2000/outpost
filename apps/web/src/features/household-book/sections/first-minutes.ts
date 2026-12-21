import type { Content } from "pdfmake/interfaces";
import { bullets, callout, label, para, steps as stepList, twoColumns } from "@/features/print-kit";
import { type Context, type Section, steps, ukWordsNote } from "./context";

export function firstMinutes(c: Context): Section {
  const content: Content[] = [
    callout("act", "If anyone is in danger now", para(`Call **${c.number || "the emergency services"}**.`, 0), { keep: true }),
  ];
  const group = (title: string, lines: string[]): Content[] => (lines.length > 0 ? [label(title), stepList(lines)] : []);
  content.push(
    twoColumns(
      [
        ...group("If there is a fire inside", steps(["evacuate.during.3", "evacuate.during.4"], c.used)),
        ...group("If you are told to leave", steps(["evacuate.during.1", "evacuate.during.5"], c.used)),
        ...group("When you are safe", steps(["evacuate.after.4"], c.used)),
      ],
      [
        ...group(
          "If the emergency is outside",
          steps(["shelter-at-home.during.1", "shelter-at-home.during.2", "shelter-at-home.during.3", "shelter-at-home.during.4"], c.used),
        ),
      ],
    ),
  );
  const near = c.answers.meetingPoints.filter((point) => point.role === "near");
  const away = c.answers.meetingPoints.filter((point) => point.role === "away");
  const named = (ids: typeof near) => ids.map((point) => c.markers.find((marker) => marker.id === point.markerId)?.name).filter(Boolean);
  const lines: string[] = [];
  if (named(near).length > 0) lines.push(`**Meet near home at:** ${named(near).join(", then ")}.`);
  if (named(away).length > 0) lines.push(`**Meet outside the area at:** ${named(away).join(", then ")}.`);
  if (c.comms?.plan.checkIns.trim()) lines.push(`**Check in:** ${c.comms.plan.checkIns.trim()}.`);
  const firstContact = c.emergencyContacts[0];
  if (firstContact)
    lines.push(`**Tell:** ${firstContact.displayName}${firstContact.phones[0] ? `, ${firstContact.phones[0].value}` : ""}.`);
  if (lines.length > 0) content.push(callout("know", "Our own plan", bullets(lines), { keep: true }));
  else
    content.push(
      callout(
        "warn",
        "Our own plan is not written yet",
        para(
          "No meeting point or contact was given in the questions. Add them, and make the book again, so this page says where to go and who to tell.",
          0,
        ),
      ),
    );
  content.push(...ukWordsNote(c.country, c.number));
  c.summary["first-minutes"] = [`Emergency number ${c.number}`, ...lines.map((line) => line.replace(/\*\*/g, ""))];
  return { subtitle: "What to do at once. Keep this page where everyone can find it.", content };
}
