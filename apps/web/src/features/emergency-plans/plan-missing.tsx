/** What a plan's screens say when the plan is not there: deleted, or an old link or bookmark. */
import { Link } from "react-router";
import { Page, PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";

/** The plan asked for does not exist (any more): trying again cannot help. */
export function planMissing(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

export function PlanMissing() {
  return (
    <Page width="reading">
      <PageHeader back={{ to: "/prepare/plans", label: "Emergency plans" }} title="This plan is not here any more" />
      <p className="max-w-[60ch] text-body text-ink-muted">
        It may have been deleted, or the address may be mistyped. The plans that are still here are listed in Emergency plans.
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Button asChild variant="primary">
          <Link to="/prepare/plans">All emergency plans</Link>
        </Button>
      </div>
    </Page>
  );
}
