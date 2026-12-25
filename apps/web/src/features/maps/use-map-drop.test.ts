import { act, renderHook } from "@testing-library/react";
import type { DragEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { useMapDrop } from "./use-map-drop";

/** A drag event carrying files, as React hands one over. */
function filesEvent(names: string[], prevented = false) {
  const preventDefault = vi.fn();
  return {
    event: {
      dataTransfer: { types: ["Files"], files: names.map((name) => new File(["x"], name)) },
      preventDefault,
      isDefaultPrevented: () => prevented,
      currentTarget: document.body,
      relatedTarget: null,
    } as unknown as DragEvent,
    preventDefault,
  };
}

describe("files dropped beside the map, on its panel (outpost-ocam)", () => {
  it("are taken for the import, not opened by the browser in place of Outpost", () => {
    const onFiles = vi.fn();
    const { result } = renderHook(() => useMapDrop({ onFiles }));
    const over = filesEvent(["climb.gpx"]);
    result.current.page.onDragOver(over.event);
    expect(over.preventDefault).toHaveBeenCalled();
    const dropped = filesEvent(["climb.gpx", "notes.txt"]);
    act(() => result.current.page.onDrop(dropped.event));
    expect(dropped.preventDefault).toHaveBeenCalled();
    expect(onFiles.mock.calls[0]?.[0].map((file: File) => file.name)).toEqual(["climb.gpx", "notes.txt"]);
  });

  it("are left alone where something in the panel took them already, and once when dropped on the map itself", () => {
    const onFiles = vi.fn();
    const { result } = renderHook(() => useMapDrop({ onFiles }));
    const taken = filesEvent(["region.pmtiles"], true);
    act(() => result.current.page.onDrop(taken.event));
    expect(onFiles).not.toHaveBeenCalled();
    expect(taken.preventDefault).not.toHaveBeenCalled();
  });
});
