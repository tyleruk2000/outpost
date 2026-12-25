/** The reference layers' colours follow a switch between the light and dark themes, with no theme provider. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { layerColours, populationShades, useReadOnTheme } from "./symbols";

afterEach(() => {
  document.documentElement.removeAttribute("style");
  delete document.documentElement.dataset.theme;
});

it("reads the colours again when the app's theme changes", async () => {
  document.documentElement.style.setProperty("--chart-1", "#00919f");
  document.documentElement.dataset.theme = "light";
  const { result } = renderHook(() => ({ colours: useReadOnTheme(layerColours), shades: useReadOnTheme(populationShades) }));
  expect(result.current.colours.shelters).toBe("#00919f");
  const before = result.current.shades;

  await act(async () => {
    document.documentElement.style.setProperty("--chart-1", "#2fc4d2");
    document.documentElement.style.setProperty("--chart-seq-1", "#0b2a30");
    document.documentElement.dataset.theme = "dark";
  });
  expect(result.current.colours.shelters).toBe("#2fc4d2");
  expect(result.current.colours.food).toBe("#2fc4d2");
  expect(result.current.shades[0]).toBe("#0b2a30");
  expect(result.current.shades).not.toEqual(before);
});
