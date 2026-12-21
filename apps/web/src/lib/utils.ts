import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import { formatTimeOfDay } from "./clock";
import { appLocale } from "./region";

/**
 * tailwind-merge has to be told about the project's own scale names. Without this it
 * takes `text-small` for a colour and drops it whenever a real colour such as
 * `text-ink` appears in the same class list.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["micro", "small", "body", "lead", "heading", "title", "display"],
      radius: ["control", "panel"],
      shadow: ["float", "dialog"],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

// ── Dates ───────────────────────────────────────────────────────────────────
//
// The one place a date becomes words. Every screen and every printed document writes a
// date through these, in English as the device's region writes it (`region.ts`), so a
// page never shows "21 Nov 2026" beside "Nov 21, 2026". A time of day is `formatTimeOfDay`
// (`clock.ts`), which follows the 12- or 24-hour choice.

const DATE_STYLES = {
  short: { day: "numeric", month: "short", year: "numeric" },
  long: { day: "numeric", month: "long", year: "numeric" },
  dayMonth: { day: "numeric", month: "short" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export interface DateWordsOptions {
  /** Write the date it is at Greenwich, not on this device: for a day kept as a date with no time ("2026-11-21"), and for anything worked out in UTC. */
  utc?: boolean;
}

const dateFormats = new Map<string, Intl.DateTimeFormat>();
function dateWords(style: keyof typeof DATE_STYLES, at: number | Date, options: DateWordsOptions): string {
  const key = `${appLocale()} ${style} ${options.utc ? "utc" : "device"}`;
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(appLocale(), { ...DATE_STYLES[style], ...(options.utc ? { timeZone: "UTC" } : {}) });
    dateFormats.set(key, format);
  }
  return format.format(at);
}

/** "21 Nov 2026", or "Nov 21, 2026" on a device set to the United States. */
export const formatShortDate = (at: number | Date, options: DateWordsOptions = {}): string => dateWords("short", at, options);
/** "21 November 2026", or "November 21, 2026" on a device set to the United States. */
export const formatLongDate = (at: number | Date, options: DateWordsOptions = {}): string => dateWords("long", at, options);
/** "21 Nov", or "Nov 21" on a device set to the United States: a day of this year, or one whose year is said beside it. */
export const formatDayMonth = (at: number | Date, options: DateWordsOptions = {}): string => dateWords("dayMonth", at, options);

/** "3 minutes ago", "yesterday", or a date once it is more than a week old. */
export function timeAgo(timestamp: number | null | undefined): string {
  if (!timestamp) return "never";
  const seconds = Math.round((timestamp - Date.now()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return "just now";
  if (abs < 3600) return relative.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return relative.format(Math.round(seconds / 3600), "hour");
  if (abs < 7 * 86400) return relative.format(Math.round(seconds / 86400), "day");
  return formatShortDate(timestamp);
}

/** `formatShortDate` on this device's day: the date most screens show. */
export const formatDate = (timestamp: number) => formatShortDate(timestamp);
/** "17 Nov 2026, 14:32", or "17 Nov 2026, 2:32 pm" where the 12-hour clock is in use (see `clock.ts`). */
export const formatDateTime = (timestamp: number) => `${formatShortDate(timestamp)}, ${formatTimeOfDay(timestamp)}`;

// Numbers keep the full stop for the decimal point and the comma between thousands on every
// device: many figures are written by code that cannot localise them (a frequency, a grid
// reference), and one screen must not show "1.234,5" beside "2.5".
const numberFormat = new Intl.NumberFormat("en-GB");
export const formatNumber = (value: number) => numberFormat.format(value);

/** "1 page" / "3 pages". */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${formatNumber(count)} ${count === 1 ? singular : pluralForm}`;
}

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const modKey = isMac ? "⌘" : "Ctrl";

/**
 * An identifier made in the browser, as 32 hexadecimal characters.
 *
 * Not the browser's own `randomUUID`: browsers offer that only on a secure page (https, or the
 * computer itself), and Outpost is mostly used at a plain http address on a home
 * network, where calling it throws and the button that needed an identifier appears to
 * do nothing. `crypto.getRandomValues` is offered everywhere.
 */
export function localId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") crypto.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The host of an address, for showing: "example.org", "localhost:11434". The address as
 * typed when it cannot be read or names no host. A leading "www." is left off, because
 * this names a site to a person; with `exact` it is kept, for a line that says which
 * host Outpost asks or asked (a person may have to allow exactly that name).
 */
export function hostOf(address: string, options: { exact?: boolean } = {}): string {
  try {
    const host = new URL(address).host;
    return (options.exact ? host : host.replace(/^www\./, "")) || address;
  } catch {
    return address;
  }
}

/**
 * Whether a key pressed here belongs to what has focus, not to a screen's shortcuts: a
 * field being typed in or chosen from, or an open menu, list or dialog, whose letters
 * choose an item by its name ("g" then "s" in a menu must not leave the screen). With
 * `textOnly` only a field that text is typed into counts, for keys that must still work
 * from a button in a panel (the map's route drawing).
 */
export function isTypingTarget(target: EventTarget | null, options: { textOnly?: boolean } = {}): boolean {
  if (!(target instanceof Element)) return false;
  const editable = target instanceof HTMLElement && target.isContentEditable;
  if (options.textOnly) return editable || target.tagName === "INPUT" || target.tagName === "TEXTAREA";
  if (editable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return true;
  return target.closest('[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], [role="textbox"]') !== null;
}
