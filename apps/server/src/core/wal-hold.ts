/**
 * The word shared between the checkpoint worker and the server's thread, in one Int32 of shared memory, on whether the
 * server holds back its own writes while the worker copies the last of the write-ahead log (wal-checkpoint.ts).
 */
export const HOLD = {
  /** Nothing asked. */
  none: 0,
  /** The worker asks the server to hold back its writes. */
  asked: 1,
  /** The server holds them back: none is under way, and none of its own long work or progress starts until released. */
  held: 2,
  /** The server writes again (the worker finished, failed, or took too long). */
  released: 3,
} as const;
