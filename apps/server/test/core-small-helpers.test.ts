/** The helpers every module shares in place of its own copy (audit finding CQ-12). */
import { EventEmitter } from "node:events";
import { escapeXml, formatByteLimit, formatBytes } from "@outpost/shared";
import type { FastifyReply } from "fastify";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/core/ids.ts";
import { goneSignal } from "../src/core/request-gone.ts";
import { megabytes } from "../src/modules/propagation/p533/build.ts";

const replyOf = (raw: EventEmitter & { writableFinished: boolean }) => ({ raw }) as unknown as FastifyReply;

describe("goneSignal", () => {
  it("fires when the connection closes before the answer was sent", () => {
    const raw = Object.assign(new EventEmitter(), { writableFinished: false });
    const signal = goneSignal(replyOf(raw));
    expect(signal.aborted).toBe(false);
    raw.emit("close");
    expect(signal.aborted).toBe(true);
  });

  it("does not fire when the answer went out whole", () => {
    const raw = Object.assign(new EventEmitter(), { writableFinished: false });
    const signal = goneSignal(replyOf(raw));
    raw.writableFinished = true;
    raw.emit("close");
    expect(signal.aborted).toBe(false);
  });
});

describe("sha256Hex", () => {
  it("is the same for a text, a buffer and plain bytes", () => {
    const abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    expect(sha256Hex("abc")).toBe(abc);
    expect(sha256Hex(Buffer.from("abc"))).toBe(abc);
    expect(sha256Hex(new Uint8Array([0x61, 0x62, 0x63]))).toBe(abc);
  });
});

describe("a size in a sentence", () => {
  it("is in units of a thousand, as the screens write sizes, where it was in units of 1,024 called MB", () => {
    // A size that was round in units of 1,024 is not round as it is written.
    expect([50, 2, 16].map((mib) => formatBytes(mib * 1024 * 1024))).toEqual(["52.4 MB", "2.10 MB", "16.8 MB"]);
    // So the limits themselves are whole numbers of a million bytes, and a limit is written without its noughts.
    expect([50_000_000, 2_000_000, 16_000_000, 8_000_000_000, 64_000, 1000].map(formatByteLimit)).toEqual([
      "50 MB",
      "2 MB",
      "16 MB",
      "8 GB",
      "64 kB",
      "1 kB",
    ]);
    // What is not whole keeps its figures, and a size that is not a limit is written as ever.
    expect([1_500_000_000, 262_144, 2_048_000_000, 999].map(formatByteLimit)).toEqual(["1.50 GB", "262 kB", "2.05 GB", "999 bytes"]);
    expect(formatBytes(50_000_000)).toBe("50.0 MB");
    // Memory free, in the words a waiting job gives.
    expect([300, 1024].map((mib) => formatBytes(mib * 1024 * 1024))).toEqual(["315 MB", "1.07 GB"]);
  });

  it("stays in whole megabytes for the P.533 engine's sizes", () => {
    expect([0, 499_999, 38_400_000, 1_200_000_000].map(megabytes)).toEqual(["0 MB", "0 MB", "38 MB", "1200 MB"]);
  });
});

describe("escapeXml", () => {
  it("is one rule: five entities, and what XML cannot hold is dropped", () => {
    expect(escapeXml(`Tom & Jerry's <"best"> route\u0000\u0007\ufffe`)).toBe("Tom &amp; Jerry&apos;s &lt;&quot;best&quot;&gt; route");
    expect(escapeXml("tab\tline\nreturn\r kept")).toBe("tab\tline\nreturn\r kept");
  });
});
