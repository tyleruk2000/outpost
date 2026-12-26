/** The bar over an encrypted page: where it is, whether it is saved, the favourite star and the page's menu. */
import type { NoteDetail } from "@outpost/shared";
import { Ellipsis, LockKeyholeOpen, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import type { Open } from "./encrypted-state";
import { Breadcrumbs, SaveState } from "./note-top-bar";
import type { useNoteActions } from "./notes-data";
import { PageMenuItems } from "./page-bits";
import type { usePageSaver } from "./use-page-saver";

export function EncryptedTopBar({
  note,
  textStatus,
  status,
  actions,
  open,
  setMoving,
  setRemoving,
}: {
  note: NoteDetail;
  /** How the saving of the text stands, in words; null when there is nothing to say of it. */
  textStatus: string | null;
  status: ReturnType<typeof usePageSaver>["status"];
  actions: ReturnType<typeof useNoteActions>;
  open: Open | null;
  setMoving: (moving: boolean) => void;
  setRemoving: (removing: boolean) => void;
}) {
  return (
    // As the plain page's bar: with large text on a phone what follows the way back goes on to a second line.
    <div className="sticky top-0 z-(--z-sticky) flex min-h-12 flex-wrap items-center gap-x-2 bg-page px-5 max-md:top-13 md:px-6">
      <Breadcrumbs note={note} />
      {textStatus ? (
        <p role="status" aria-live="polite" className="shrink-0 text-small text-ink-muted">
          {textStatus}
        </p>
      ) : (
        <SaveState status={status} />
      )}
      <div className="-mr-2 ml-auto flex shrink-0 items-center">
        <Tooltip label={note.isFavorite ? "Remove from favourites" : "Add to favourites"}>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Favourite"
            aria-pressed={note.isFavorite}
            onClick={() => void actions.setFavorite(note, !note.isFavorite)}
            className={cn(note.isFavorite && "text-lamp hover:text-lamp")}
          >
            <Star fill={note.isFavorite ? "currentColor" : "none"} />
          </Button>
        </Tooltip>
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Page actions">
              <Ellipsis />
            </Button>
          </MenuTrigger>
          <MenuContent>
            <PageMenuItems
              page={note}
              isFavorite={note.isFavorite}
              actions={actions}
              onMove={() => setMoving(true)}
              openId={note.id}
              favourite={false}
            >
              {open ? (
                <MenuItem onSelect={() => setRemoving(true)}>
                  <LockKeyholeOpen /> Remove encryption…
                </MenuItem>
              ) : null}
            </PageMenuItems>
          </MenuContent>
        </Menu>
      </div>
    </div>
  );
}
