import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CardFace } from "./cards";
import { cardOf } from "./engine";
import { layoutFor } from "./layout";

describe("a card of the waste in draw three", () => {
  it("on a phone shows its rank with a small suit under it, inside the strip the next card leaves", () => {
    const layout = layoutFor(366); // a 390 px phone, less the felt's padding
    expect(layout.compact).toBe(true);
    const { container } = render(<CardFace card={cardOf(1, 10)} layout={layout} shown={layout.wasteOffset} />);
    const corner = container.querySelector<HTMLElement>("[data-strip-corner]")!;
    expect(corner).toHaveTextContent("10");
    // The suit is drawn as well as coloured, so colour is never the only sign of it.
    expect(corner.querySelector("svg")).not.toBeNull();
    expect(corner).toHaveClass("flex-col");
    expect(Number.parseFloat(corner.style.width)).toBeLessThanOrEqual(layout.wasteOffset);
  });

  it("is drawn as any other card where it is not under another", () => {
    const layout = layoutFor(366);
    const { container } = render(<CardFace card={cardOf(1, 10)} layout={layout} />);
    expect(container.querySelector("[data-strip-corner]")).toBeNull();
  });
});
