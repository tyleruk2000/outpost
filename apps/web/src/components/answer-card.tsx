/**
 * The one place in Outpost that is plainly the answer ("purify water": Tools: Water). The
 * server offers one only where the question leaves no doubt, never more. The search screen
 * shows it above the results and quick search above what the library holds; both show the
 * same thing, with the same words, from this.
 */
import type { SearchCard } from "@outpost/shared";
import { ClipboardList, MapPin, Wrench } from "lucide-react";

export const CARD_ICONS = { tool: Wrench, plan: ClipboardList, place: MapPin } as const;

/** What the card says to a screen reader, as a heading or a group's name. */
export const ANSWER_CARD_LABEL = "The answer in Outpost";

/** The card's icon, title and line on what it holds. `compact` for a row of quick search. */
export function AnswerCardContent({ card, compact = false }: { card: SearchCard; compact?: boolean }) {
  const Icon = CARD_ICONS[card.kind];
  return (
    <>
      <Icon aria-hidden className={compact ? "mt-0.5" : "mt-0.5 size-5 shrink-0 text-primary"} strokeWidth={1.6} />
      <span className="min-w-0 flex-1">
        <span
          className={
            compact
              ? "block truncate font-medium"
              : "block font-medium group-hover:underline group-hover:decoration-primary group-hover:underline-offset-4"
          }
        >
          {card.title}
        </span>
        <span className={compact ? "mt-0.5 line-clamp-1 text-micro text-ink-muted" : "mt-0.5 block text-small text-ink-muted"}>
          {card.about}
        </span>
      </span>
    </>
  );
}
