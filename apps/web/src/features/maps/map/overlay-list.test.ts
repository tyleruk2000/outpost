/**
 * An overlay's halves are kept in step: each screen half and print half is written for a drawn half (the types see to
 * that), and here every half a feature declares is listed, every listed half's drawn half is listed, and each list
 * keeps the drawn list's order, which is the order of hooks, rows, cards and tick boxes.
 */
import { expect, test } from "vitest";
import { MAP_OVERLAYS } from "./overlay-list";
import { MAP_OVERLAY_PRINTS } from "./overlay-print-list";
import { MAP_OVERLAY_SCREENS } from "./overlay-screen-list";

const declared = (modules: Record<string, Record<string, unknown>>) =>
  Object.entries(modules).flatMap(([file, exports]) => Object.values(exports).map((entry) => ({ file, entry })));

test("every overlay half a feature declares is listed, beside a listed drawn half, in the drawn list's order", () => {
  const drawn = declared(import.meta.glob<Record<string, unknown>>("../../*/map-overlay.ts", { eager: true }));
  const screens = declared(import.meta.glob<Record<string, unknown>>("../../*/map-overlay-screen.tsx", { eager: true }));
  const prints = declared(import.meta.glob<Record<string, unknown>>("../../*/map-print.ts", { eager: true }));
  // The reading works at all.
  expect(drawn.length).toBeGreaterThan(0);
  expect(screens.length).toBeGreaterThan(0);
  expect(prints.length).toBeGreaterThan(0);
  for (const { file, entry } of drawn) expect(MAP_OVERLAYS, `${file} is not in overlay-list.ts`).toContain(entry);
  for (const { file, entry } of screens) expect(MAP_OVERLAY_SCREENS, `${file} is not in overlay-screen-list.ts`).toContain(entry);
  for (const { file, entry } of prints) expect(MAP_OVERLAY_PRINTS, `${file} is not in overlay-print-list.ts`).toContain(entry);
  const order = MAP_OVERLAYS.map((entry) => entry.id);
  for (const list of [MAP_OVERLAY_SCREENS, MAP_OVERLAY_PRINTS]) {
    for (const half of list) expect(MAP_OVERLAYS, `the drawn half of "${half.id}" is not listed`).toContain(half.overlay);
    const places = list.map((half) => order.indexOf(half.id));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(new Set(places).size).toBe(places.length);
  }
});
