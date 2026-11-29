/**
 * A household write names its household (docs/development/households.md). One household
 * is current for the whole Outpost and any device may change it, so a screen opened on
 * Home can save after someone else has made Caravan current. Every route that writes
 * something of the current household's takes the household its screen read (`householdId`
 * in the body, or `?household=` on a DELETE or a POST with no body) and passes the request
 * here first: one opened for another household is refused with 409 and nothing is saved.
 */
import { HOUSEHOLD_WRITE_PARAM } from "@outpost/shared";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";

const openedForSchema = z.string().min(1).max(64).optional();

/**
 * Checks the household a write was opened for is current, and answers the request's body
 * without `householdId`, for the route's own (often strict) schema.
 */
export function forCurrentHousehold(ctx: AppContext, request: { body?: unknown; query?: unknown }): unknown {
  let body = request.body;
  let openedFor: unknown;
  if (body !== null && typeof body === "object" && !Array.isArray(body) && "householdId" in body) {
    const { householdId, ...rest } = body as Record<string, unknown>;
    openedFor = householdId;
    body = rest;
  }
  if (openedFor === undefined && request.query !== null && typeof request.query === "object") {
    openedFor = (request.query as Record<string, unknown>)[HOUSEHOLD_WRITE_PARAM];
  }
  ctx.services.households.expectCurrent(openedForSchema.parse(openedFor));
  return body;
}
