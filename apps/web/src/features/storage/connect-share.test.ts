import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { heldBackText } from "./connect-share";

describe("what a held-back password is told", () => {
  it("says the wait is this user's when their own five tries are spent", () => {
    const error = new ApiError(403, "forbidden", "Too many wrong passwords for this user on this server. Try again in 60 seconds.", {
      reason: "wrong_password",
      retryAfterSeconds: 60,
    });
    expect(heldBackText(error, 42)).toBe("Too many wrong passwords for this user on this server. Try again in 42 seconds.");
  });

  it("says the wait is the server's, whatever the user name, when the server's eight are spent", () => {
    const error = new ApiError(
      403,
      "forbidden",
      "Too many wrong passwords on this server, whatever the user name. Try again in 592 seconds.",
      {
        reason: "wrong_password",
        retryAfterSeconds: 592,
        everyUser: true,
      },
    );
    expect(heldBackText(error, 592)).toBe("Too many wrong passwords on this server, whatever the user name. Try again in 10 minutes.");
    expect(heldBackText(error, 1)).toBe("Too many wrong passwords on this server, whatever the user name. Try again in 1 second.");
  });
});
