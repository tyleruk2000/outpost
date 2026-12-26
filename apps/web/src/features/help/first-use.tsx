/**
 * A line offering a guide's quick start, on the screens it is about, until it is read or
 * put away on this device. For the household members who did not set Outpost up and meet
 * a screen for the first time.
 */
import { BookOpen, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { guidePath } from "./guides";

const storeKey = (slug: string) => `outpost.firstUse.${slug}`;

function seen(slug: string): boolean {
  try {
    return localStorage.getItem(storeKey(slug)) === "done";
  } catch {
    return false;
  }
}

function setSeen(slug: string): void {
  try {
    localStorage.setItem(storeKey(slug), "done");
  } catch {
    // Without storage it is offered again next time, which does no harm.
  }
}

export function FirstUseGuide({ slug, words, className }: { slug: string; words: string; className?: string }) {
  const [hidden, setHidden] = useState(() => seen(slug));
  if (hidden) return null;
  const done = () => {
    setSeen(slug);
    setHidden(true);
  };
  // Where the line is narrow for its text (the largest text on a 320 px phone), the icon and the close button
  // stand in its top corners and the words run round them and under them: beside both they had a word or two a
  // line. The button keeps its place after the words for the keyboard; a space the same size, floated, holds its
  // corner in the text.
  return (
    <aside
      aria-label="Quick start"
      className={cn("@container/first-use relative rounded-control border border-border bg-surface text-small", className)}
    >
      <div className="flex items-start gap-3 px-3 py-2.5 @max-[17rem]/first-use:block">
        <BookOpen
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-ink-muted @max-[17rem]/first-use:float-left @max-[17rem]/first-use:mr-2"
          strokeWidth={1.6}
        />
        <span
          aria-hidden
          className="hidden size-7 max-md:size-11 md:pointer-coarse:size-11 @max-[17rem]/first-use:float-right @max-[17rem]/first-use:-mt-1 @max-[17rem]/first-use:-mr-1 @max-[17rem]/first-use:ml-2 @max-[17rem]/first-use:block"
        />
        <p className="min-w-0 flex-1 text-ink">
          {words}{" "}
          <Link
            to={guidePath(slug)}
            onClick={done}
            className="font-medium text-primary underline decoration-1 underline-offset-2 hover:decoration-2"
          >
            Read the quick start
          </Link>
        </p>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Put the quick start away"
          className="-my-1 -mr-1 shrink-0 @max-[17rem]/first-use:absolute @max-[17rem]/first-use:top-1.5 @max-[17rem]/first-use:right-2 @max-[17rem]/first-use:m-0"
          onClick={done}
        >
          <X />
        </Button>
      </div>
    </aside>
  );
}
