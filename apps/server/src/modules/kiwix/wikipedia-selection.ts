/**
 * Which archives are "a copy of Wikipedia" for other modules to look an article up in
 * (Satellites: About this satellite).
 *
 * Kiwix names its Wikipedia archives `wikipedia_<language>_<selection>`, and their files the
 * same with the flavour and the month after it (`wikipedia_en_all_maxi_2026-10`). The selection
 * says what is in it: `all`, `top` (the best 50,000), `top1m`, `100`; or one subject
 * (`medicine`, which is WikiMed, `knots`, `chemistry`, `climate-change`). Only the first kind is
 * a copy of Wikipedia in the sense a person means: "Knots by Wikipedia" holds a few hundred
 * articles about knots, and a household with only that has no Wikipedia copy to look in.
 *
 * The title cannot tell them apart ("Knots by Wikipedia", "Best of Wikipedia"), the flavour says
 * only whether pictures and whole articles are in, and the article count does not either
 * (WikiMed holds more articles than the top hundred). So the name decides: the one inside the
 * archive where it has been read, else the file's, which a person may have changed.
 */

/** Selections that are of Wikipedia as a whole: all of it, or its best or most read articles, by number. */
const GENERAL = /^(all|top\w*|\d+)$/;
/** English, and Simple English, as Kiwix writes the language in a name. */
const ENGLISH = /^en(-simple)?$/;

export function isGeneralWikipedia(archive: { name?: string | null; bookName?: string | null; language?: string | null }): boolean {
  // The language the archive (or its catalogue entry) gives, where it gives one: "eng", "en".
  if (archive.language && !/^(en|eng)\b/i.test(archive.language)) return false;
  const [project, language, selection] = (archive.name || archive.bookName || "").toLowerCase().split("_");
  return project === "wikipedia" && ENGLISH.test(language ?? "") && GENERAL.test(selection ?? "");
}
