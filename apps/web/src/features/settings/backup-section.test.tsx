/**
 * The Backup section of Settings as a whole: what it shows while the server has not answered, when there is
 * nothing yet to show, when the server cannot be asked, and that a backup chosen to restore is sent only after
 * the dialog's own button is pressed. The passphrase is in backup-protection.test.tsx, the notice after a
 * download in backup-download.test.tsx, and stored backups in automatic-backups.test.tsx.
 */
import type { BackupRight, BackupStatus } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackupSection } from "./backup-section";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), message: vi.fn() }) }));

const local: BackupRight = { allowed: true, reason: "local", option: "OUTPOST_ALLOW_REMOTE_ERASE" };
const remote: BackupRight = { allowed: false, reason: "remote", option: "OUTPOST_ALLOW_REMOTE_ERASE" };

/** A server with no backup saved, no restore waiting and nothing left from an earlier restore. */
const nothingYet: BackupStatus = {
  lastDownload: null,
  restorePending: false,
  previousData: [],
  supervised: false,
  right: local,
  protection: { on: false, setAt: null, right: { allowed: true, reason: "local" } },
};

interface Sent {
  call: string;
  body?: unknown;
  headers: Record<string, string>;
}
let requests: Sent[] = [];

/**
 * A stand-in for the server. `status` is asked each time the section asks, so a test can change what it says;
 * it may throw to fail the request, or return a promise that never ends.
 */
function serve(options: {
  status: () => BackupStatus | Promise<BackupStatus>;
  restore?: { status: number; body: unknown };
  cancel?: { status: number; body: unknown };
}) {
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://outpost.test");
      const method = init?.method ?? "GET";
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (method !== "GET")
        requests.push({ call: `${method} ${url.pathname}`, body: init?.body, headers: (init?.headers ?? {}) as Record<string, string> });
      if (url.pathname === "/api/backup/status") {
        try {
          return json(await options.status());
        } catch (error) {
          return json({ error: { code: "internal", message: (error as Error).message } }, 500);
        }
      }
      if (url.pathname === "/api/backup/restore" && method === "POST") {
        const answer = options.restore ?? {
          status: 200,
          body: { staged: true, createdAt: "2026-11-16T03:00:00.000Z", appVersion: "0.1.0", supervised: false },
        };
        return json(answer.body, answer.status);
      }
      if (url.pathname === "/api/backup/restore" && method === "DELETE")
        return json(options.cancel?.body ?? { ok: true }, options.cancel?.status ?? 200);
      if (url.pathname === "/api/access") return json({ access: { mode: "open", canChange: true } });
      return json({}, 404);
    }),
  );
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <BackupSection />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return screen.findByRole("region", { name: "Backup" });
}

const zip = () => new File([new Uint8Array([0x50, 0x4b, 3, 4, 20, 0, 0, 0, 8, 0])], "outpost-backup.zip", { type: "application/zip" });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(toast).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
});

describe("the Backup section while the server has not answered", () => {
  it("offers what needs no answer and claims nothing it has not been told", async () => {
    serve({ status: () => new Promise<BackupStatus>(() => {}) });
    const section = await show();
    // Saving and restoring are offered at once; what the answer decides is not said yet.
    expect(within(section).getByRole("link", { name: /Download backup/ })).toHaveAttribute("href", "/api/backup/download");
    expect(within(section).getByRole("button", { name: /Choose backup/ })).toBeEnabled();
    expect(section.querySelector("[aria-busy]")).not.toBeNull();
    expect(within(section).queryByText(/Last saved/)).not.toBeInTheDocument();
    expect(within(section).queryByText("A restore is waiting for a restart")).not.toBeInTheDocument();
    expect(within(section).queryByText(/Data from before earlier restores/)).not.toBeInTheDocument();
    expect(within(section).queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("the Backup section with nothing yet to show", () => {
  it("says no backup was saved, no restore is waiting and nothing is left over, by saying none of them", async () => {
    serve({ status: () => nothingYet });
    const section = await show();
    // The answer is in once the passphrase row says where it stands.
    expect(await within(section).findByRole("button", { name: "Set a passphrase" })).toBeVisible();
    expect(section.querySelector("[aria-busy]")).toBeNull();
    expect(within(section).getByText("One .zip file. Keep it somewhere other than this device.")).toBeVisible();
    expect(within(section).queryByText(/Last saved/)).not.toBeInTheDocument();
    expect(within(section).queryByText("A restore is waiting for a restart")).not.toBeInTheDocument();
    expect(within(section).queryByText(/Data from before earlier restores/)).not.toBeInTheDocument();
    expect(within(section).queryByText("Restoring is not offered on this device")).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("names the folders kept from earlier restores once there are some, with the way to delete them", async () => {
    serve({ status: () => ({ ...nothingYet, previousData: ["before-restore-2026-11-10", "before-restore-2026-11-12"] }) });
    const section = await show();
    const line = (await within(section).findByText(/Data from before earlier restores/)).closest("p")!;
    expect(line).toHaveTextContent("before-restore-2026-11-10, before-restore-2026-11-12");
    expect(within(line).getByRole("link", { name: "Leftovers" })).toHaveAttribute("href", expect.stringContaining("leftovers"));
  });
});

describe("the Backup section when the server cannot be asked", () => {
  it("says so in the server's words, still offers a backup, and shows the answer after Try again", async () => {
    let failing = true;
    serve({
      status: () => {
        if (failing) throw new Error("The database is busy.");
        return nothingYet;
      },
    });
    const section = await show();
    const alert = await within(section).findByRole("alert");
    expect(alert).toHaveTextContent("This could not be loaded");
    expect(alert).toHaveTextContent("The database is busy.");
    // A backup can still be saved: the link needs nothing from the answer that failed.
    expect(within(section).getByRole("link", { name: /Download backup/ })).toBeVisible();
    failing = false;
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await within(section).findByRole("button", { name: "Set a passphrase" })).toBeVisible();
    expect(within(section).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says why a backup was refused, sends it once, and lets the file go", async () => {
    serve({
      status: () => nothingYet,
      restore: { status: 400, body: { error: { code: "bad_request", message: "This file is not an Outpost backup." } } },
    });
    const section = await show();
    await userEvent.upload(await within(section).findByLabelText("Backup file"), zip());
    const dialog = await screen.findByRole("alertdialog", { name: "Restore from this backup?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Restore after restart" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("This file is not an Outpost backup."));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(requests.map((request) => request.call)).toEqual(["POST /api/backup/restore"]);
    expect(toast.success).not.toHaveBeenCalled();
    expect(within(section).queryByText("A restore is waiting for a restart")).not.toBeInTheDocument();
  });
});

describe("restoring from a backup file", () => {
  it("sends nothing when the file is chosen: it asks first, naming the file and what restoring does", async () => {
    serve({ status: () => nothingYet });
    const section = await show();
    await userEvent.upload(await within(section).findByLabelText("Backup file"), zip());
    const dialog = await screen.findByRole("alertdialog", { name: "Restore from this backup?" });
    expect(dialog).toHaveTextContent("outpost-backup.zip is sent to Outpost and checked first.");
    const said = within(dialog).getByRole("list", { name: "What restoring does" });
    expect(
      within(said)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.split(":")[0]),
    ).toEqual(["Replaced", "Not touched", "When", "To cancel"]);
    expect(requests).toEqual([]);
    // Cancel closes it with nothing sent, and the same file can be chosen again.
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(requests).toEqual([]);
    await userEvent.upload(within(section).getByLabelText("Backup file"), zip());
    expect(await screen.findByRole("alertdialog", { name: "Restore from this backup?" })).toBeVisible();
    expect(requests).toEqual([]);
  });

  it("sends the file once the dialog's button is pressed, then says a restore is waiting and lets it be cancelled", async () => {
    let status = nothingYet;
    serve({ status: () => status });
    const section = await show();
    const file = zip();
    await userEvent.upload(await within(section).findByLabelText("Backup file"), file);
    const dialog = await screen.findByRole("alertdialog", { name: "Restore from this backup?" });
    // The server holds the backup from here on, and says so when it is asked again.
    status = { ...nothingYet, restorePending: true };
    await userEvent.click(within(dialog).getByRole("button", { name: "Restore after restart" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      call: "POST /api/backup/restore",
      headers: { "X-Outpost-Request": "1", "Content-Type": "application/zip" },
    });
    expect(requests[0]!.body).toBe(file);
    expect(requests[0]!.headers).not.toHaveProperty("X-Outpost-Backup-Passphrase");
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringMatching(/has been checked\. Stop Outpost and start it again to switch to it\.$/),
    );

    expect(await within(section).findByText("A restore is waiting for a restart")).toBeVisible();
    expect(section).toHaveTextContent("The backup has been checked. Stop Outpost and start it again to switch to it.");
    // Not started by Outpost's own launcher, so there is nothing here to restart it with.
    expect(within(section).queryByRole("button", { name: "Restart now" })).not.toBeInTheDocument();
    status = nothingYet;
    await userEvent.click(within(section).getByRole("button", { name: "Cancel restore" }));
    await waitFor(() => expect(within(section).queryByText("A restore is waiting for a restart")).not.toBeInTheDocument());
    expect(requests.map((request) => request.call)).toEqual(["POST /api/backup/restore", "DELETE /api/backup/restore"]);
  });

  it("says why a waiting restore could not be cancelled, and still says it is waiting", async () => {
    serve({
      status: () => ({ ...nothingYet, restorePending: true }),
      cancel: { status: 500, body: { error: { code: "internal", message: "The staged backup could not be removed." } } },
    });
    const section = await show();
    await userEvent.click(await within(section).findByRole("button", { name: "Cancel restore" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("The staged backup could not be removed."));
    expect(within(section).getByText("A restore is waiting for a restart")).toBeVisible();
  });

  it("offers the restart only where Outpost can start itself again", async () => {
    serve({ status: () => ({ ...nothingYet, restorePending: true, supervised: true }) });
    const section = await show();
    expect(await within(section).findByText("A restore is waiting for a restart")).toBeVisible();
    expect(section).toHaveTextContent("The backup has been checked. Restart Outpost to switch to it.");
    expect(within(section).getByRole("button", { name: "Restart now" })).toBeEnabled();
    expect(within(section).getByRole("button", { name: "Cancel restore" })).toBeEnabled();
    expect(requests).toEqual([]);
  });

  it("is not offered on a device that may not restore, which is told why and where it can be done", async () => {
    serve({ status: () => ({ ...nothingYet, right: remote, restorePending: true, supervised: true }) });
    const section = await show();
    expect(await within(section).findByText("Restoring is not offered on this device")).toBeVisible();
    expect(within(section).queryByRole("button", { name: /Choose backup/ })).not.toBeInTheDocument();
    expect(within(section).queryByLabelText("Backup file")).not.toBeInTheDocument();
    expect(section).toHaveTextContent("OUTPOST_ALLOW_REMOTE_ERASE=true");
    // A restore someone staged at the computer can be cancelled from here, not restarted into.
    expect(within(section).getByRole("button", { name: "Cancel restore" })).toBeEnabled();
    expect(within(section).queryByRole("button", { name: "Restart now" })).not.toBeInTheDocument();
  });
});
