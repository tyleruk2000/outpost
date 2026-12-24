import { describe, expect, it } from "vitest";
import { classifyNetworkError, networkSentence } from "../src/core/errors.ts";

/** An error with a Node or undici code, as they are thrown. */
function coded(message: string, code: string, name = "Error"): Error {
  const error = new Error(message) as Error & { code: string };
  error.code = code;
  error.name = name;
  return error;
}

/** fetch() wraps what went wrong: "fetch failed", with the real error as its cause. */
const fetchFailed = (cause: unknown) => new TypeError("fetch failed", { cause });

const OFFLINE =
  "The site could not be reached: this computer has no internet connection, or the site is down. Try again when it is connected.";
const NO_ANSWER = "The site did not answer. Check the internet connection and try again.";
const CUT = "The site stopped part-way: the connection was cut. Check the internet connection and try again.";
const CERTIFICATE =
  "The site could not be reached safely: its certificate was not accepted. It may have run out, or the date and time on this computer may be wrong. Check the clock, then try again.";

describe("networkSentence: the raw errors undici and Node throw, in words", () => {
  it.each([
    ["no such name (ENOTFOUND)", fetchFailed(coded("getaddrinfo ENOTFOUND example.org", "ENOTFOUND")), OFFLINE],
    ["name look-up failed for now (EAI_AGAIN)", fetchFailed(coded("getaddrinfo EAI_AGAIN example.org", "EAI_AGAIN")), OFFLINE],
    ["refused (ECONNREFUSED)", fetchFailed(coded("connect ECONNREFUSED 10.0.0.1:443", "ECONNREFUSED")), OFFLINE],
    ["no route (ENETUNREACH), unwrapped", coded("connect ENETUNREACH 10.0.0.1:443", "ENETUNREACH"), OFFLINE],
    ["connect timeout (UND_ERR_CONNECT_TIMEOUT)", fetchFailed(coded("Connect Timeout Error", "UND_ERR_CONNECT_TIMEOUT")), OFFLINE],
    ["reset (ECONNRESET)", fetchFailed(coded("read ECONNRESET", "ECONNRESET")), NO_ANSWER],
    ["reset (ECONNRESET), unwrapped", coded("read ECONNRESET", "ECONNRESET"), NO_ANSWER],
    ["timed out (ETIMEDOUT)", fetchFailed(coded("connect ETIMEDOUT 10.0.0.1:443", "ETIMEDOUT")), NO_ANSWER],
    [
      "socket closed (UND_ERR_SOCKET, other side closed)",
      fetchFailed(coded("other side closed", "UND_ERR_SOCKET", "SocketError")),
      NO_ANSWER,
    ],
    ["other side closed, unwrapped", coded("other side closed", "UND_ERR_SOCKET", "SocketError"), NO_ANSWER],
    ["headers timeout", fetchFailed(coded("Headers Timeout Error", "UND_ERR_HEADERS_TIMEOUT")), NO_ANSWER],
    ["AbortSignal.timeout", Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }), NO_ANSWER],
    [
      "body cut, other side closed (terminated)",
      new TypeError("terminated", { cause: coded("other side closed", "UND_ERR_SOCKET", "SocketError") }),
      CUT,
    ],
    [
      "body cut short of its length (terminated)",
      new TypeError("terminated", {
        cause: coded("Response body length does not match content-length header", "UND_ERR_RES_CONTENT_LENGTH_MISMATCH"),
      }),
      CUT,
    ],
    ["terminated with no cause", new TypeError("terminated"), CUT],
    ["expired certificate", fetchFailed(coded("certificate has expired", "CERT_HAS_EXPIRED")), CERTIFICATE],
    ["certificate not yet valid (clock wrong)", fetchFailed(coded("certificate is not yet valid", "CERT_NOT_YET_VALID")), CERTIFICATE],
    ["self-signed certificate", fetchFailed(coded("self-signed certificate", "DEPTH_ZERO_SELF_SIGNED_CERT")), CERTIFICATE],
    ["unknown issuer", fetchFailed(coded("unable to verify the first certificate", "UNABLE_TO_VERIFY_LEAF_SIGNATURE")), CERTIFICATE],
    ["wrong name on the certificate", fetchFailed(coded("Hostname/IP does not match", "ERR_TLS_CERT_ALTNAME_INVALID")), CERTIFICATE],
  ])("%s", (_what, error, sentence) => {
    expect(networkSentence(error, "The site")).toBe(sentence);
  });

  it("leaves an error a module has worded itself alone", () => {
    expect(networkSentence(new Error("The map source refused the request."), "The site")).toBeNull();
    expect(networkSentence(new Error("Outpost's words", { cause: coded("read ECONNRESET", "ECONNRESET") }), "The site")).toBeNull();
  });
});

describe("classifyNetworkError", () => {
  it("counts a body cut part-way as worth another try", () => {
    expect(classifyNetworkError(new TypeError("terminated"))).toBe("transient");
    expect(
      classifyNetworkError(
        new TypeError("terminated", {
          cause: coded("Response body length does not match content-length header", "UND_ERR_RES_CONTENT_LENGTH_MISMATCH"),
        }),
      ),
    ).toBe("transient");
    expect(classifyNetworkError(new TypeError("terminated", { cause: coded("other side closed", "UND_ERR_SOCKET") }))).toBe("transient");
  });
});
