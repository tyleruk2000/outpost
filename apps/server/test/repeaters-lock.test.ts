/**
 * The lock that keeps one list of repeaters brought in, or every duplicate merged, at a time (repeaters/lock.ts),
 * on its own.
 */
import { describe, expect, it } from "vitest";
import { AppError } from "../src/core/errors.ts";
import { createImportLock } from "../src/modules/repeaters/lock.ts";

describe("the repeaters' import lock", () => {
  it("is taken once, refuses a second taker with its message, and can be taken again once let go", () => {
    const lock = createImportLock();
    expect(lock.held).toBe(false);
    lock.take("first");
    expect(lock.held).toBe(true);
    let refused: unknown;
    try {
      lock.take("Another list is being brought in.");
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(AppError);
    expect((refused as AppError).code).toBe("conflict");
    expect((refused as AppError).message).toBe("Another list is being brought in.");
    expect(lock.held).toBe(true);
    lock.release();
    expect(lock.held).toBe(false);
    lock.take("again");
    expect(lock.held).toBe(true);
  });
});
