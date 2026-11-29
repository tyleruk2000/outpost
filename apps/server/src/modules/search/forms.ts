/**
 * Other forms of the same word that the stemmer cannot join. The full-text index (and
 * ranking, score.ts) stems words with Porter's rules, which join regular endings
 * ("batteries" and "battery", "boiling" and "boil") but know nothing of irregular ones:
 * "child" never found "children", "tooth" never "teeth", "bitten" never "bite". Each
 * family below is one word in its forms; a word typed in one form is also searched in
 * the others, and listed under "also searched" like any other widening. They count
 * nearly as typed (`FORM_CREDIT.inflected`).
 *
 * Only families where no form is commonly another word or another sense: a form searched
 * for one word finds pages about the other. Left out for that reason (28 November 2026):
 * person/people, loaf/loaves (to loaf), appendix/appendices (a book's), feed/fed (fed up),
 * broke (penniless; break/broken stay), fall/fallen (the season), swell/swollen (a sea's),
 * drunk (drink/drank stay), light/lit, given (give/gave stay), drive/drove/driven (a
 * drive, a drove), tear/torn (tears), blow/blew/blown (a blow), sink/sank/sunk (a sink),
 * wake/woke/woken, hide/hid/hidden (a hide), mean/meant (a means), think/thought (a
 * thought), find/found (to found), stand/stood (a stand), make/made (a car's make),
 * draw/drew/drawn (a draw), fly/flew/flown (a fly), shake/shook/shaken (a shake),
 * strike/struck (a strike), lie/lay/lying (a lie); and never saw/see, left/leave,
 * felt/feel, spoke/speak, stuck/stick, won/win ("won't" is read as "won" and "t"),
 * lives/life or leaves/leaf (the verbs live and leave, which the index stems the same).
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
  ["knife", "knives"],
  ["wolf", "wolves"],
  ["half", "halves"],
  ["shelf", "shelves"],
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
  // Verbs: the stemmer joins "bites", "biting" and "bite"; these are the forms it cannot.
  ["bite", "bitten"],
  ["sting", "stung"],
  ["freeze", "froze", "frozen"],
  ["bleed", "bled"],
  ["break", "broken"],
  ["eat", "ate", "eaten"],
  ["drink", "drank"],
  ["catch", "caught"],
  ["dig", "dug"],
  ["build", "built"],
  ["burn", "burnt"],
  ["grow", "grew", "grown"],
  ["choose", "chose", "chosen"],
  ["take", "took", "taken"],
  ["give", "gave"],
  ["ride", "rode", "ridden"],
  ["write", "wrote", "written"],
  ["wear", "wore", "worn"],
  ["throw", "threw", "thrown"],
  ["shrink", "shrank", "shrunk"],
  ["swim", "swam", "swum"],
  ["run", "ran"],
  ["begin", "began", "begun"],
  ["hang", "hung"],
  ["forget", "forgot", "forgotten"],
  ["keep", "kept"],
  ["sleep", "slept"],
  ["sweep", "swept"],
  ["lose", "lost"],
  ["send", "sent"],
  ["spend", "spent"],
  ["bend", "bent"],
  ["hold", "held"],
  ["sell", "sold"],
  ["tell", "told"],
  ["buy", "bought"],
  ["bring", "brought"],
  ["teach", "taught"],
  ["fight", "fought"],
  ["get", "got", "gotten"],
  ["go", "went", "gone"],
  ["come", "came"],
  ["know", "knew", "known"],
  ["die", "dies", "died", "dying"],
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
/** Every word of the families above, as written: words known to be spelt right ("Did you mean" offers nothing for them). */
export const FORM_WORDS: ReadonlySet<string> = new Set(FAMILIES.flat());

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
