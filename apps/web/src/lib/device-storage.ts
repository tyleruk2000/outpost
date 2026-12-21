/**
 * What this device remembers: a choice, a switch left on, the last thing typed. Kept in
 * the browser's own storage, never sent to the server, so it belongs to the device and
 * not to the household. Storage can be missing or refused (a private window, blocked
 * site data, a full disk): every read then gives the fallback and every write does
 * nothing, and the screen works for this visit without it.
 *
 * Values are kept as JSON. What comes back is checked before it is used, since an older
 * version of the app, another tab or a person's own hand may have left anything there.
 *
 * Keys are `outpost.<feature>.<name>` ("outpost.maps.greyLine"). A key that has shipped
 * is never renamed: the choice kept under the old name would be lost. Every key is
 * listed in `stored-keys.test.ts`.
 */
import { useCallback, useState } from "react";

/** Says whether a value read back is one the caller can use. */
export type StoredGuard<T> = (value: unknown) => value is T;

export const isBoolean: StoredGuard<boolean> = (value): value is boolean => typeof value === "boolean";
export const isString: StoredGuard<string> = (value): value is string => typeof value === "string";

/** Reads a JSON value kept in this browser. Anything missing, malformed or refused gives the fallback. */
export function readStored<T>(key: string, isValid: StoredGuard<T>, fallback: T): T {
  try {
    const text = localStorage.getItem(key);
    if (text === null) return fallback;
    const value: unknown = JSON.parse(text);
    return isValid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function writeStored(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private windows may refuse storage; the choice then lasts for this visit only.
  }
}

/** State that is remembered in this browser. */
export function useStoredState<T>(key: string, isValid: StoredGuard<T>, fallback: T): [T, (next: T | ((current: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => readStored(key, isValid, fallback));
  const set = useCallback(
    (next: T | ((current: T) => T)) =>
      setValue((current) => {
        const resolved = typeof next === "function" ? (next as (current: T) => T)(current) : next;
        writeStored(key, resolved);
        return resolved;
      }),
    [key],
  );
  return [value, set];
}

/** A switch that is remembered in this browser: a map layer shown, a panel left open. Off until someone turns it on, unless told otherwise. */
export const useStoredFlag = (key: string, fallback = false) => useStoredState(key, isBoolean, fallback);
