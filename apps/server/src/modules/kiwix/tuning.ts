/**
 * The numbers that shape how reference collections are searched and how kiwix-serve is held to its library. Tests
 * shorten the timings; nothing else changes them.
 */

/** The numbers that decide how archives are searched. Tests shorten them; nothing else changes them. */
export const referenceTimings = {
  /**
   * How many searches Outpost has at kiwix-serve at once: one fewer than the four requests
   * kiwix-serve works on at a time, so that someone reading an article is not kept waiting
   * behind a search. Sending more does not make it search more; they wait inside it.
   */
  atOnce: 3,
  /**
   * How long a search waits for one archive once that archive's search has begun. On the
   * network share this was measured on, under heavy load, seven archives in eight answered
   * a first search within 7.3 seconds; on a quiet machine they take about one.
   */
  archiveLimitMs: 8_000,
  /** How long a search may go on at kiwix-serve before Outpost stops waiting for it to end. */
  archiveCeilingMs: 20_000,
  /**
   * How long a search of an archive's titles is waited for. kiwix-serve answers one from
   * its title index without reading any article: well under a second, even on a Pi.
   */
  titleLimitMs: 3_000,
  /**
   * How many searches, full text and titles together, are at kiwix-serve at once: the four
   * requests it works on. Title searches take any of them the full-text searches leave
   * free (`atOnce` at most), and a place given back goes to a title search first: they
   * take a tenth of a second on a Raspberry Pi, and one at a time a widened search of
   * thirty archives waited three to six seconds for its titles alone.
   */
  placesAtOnce: 4,
};

/**
 * How Outpost holds kiwix-serve to the library it was given (serving.ts `notServed`). Tests
 * shorten them; nothing else changes them.
 */
export const servingTimings = {
  /** How long what kiwix-serve's catalogue holds is believed before it is asked again. One small request. */
  catalogueFreshMs: 30_000,
  /**
   * How long kiwix-serve is given to load a library file just written before an archive
   * missing from its catalogue counts against it. It looks once a second; loading 37 archives
   * from a network share took it up to eight seconds on a Raspberry Pi.
   */
  reloadGraceMs: 30_000,
  /** How soon kiwix-serve is asked again to load its library, doubling while it still leaves archives out. */
  reloadEveryMs: 60_000,
};

/** How Outpost tells whether kiwix-serve is there (server.ts `isUp`). Tests shorten them; nothing else changes them. */
export const connectionTimings = {
  /** How long the small request that asks whether kiwix-serve is there is waited for. */
  probeTimeoutMs: 2_500,
  /** How long its answer is believed before kiwix-serve is asked again. */
  probeFreshMs: 5_000,
  /**
   * How long after Outpost last asked kiwix-serve for something, or heard from it, a probe that only ran out of time
   * says it is busy rather than gone. kiwix-serve works on four requests at once and makes the rest wait, the probe
   * among them, and goes on with a search to its end even when Outpost has stopped waiting for it (up to
   * `referenceTimings.archiveCeilingMs`, and longer inside kiwix-serve): a burst of searches on a Raspberry Pi
   * kept all four busy.
   */
  busyForMs: 30_000,
};

/** How a search of reference collections is shaped (routing.ts chooses which archives come first). */
export const referenceShape = {
  /** Results asked of each archive searched first: enough for one ranked list across them. */
  firstEach: 8,
  /** Titles asked of each archive's title search. */
  titles: 5,
  /** With fewer good results than this from the first archives, the rest are searched too. */
  enoughGood: 3,
};

/** A result this good (on the one scale, score.ts) counts as a good one: most of the question, much of it in the title. */
export const GOOD_SCORE = 0.6;

/**
 * How many results to ask each archive for. Every result costs kiwix-serve a read of
 * that article (about half a second each from a cold network share, as measured), so this is no more
 * than is shown: enough to make about twenty in all, at least three and at most ten.
 */
export const resultsFromEach = (archives: number) => Math.min(10, Math.max(3, Math.ceil(20 / Math.max(archives, 1))));
