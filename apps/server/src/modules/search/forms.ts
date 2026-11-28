/**
 * Other forms of the same word that the stemmer cannot join. The full-text index (and
 * ranking, score.ts) stems words with Porter's rules, which join regular endings
 * ("batteries" and "battery", "boiling" and "boil") but know nothing of irregular ones:
 * "child" never found "children", "tooth" never "teeth", "bitten" never "bite". Each
 * family below is one word in its forms; a word typed in one form is also searched in
 * the others. Unlike other ways of saying a word (synonyms.ts) these are the word
 * itself: they count nearly as typed (`FORM_CREDIT.inflected`) and are not listed as
 * "also searched".
 *
 * Only forms that are not also a common other word: no "saw" for "see" (a saw), "left"
 * for "leave", "felt" for "feel", "spoke" for "speak", "stuck" for "stick", "won" for
 * "win" (the index reads "won't" as "won" and "t"), and no "lives" or "leaves" (also the
 * verbs "live" and "leave", which the index stems the same).
 */
import { stem } from "./stem.ts";

const FAMILIES: string[][] = [
  // Nouns
  ["child", "children"],
  ["tooth", "teeth"],
  ["foot", "feet"],
  ["goose", "geese"],
  ["mouse", "mice"],
  ["louse", "lice"],
  ["man", "men"],
  ["woman", "women"],
  ["person", "people"],
  ["knife", "knives"],
  ["wolf", "wolves"],
  ["half", "halves"],
  ["shelf", "shelves"],
  ["loaf", "loaves"],
  ["thief", "thieves"],
  ["wife", "wives"],
  ["calf", "calves"],
  ["scarf", "scarves"],
  ["hoof", "hooves"],
  ["cactus", "cacti"],
  ["fungus", "fungi"],
  ["larva", "larvae"],
  ["vertebra", "vertebrae"],
  ["bacterium", "bacteria"],
  ["criterion", "criteria"],
  ["phenomenon", "phenomena"],
  ["crisis", "crises"],
  ["diagnosis", "diagnoses"],
  ["appendix", "appendices"],
  // Verbs: the stemmer joins "bites", "biting" and "bite"; these are the forms it cannot.
  ["bite", "bitten"],
  ["sting", "stung"],
  ["freeze", "froze", "frozen"],
  ["bleed", "bled"],
  ["feed", "fed"],
  ["break", "broke", "broken"],
  ["fall", "fallen"],
  ["swell", "swollen"],
  ["eat", "ate", "eaten"],
  ["drink", "drank", "drunk"],
  ["catch", "caught"],
  ["dig", "dug"],
  ["build", "built"],
  ["burn", "burnt"],
  ["light", "lit"],
  ["grow", "grew", "grown"],
  ["choose", "chose", "chosen"],
  ["take", "took", "taken"],
  ["give", "gave", "given"],
  ["drive", "drove", "driven"],
  ["ride", "rode", "ridden"],
  ["write", "wrote", "written"],
  ["tear", "torn"],
  ["wear", "wore", "worn"],
  ["throw", "threw", "thrown"],
  ["blow", "blew", "blown"],
  ["sink", "sank", "sunk"],
  ["shrink", "shrank", "shrunk"],
  ["swim", "swam", "swum"],
  ["run", "ran"],
  ["begin", "began", "begun"],
  ["hang", "hung"],
  ["wake", "woke", "woken"],
  ["hide", "hid", "hidden"],
  ["forget", "forgot", "forgotten"],
  ["keep", "kept"],
  ["sleep", "slept"],
  ["sweep", "swept"],
  ["lose", "lost"],
  ["send", "sent"],
  ["spend", "spent"],
  ["bend", "bent"],
  ["mean", "meant"],
  ["hold", "held"],
  ["sell", "sold"],
  ["tell", "told"],
  ["buy", "bought"],
  ["bring", "brought"],
  ["think", "thought"],
  ["teach", "taught"],
  ["fight", "fought"],
  ["find", "found"],
  ["stand", "stood"],
  ["get", "got", "gotten"],
  ["go", "went", "gone"],
  ["come", "came"],
  ["make", "made"],
  ["know", "knew", "known"],
  ["draw", "drew", "drawn"],
  ["fly", "flew", "flown"],
  ["shake", "shook", "shaken"],
  ["strike", "struck"],
  ["die", "dies", "died", "dying"],
  ["lie", "lies", "lying"],
  ["tie", "ties", "tied", "tying"],
];

/**
 * True when `typed` is `member` with a regular ending the stemmer joins to it: the same
 * stem, and nothing more than a plural or verb ending added ("bites", "biting", "feet"),
 * so that a longer word sharing the stem ("personal" for "person") is not taken for it.
 */
function regularFormOf(typed: string, member: string): boolean {
  if (typed === member) return true;
  if (stem(typed) !== stem(member)) return false;
  const root = member.endsWith("e") ? member.slice(0, -1) : member;
  const doubled = member + member.at(-1);
  return [member, root, doubled].some((start) => typed.startsWith(start) && /^(s|es|d|ed|ing)$/.test(typed.slice(start.length)));
}

const byWord = new Map<string, string[]>();
for (const family of FAMILIES) for (const member of family) byWord.set(member, family);

/** The other forms of a word that its stem does not find: "child" → ["children"]. Empty for a word with none. */
export function wordFormsOf(word: string): string[] {
  const lower = word.toLowerCase();
  if (!/^[a-z]+$/.test(lower)) return [];
  let family = byWord.get(lower);
  let as = lower;
  if (!family) {
    for (const [member, candidates] of byWord) {
      if (regularFormOf(lower, member)) {
        family = candidates;
        as = member;
        break;
      }
    }
  }
  if (!family) return [];
  // Forms the index already finds by the typed word's stem are left out, and one of each stem is enough.
  const stems = new Set([stem(lower), stem(as)]);
  const others: string[] = [];
  for (const member of family) {
    const memberStem = stem(member);
    if (stems.has(memberStem)) continue;
    stems.add(memberStem);
    others.push(member);
  }
  return others;
}
