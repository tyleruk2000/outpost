import { describe, expect, it } from "vitest";
import { isGeneralWikipedia } from "../src/modules/kiwix/wikipedia-selection.ts";

/** What the archives of the catalogue say of themselves: the Name in the archive, and the name of its file. */
const archive = (name: string | undefined, bookName: string, language = "eng") => ({ name, bookName, language });

describe("which archives count as a copy of Wikipedia", () => {
  it("counts the general selections: all of it, the best of it, the top hundred, and Simple English", () => {
    for (const [name, bookName] of [
      ["wikipedia_en_all", "wikipedia_en_all_maxi_2026-10"],
      ["wikipedia_en_all", "wikipedia_en_all_nopic_2026-10"],
      ["wikipedia_en_top", "wikipedia_en_top_mini_2026-10"],
      ["wikipedia_en_top1m", "wikipedia_en_top1m_maxi_2026-10"],
      ["wikipedia_en_100", "wikipedia_en_100_2026-10"],
      ["wikipedia_en-simple_all", "wikipedia_en-simple_all_maxi_2026-10"],
    ] as const) {
      expect(isGeneralWikipedia(archive(name, bookName)), name).toBe(true);
    }
  });

  it("does not count a selection on one subject, whatever its title says", () => {
    for (const [name, bookName] of [
      ["wikipedia_en_knots", "wikipedia_en_knots_maxi_2026-10"],
      ["wikipedia_en_medicine", "wikipedia_en_medicine_maxi_2026-10"],
      ["wikipedia_en_chemistry", "wikipedia_en_chemistry_maxi_2026-10"],
      ["wikipedia_en_climate-change", "wikipedia_en_climate-change_maxi_2026-10"],
      ["wikipedia_en_astronomy", "wikipedia_en_astronomy_maxi_2026-10"],
      ["wikipedia_en_history", "wikipedia_en_history_maxi_2026-10"],
    ] as const) {
      expect(isGeneralWikipedia(archive(name, bookName)), name).toBe(false);
    }
  });

  it("goes by the name inside the archive, and by its file's name only when it gives none", () => {
    // A file renamed by a person: the archive still says what it is.
    expect(isGeneralWikipedia(archive("wikipedia_en_all", "my-encyclopaedia"))).toBe(true);
    expect(isGeneralWikipedia(archive("wikipedia_en_knots", "wikipedia_en_all_maxi_2026-10"))).toBe(false);
    // Not read yet, or an archive with no Name: the file's name, as Kiwix writes them.
    expect(isGeneralWikipedia(archive(undefined, "wikipedia_en_all_maxi_2026-10"))).toBe(true);
    expect(isGeneralWikipedia(archive("", "wikipedia_en_knots_maxi_2026-10"))).toBe(false);
    expect(isGeneralWikipedia(archive(undefined, "my-wikipedia"))).toBe(false);
  });

  it("counts only English, and only Wikipedia", () => {
    expect(isGeneralWikipedia(archive("wikipedia_fr_all", "wikipedia_fr_all_maxi_2026-10", "fra"))).toBe(false);
    expect(isGeneralWikipedia(archive("wikipedia_en_all", "wikipedia_en_all_maxi_2026-10", "fra"))).toBe(false);
    expect(isGeneralWikipedia(archive("wikipedia_en_all", "wikipedia_en_all_maxi_2026-10", ""))).toBe(true);
    expect(isGeneralWikipedia(archive("wiktionary_en_all", "wiktionary_en_all_maxi_2026-10"))).toBe(false);
    expect(isGeneralWikipedia(archive("wikivoyage_en_all", "wikivoyage_en_all_maxi_2026-10"))).toBe(false);
  });
});
