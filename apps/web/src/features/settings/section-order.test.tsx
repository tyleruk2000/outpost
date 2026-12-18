import { act, render, screen } from "@testing-library/react";
import { type ReactNode, StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Skeleton, useStillLoading } from "@/components/ui/misc";
import { SettingsSection } from "./parts";
import { PATIENCE_MS, SectionOrderContext, useSectionOrder } from "./section-order";

/** As the Settings screen does: the order provided to its sections, and a word at the foot while any waits. */
function Sections({ children }: { children: ReactNode }) {
  const { order, waiting } = useSectionOrder();
  return (
    <SectionOrderContext.Provider value={order}>
      {children}
      {waiting ? <p>More to come</p> : null}
    </SectionOrderContext.Provider>
  );
}

/** A part with no skeleton: nothing is drawn for it until its answer is in. */
function Late({ loading }: { loading: boolean }) {
  useStillLoading(loading);
  return loading ? null : <p>Address for phones</p>;
}

/** By its heading, whether or not it is drawn yet. */
const section = (title: string) => screen.getByText(title, { selector: "h2" }).closest("section") as HTMLElement;
const three = (second: ReactNode, props: { loading?: boolean } = {}) => (
  <Sections>
    <SettingsSection id="one" title="One">
      <p>Settled from the start</p>
    </SettingsSection>
    <SettingsSection id="two" title="Two" {...props}>
      {second}
    </SettingsSection>
    <SettingsSection id="three" title="Three">
      <p>Asks for nothing</p>
    </SettingsSection>
  </Sections>
);

describe("the sections of Settings, drawn from the top down", () => {
  afterEach(() => vi.useRealTimers());

  it("draws a section that is loading, and keeps those below it out of sight until it has filled in", () => {
    const { rerender } = render(three(<Skeleton />));
    expect(section("One")).toBeVisible();
    expect(section("Two")).toBeVisible();
    expect(section("Three")).not.toBeVisible();
    expect(screen.getByText("More to come")).toBeInTheDocument();

    rerender(three(<p>Filled in</p>));
    expect(section("Three")).toBeVisible();
    expect(screen.queryByText("More to come")).not.toBeInTheDocument();
  });

  it("goes on waiting when a section fills in and something else inside it starts to load", () => {
    const { rerender } = render(three(<Skeleton />));
    rerender(
      three(
        <div>
          <p>Backups on the drive</p>
          <Skeleton />
        </div>,
      ),
    );
    expect(section("Three")).not.toBeVisible();
    rerender(three(<p>Backups on the drive: none</p>));
    expect(section("Three")).toBeVisible();
  });

  it("waits for a part that draws nothing while it loads", () => {
    const { rerender } = render(three(<Late loading />));
    expect(section("Three")).not.toBeVisible();
    rerender(three(<Late loading={false} />));
    expect(section("Three")).toBeVisible();
  });

  it("waits for what the section itself says is loading", () => {
    const { rerender } = render(three(<p>The last export comes under this</p>, { loading: true }));
    expect(section("Three")).not.toBeVisible();
    rerender(three(<p>The last export comes under this</p>, { loading: false }));
    expect(section("Three")).toBeVisible();
  });

  it("leaves a section on the page once it has been drawn, whatever loads above it afterwards", () => {
    const { rerender } = render(three(<p>Filled in</p>));
    expect(section("Three")).toBeVisible();
    // A person pressed Try again in the section above: it is their place, and what is below stays.
    rerender(three(<Skeleton />));
    expect(section("Three")).toBeVisible();
  });

  it("stops waiting for a section that has not filled in after a few seconds", () => {
    vi.useFakeTimers();
    render(three(<Skeleton />));
    act(() => void vi.advanceTimersByTime(PATIENCE_MS - 1));
    expect(section("Three")).not.toBeVisible();
    act(() => void vi.advanceTimersByTime(1));
    expect(section("Three")).toBeVisible();
    expect(section("Two")).toBeVisible();
  });

  it("goes by where the sections are in the page, not by which was drawn first", () => {
    const page = (first: boolean, loading: boolean) => (
      <Sections>
        {first ? (
          <SettingsSection id="one" title="One">
            {loading ? <Skeleton /> : <p>Filled in</p>}
          </SettingsSection>
        ) : null}
        <SettingsSection id="two" title="Two">
          <p>Asks for nothing</p>
        </SettingsSection>
        <SettingsSection id="three" title="Three">
          <p>Asks for nothing</p>
        </SettingsSection>
      </Sections>
    );
    // The settings could not be fetched at first, so only the sections that do not need them were there.
    const { rerender } = render(page(false, false));
    expect(section("Three")).toBeVisible();
    rerender(page(true, true));
    expect(section("One")).toBeVisible();
    expect(screen.queryByText("More to come")).not.toBeInTheDocument();
  });

  it("works when every effect runs twice, as in development", () => {
    const { rerender } = render(<StrictMode>{three(<Skeleton />)}</StrictMode>);
    expect(section("Two")).toBeVisible();
    expect(section("Three")).not.toBeVisible();
    rerender(<StrictMode>{three(<p>Filled in</p>)}</StrictMode>);
    expect(section("Three")).toBeVisible();
  });

  it("forgets a section that has gone, so that nothing waits for it", () => {
    const { rerender } = render(three(<Skeleton />));
    rerender(
      <Sections>
        <SettingsSection id="one" title="One">
          <p>Settled from the start</p>
        </SettingsSection>
        <SettingsSection id="three" title="Three">
          <p>Asks for nothing</p>
        </SettingsSection>
      </Sections>,
    );
    expect(section("Three")).toBeVisible();
    expect(screen.queryByText("More to come")).not.toBeInTheDocument();
  });

  it("shows a section drawn on its own, outside the Settings screen", () => {
    render(
      <SettingsSection id="alone" title="Alone">
        <Skeleton />
      </SettingsSection>,
    );
    expect(section("Alone")).toBeVisible();
  });
});
