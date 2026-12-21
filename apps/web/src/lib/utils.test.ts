import { afterEach, describe, expect, it, vi } from "vitest";
import { setClockChoice } from "./clock";
import { setDeviceRegion } from "./region";
import { cn, formatDate, formatDateTime, formatDayMonth, formatLongDate, formatShortDate, localId, plural } from "./utils";

describe("cn", () => {
  it("keeps a custom text size next to a text colour", () => {
    expect(cn("text-small text-ink")).toBe("text-small text-ink");
    expect(cn("text-small", "text-lead")).toBe("text-lead");
    expect(cn("text-ink", "text-danger")).toBe("text-danger");
  });

  it("merges the project's radius and shadow names", () => {
    expect(cn("rounded-control", "rounded-panel")).toBe("rounded-panel");
    expect(cn("shadow-float", "shadow-dialog")).toBe("shadow-dialog");
  });
});

describe("plural", () => {
  it("agrees with the count", () => {
    expect(plural(1, "document")).toBe("1 document");
    expect(plural(0, "document")).toBe("0 documents");
    expect(plural(1234, "entry", "entries")).toBe("1,234 entries");
  });
});

describe("localId", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("gives a different 32-character identifier each time", () => {
    const made = new Set(Array.from({ length: 200 }, () => localId()));
    expect(made.size).toBe(200);
    for (const id of made) expect(id).toMatch(/^[0-9a-f]{32}$/);
  });

  it("works on a page that is not secure, where the browser offers no randomUUID", () => {
    // What a phone sees at http://192.168.x.x: getRandomValues is there, randomUUID is not.
    vi.stubGlobal("crypto", { getRandomValues: <T extends ArrayBufferView<ArrayBuffer>>(bytes: T) => realCrypto.getRandomValues(bytes) });
    expect(localId()).toMatch(/^[0-9a-f]{32}$/);
    // And where there is no crypto at all, it still gives one.
    vi.stubGlobal("crypto", undefined);
    expect(localId()).toMatch(/^[0-9a-f]{32}$/);
  });
});

const realCrypto = globalThis.crypto;

describe("dates in words", () => {
  // Late on 21 November 2026 at Greenwich, as a number and as a Date.
  const at = Date.UTC(2026, 10, 21, 23, 30);
  afterEach(() => {
    setDeviceRegion("GB");
    setClockChoice("device");
  });

  it("writes a date short, long, and as a day and month, at Greenwich when asked", () => {
    expect(formatShortDate(at, { utc: true })).toBe("21 Nov 2026");
    expect(formatLongDate(at, { utc: true })).toBe("21 November 2026");
    expect(formatDayMonth(at, { utc: true })).toBe("21 Nov");
    expect(formatLongDate(new Date(at), { utc: true })).toBe("21 November 2026");
    // A day kept as a date with no time is that day wherever the device is.
    expect(formatLongDate(Date.parse("2026-01-01"), { utc: true })).toBe("1 January 2026");
    expect(formatShortDate(Date.parse("2026-12-31"), { utc: true })).toBe("31 Dec 2026");
  });

  it("writes the device's own day without it, as formatDate always has", () => {
    const here = new Date(2026, 10, 21, 12, 0);
    expect(formatShortDate(here)).toBe("21 Nov 2026");
    expect(formatLongDate(here)).toBe("21 November 2026");
    expect(formatDayMonth(here)).toBe("21 Nov");
    expect(formatDate(here.getTime())).toBe(formatShortDate(here));
    expect(formatDateTime(here.getTime())).toBe("21 Nov 2026, 12:00");
  });

  it("follows the device's region, also when it changes after the first date was written", () => {
    expect(formatLongDate(at, { utc: true })).toBe("21 November 2026");
    setDeviceRegion("US");
    expect(formatShortDate(at, { utc: true })).toBe("Nov 21, 2026");
    expect(formatLongDate(at, { utc: true })).toBe("November 21, 2026");
    expect(formatDayMonth(at, { utc: true })).toBe("Nov 21");
    setDeviceRegion("DE");
    expect(formatLongDate(at, { utc: true })).toBe("21 November 2026");
    setDeviceRegion("GB");
    expect(formatShortDate(at, { utc: true })).toBe("21 Nov 2026");
  });

  it("leaves the time of day to the clock that was chosen", () => {
    const here = new Date(2026, 10, 21, 14, 32).getTime();
    setClockChoice("12");
    expect(formatDateTime(here)).toBe("21 Nov 2026, 2:32 pm");
    setClockChoice("24");
    expect(formatDateTime(here)).toBe("21 Nov 2026, 14:32");
  });
});
