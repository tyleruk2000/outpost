/** What is asked of the Maps screen, kept between visits where it should be (outpost-1f3k). */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { STORAGE_KEYS } from "@/lib/map/view";
import { useAskState } from "./asks";

afterEach(() => localStorage.clear());

describe("the first-use card, put away", () => {
  it("stays put away on the next visit to Maps", () => {
    const first = renderHook(() => useAskState());
    expect(first.result.current.firstUseDismissed).toBe(false);
    act(() => first.result.current.setFirstUseDismissed(true));
    first.unmount();
    // Home, then Maps again: the screen is drawn anew.
    const again = renderHook(() => useAskState());
    expect(again.result.current.firstUseDismissed).toBe(true);
    expect(localStorage.getItem(STORAGE_KEYS.firstUseDismissed)).toBe("true");
  });
});
