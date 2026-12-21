/**
 * The API contract, checked by the compiler where a route reads a body or a query.
 *
 * The web app types what it sends with a type from `@outpost/shared`; the server reads it
 * with a zod schema. `Parsed<typeof schema, Wire>` is what the schema gives back, and it
 * compiles only when `Wire`, the shared type, is something the schema reads: a field the
 * shared type spells or types differently, or one the schema requires and the shared type
 * lacks, is an error here and not a 400 in front of a person.
 *
 *   const body: Parsed<typeof postBody, BoardPostInput> = postBody.parse(request.body);
 *
 * What a route answers is checked the plain way: annotate the handler's return with the
 * shared type, or end the object with `satisfies`.
 */
import type { z } from "zod";

export type Parsed<Schema extends z.ZodType, _Wire extends z.input<Schema>> = z.output<Schema>;
