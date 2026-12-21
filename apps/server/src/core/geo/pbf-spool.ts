/**
 * A file of the reader's own to set aside what it found, so that what matched in a
 * country file is held on disk and not in memory (pbf.ts). Written at its end, read back
 * from anywhere, and gone when it is closed.
 *
 * The file loses its name as soon as it is open, where the system allows that (Linux,
 * macOS): then its room comes back however the process ends, a stop for want of memory
 * or a power cut included, and nothing is left for anyone to clear up. Where it cannot
 * (Windows), it is deleted when it is closed.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BUFFER_BYTES = 1 << 20;

export class Spool {
  /** Bytes written so far: where the next thing written will start. */
  size = 0;
  private readonly fd: number;
  private named: string | null;
  private readonly out = Buffer.allocUnsafe(BUFFER_BYTES);
  private used = 0;
  private flushed = 0;
  private closed = false;

  constructor(dir: string = os.tmpdir()) {
    fs.mkdirSync(dir, { recursive: true });
    this.named = path.join(dir, `outpost-read-${process.pid}-${crypto.randomBytes(6).toString("hex")}.tmp`);
    // "wx+": never an existing file, whoever's it is.
    this.fd = fs.openSync(this.named, "wx+", 0o600);
    try {
      fs.unlinkSync(this.named);
      this.named = null;
    } catch {
      // Deleted on close instead.
    }
  }

  private room(bytes: number): void {
    if (this.used + bytes > BUFFER_BYTES) this.flush();
  }

  flush(): void {
    let at = 0;
    while (at < this.used) at += fs.writeSync(this.fd, this.out, at, this.used - at, this.flushed + at);
    this.flushed += this.used;
    this.used = 0;
  }

  u8(value: number): void {
    this.room(1);
    this.out[this.used] = value;
    this.used += 1;
    this.size += 1;
  }

  u32(value: number): void {
    this.room(4);
    this.out.writeUInt32LE(value, this.used);
    this.used += 4;
    this.size += 4;
  }

  /** A whole number up to 2^53, or any other number, as it is. */
  f64(value: number): void {
    this.room(8);
    this.out.writeDoubleLE(value, this.used);
    this.used += 8;
    this.size += 8;
  }

  bytes(value: Uint8Array): void {
    if (value.length > BUFFER_BYTES) {
      this.flush();
      let at = 0;
      while (at < value.length) at += fs.writeSync(this.fd, value, at, value.length - at, this.flushed + at);
      this.flushed += value.length;
    } else {
      this.room(value.length);
      this.out.set(value, this.used);
      this.used += value.length;
    }
    this.size += value.length;
  }

  /** Forgets everything written: the next thing written starts at 0 again. */
  reset(): void {
    this.used = 0;
    this.flushed = 0;
    this.size = 0;
    fs.ftruncateSync(this.fd, 0);
  }

  /** Fills `into` from `position`; what is asked for must have been written. */
  readInto(into: Buffer, position: number, length: number): void {
    if (position + length > this.flushed) this.flush();
    if (position + length > this.flushed) throw new Error("A read past the end of what the reader set aside.");
    let at = 0;
    while (at < length) {
      const read = fs.readSync(this.fd, into, at, length - at, position + at);
      if (read === 0) throw new Error("What the reader set aside ended early.");
      at += read;
    }
  }

  /**
   * Reads forward from `from`, up to `to` (by default, all that is written now). `window` is how much it reads
   * ahead: small for a reader that jumps about, which would otherwise read a megabyte at every jump.
   */
  reader(from = 0, to = this.size, window = BUFFER_BYTES): SpoolReader {
    return new SpoolReader(this, from, to, window);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      fs.closeSync(this.fd);
    } finally {
      if (this.named) fs.rmSync(this.named, { force: true });
    }
  }
}

export class SpoolReader {
  /** Where the next thing read starts. */
  position: number;
  readonly end: number;
  private readonly spool: Spool;
  private buffer: Buffer;
  private start = 0;
  private held = 0;

  constructor(spool: Spool, from: number, to: number, window: number) {
    this.buffer = Buffer.allocUnsafe(window);
    this.spool = spool;
    this.position = from;
    this.end = to;
    this.start = from;
  }

  get done(): boolean {
    return this.position >= this.end;
  }

  /** Where `length` bytes from the position are in the buffer, reading them in if they are not there. */
  private at(length: number): number {
    if (this.position + length > this.end) throw new Error("What the reader set aside ended early.");
    if (this.position < this.start || this.position + length > this.start + this.held) {
      if (length > this.buffer.length) this.buffer = Buffer.allocUnsafe(length);
      this.start = this.position;
      this.held = Math.min(this.buffer.length, this.end - this.start);
      this.spool.readInto(this.buffer, this.start, this.held);
    }
    const offset = this.position - this.start;
    this.position += length;
    return offset;
  }

  u8(): number {
    const offset = this.at(1);
    return this.buffer[offset]!;
  }

  u32(): number {
    const offset = this.at(4);
    return this.buffer.readUInt32LE(offset);
  }

  f64(): number {
    const offset = this.at(8);
    return this.buffer.readDoubleLE(offset);
  }

  /** The next `length` bytes: good until the next read. */
  bytes(length: number): Buffer {
    const offset = this.at(length);
    return this.buffer.subarray(offset, offset + length);
  }

  skip(length: number): void {
    this.position += length;
  }

  seek(position: number): void {
    this.position = position;
  }
}
