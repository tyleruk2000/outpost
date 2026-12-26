import { Link } from "react-router";
import { Button } from "@/components/ui/button";

/**
 * What a collection's screen says when the collection is not in the library: its own page, and the reader opened at
 * an address kept from before (a bookmark, a link in a page in Notes). The screen's main heading, with the way on.
 */
export function CollectionMissing() {
  return (
    <>
      <h1 className="font-title text-title text-ink">This collection is not in the library</h1>
      <p className="mt-2 text-ink-muted">
        It may have been removed. Everything installed is listed under Collections, and anything in the catalogue can be downloaded again
        from Explore.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button asChild variant="primary">
          <Link to="/library?tab=collections">See collections</Link>
        </Button>
        <Button asChild>
          <Link to="/explore">Open Explore</Link>
        </Button>
      </div>
    </>
  );
}
