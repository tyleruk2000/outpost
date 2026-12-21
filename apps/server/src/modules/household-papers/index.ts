/**
 * Each household's papers, under Preparedness: medical sheets (medical.ts), the
 * communication plan, "Keeping in touch" (comms.ts), the record of the household
 * binder last made (binder.ts), and the household book's answers and the record of the
 * last book made (book.ts), with what the book reads round home (facts.ts). Grab cards and the binder itself are made in the
 * browser from these and from what other modules already answer. Every route is for the
 * current household (docs/development/households.md).
 *
 * All of it is the person's own: counted and erased with the rest by modules/manage,
 * counted in the database's figures, and in every backup. See docs/household-papers.md.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import type { Kept } from "../../core/personal.ts";
import { forCurrentHousehold } from "../households/opened-for.ts";
import { type BinderService, createBinderService } from "./binder.ts";
import { type BookService, bookMadeSchema, bookSchema, createBookService } from "./book.ts";
import { type CommsService, commsSchema, createCommsService } from "./comms.ts";
import { createBookFacts } from "./facts.ts";
import { createFingerprints } from "./fingerprints.ts";
import { createMedicalService, type MedicalService, sheetSchema } from "./medical.ts";
import { registerMedicalScrub } from "./medical-scrub.ts";

export interface HouseholdPapersService {
  medical: MedicalService;
  comms: CommsService;
  binder: BinderService;
  book: BookService;
  kept: Kept<number>;
}

declare module "../../core/context.ts" {
  interface Services {
    householdPapers: HouseholdPapersService;
  }
}

const idParams = z.object({ id: z.string().min(1).max(64) });

export async function registerHouseholdPapers(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const changed = () => ctx.events.publish({ type: "household-papers.changed" });
  const medical = createMedicalService(ctx, changed);
  registerMedicalScrub(ctx);
  const comms = createCommsService(ctx, changed);
  const fingerprints = createFingerprints(ctx);
  const binder = createBinderService(ctx, { medical: medical.changedAt, comms: comms.changedAt }, fingerprints, changed);
  const book = createBookService(
    ctx,
    fingerprints,
    () => ctx.events.publish({ type: "household-book.changed" }),
    () => binder.status(),
  );
  const bookFacts = createBookFacts(ctx);
  const service: HouseholdPapersService = {
    medical,
    comms,
    binder,
    book,
    kept: {
      count: () => medical.count() + comms.count() + binder.count() + book.count(),
      eraseAll: () => medical.eraseAll() + comms.eraseAll() + binder.eraseAll() + book.eraseAll(),
    },
  };
  ctx.services.householdPapers = service;
  // Medical sheets, the communication plan, the book and the record of the binder last made: all of it goes with
  // "erase everything", a household's one-row papers with its household. (Its medical sheets go by the People
  // list's rules, which households.remove keeps to itself.)
  ctx.personal.register({
    key: "household-papers",
    count: () => ({ householdPapers: service.kept.count() }),
    eraseAll: () => ({ householdPapers: service.kept.eraseAll() }),
    household: { singletons: ["comms_plans", "household_book", "household_binder"], events: ["household-papers.changed"] },
  });

  const id = (request: { params: unknown }) => idParams.parse(request.params).id;

  // The current household's sheets: its people's, and its own for nobody in particular. A
  // phone bringing its kept copy of one household's sheets up to date names that household.
  app.get("/api/medical-sheets", async (request) => {
    const { household: asked } = z.object({ household: z.string().max(64).optional() }).parse(request.query);
    const household = asked === undefined ? ctx.services.households.current() : ctx.services.households.get(asked);
    return {
      sheets: medical.list(household.id),
      inSearch: ctx.services.settings.get("medical.inSearch"),
      inTools: ctx.services.settings.get("tools.medical"),
      household: { id: household.id, name: household.name, several: ctx.services.households.list().length > 1 },
    };
  });
  // A household's papers are changed only for the household the screen was opened for (households/opened-for.ts).
  const write = (request: { body?: unknown; query?: unknown }) => forCurrentHousehold(ctx, request);

  // A sheet for nobody in particular is kept with the current household. A sheet's own
  // changes (PUT, DELETE) are of that sheet by its id, wherever it is kept.
  app.post("/api/medical-sheets", async (request) => ({ sheet: medical.create(sheetSchema.parse(write(request))) }));
  app.get("/api/medical-sheets/:id", async (request) => ({ sheet: medical.get(id(request)) }));
  app.put("/api/medical-sheets/:id", async (request) => {
    const sheet = medical.update(id(request), sheetSchema.parse(request.body));
    // Said, not implied: after an encrypting save, freed space may still be being erased (a job), or the log not yet emptied.
    return { sheet, erasing: sheet.encrypted && ctx.services.search.erasePending() };
  });
  app.delete("/api/medical-sheets/:id", async (request) => {
    medical.remove(id(request));
    return { ok: true };
  });

  app.get("/api/keeping-in-touch", async () => comms.get());
  app.put("/api/keeping-in-touch", async (request) => comms.save(commsSchema.parse(write(request))));

  // The binder last made, read only: the book's stand-in until a household makes its first book (binder.ts).
  app.get("/api/household-binder", async () => binder.status());

  app.get("/api/household-book", async () => book.get());
  app.put("/api/household-book", async (request) => book.save(bookSchema.parse(write(request))));
  /** What the book reads round home, for the answers as saved: read from what is held, nothing fetched. */
  app.get("/api/household-book/facts", async () => bookFacts(book.answers()));
  /** Said by the browser once it has made the book: a press, never a GET. */
  app.post("/api/household-book/made", async (request) => book.made(bookMadeSchema.parse(write(request))));
}
