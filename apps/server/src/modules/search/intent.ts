/**
 * What a question is about, and which sources suit it.
 *
 * Scoring (score.ts) weighs words; it cannot tell that a question about rescue breaths
 * is better answered by a first aid manual than by a hiking forum that uses the same
 * words, or that "CPR" in a railway history is another word altogether. So after the
 * words are scored, two mild corrections are made, and each is said beside the result:
 *
 *  - **Favoured sources.** A question about first aid or medicine favours medical and
 *    first aid sources (a collection, category, tag or title saying so: WikiMed, the
 *    NHS, a first aid manual); a "how to" question favours questions and answers,
 *    manuals and guides; one about a car, vehicle sources; one about using a generator,
 *    a heater or anything with carbon monoxide safely, official safety publications.
 *    Each multiplies the score by at most `MOST_FAVOUR` together: a tie-breaker among
 *    results the words found about equally, not a way past a better match.
 *  - **Another meaning.** A few words have a strong other meaning ("CPR" is also the
 *    Canadian Pacific Railway; a "generator" in electronics makes signals). When the
 *    question is in one sense and a result is plainly in the other, its score counts
 *    `OTHER_SENSE` of itself. A question that itself names the other sense ("CPR
 *    railway") is taken at its word.
 *
 * And one that is not mild, for the one case where the kind of source and what its passage says together make it the
 * answer: asked what to do about an injury (`Intent.whatToDo`), a first aid source whose passage says what to do about
 * it (`SAYS_WHAT_TO_DO`).
 */
import { TOPICS } from "../kiwix/routing.ts";
import { ACTION_WORDS } from "./query.ts";
import { stem } from "./stem.ts";

/** The most the favoured-source priors together multiply a score by. */
export const MOST_FAVOUR = 1.3;
/** What a result plainly in another sense of an ambiguous word keeps of its score. */
export const OTHER_SENSE = 0.75;
/**
 * What a result keeps of its score when its collection is plainly about another subject than
 * the question: a radio manual for "car battery flat", a woodshop forum for "first aid kit
 * list", a nursing textbook for "change a tyre". The subjects are those reference collections
 * are routed by (kiwix/routing.ts). Collections for the whole household (preparedness,
 * outdoors, repair, water) are about every question.
 */
export const OTHER_SUBJECT = 0.9;
/**
 * What a medical reference article keeps of its score when its title names none of what a medical question is
 * about. Asked "can I take paracetamol and ibuprofen together", the NHS pages on taking diphenhydramine, acrivastine
 * and loratadine with other medicines came first: each mentions both painkillers in passing, and held every word.
 * An encyclopaedia or a medicines guide titles an article by its subject, so one titled for another medicine or
 * condition is about that one. Only articles: a first aid manual's title never names the question.
 */
export const NAMES_ANOTHER = 0.85;
/**
 * What a result keeps of its score when a medical question asks what to do, and the result is no medical source and
 * names nothing the question is about in its title. Asked "what to do for a burn", a person's note on an orbit's
 * "post-burn cleanup" came first on a real library: one word of the question in a heading, the best match the words
 * can make of a question with one word that matters. Nothing but its title says what a note is about, so a title
 * naming the injury keeps it whole ("Burns: what we do"), as does a medical source or a collection for the whole
 * household. A result already lowered for its collection's subject is not lowered twice.
 */
export const NOT_A_MEDICAL_SOURCE = 0.9;
/**
 * What is added to the score of a first aid source (`firstAidSource`) when a question asks what to do about an injury
 * or an illness (`Intent.whatToDo`) and a passage of it says what to do about that (instructions.ts `saysWhatToDo`):
 * it is the answer, as an article whose title is the question is, and is lifted by as much (service.ts
 * `TITLE_MATCH_BONUS`). Both are needed. Being a first aid source alone would lift a kit list that mentions burns;
 * instructions alone are in every surgical manual, written for a surgeon. Added before the favour is applied, and said:
 * "says what to do".
 *
 * Why an addition and not a larger favour: a question with one word that matters ("what to do for a burn") scores a
 * leaflet with the word in its text 0.77, which the favour for a medical source makes 0.81, while every article titled
 * for the word and every longer book that says it more often scores 0.82 to 0.84. On a real library (19 December 2026)
 * the leaflet that says "cool with cold water… 20 minutes" was twelfth of those. A favour takes a share of what a score
 * lacks of 1, so one large enough to put it first would double a poor match's score too; 0.15 added does not.
 */
export const SAYS_WHAT_TO_DO = 0.15;
/** Subjects every household question may belong to: a collection about one of them is never off the subject. */
const EVERY_SUBJECT = new Set(["preparedness", "outdoors", "repair", "water"]);
const subjectStems = TOPICS.map((topic) => new Set(topic.query.split(" ").map((word) => stem(word))));

export interface IntentQuery {
  /** The words that matter, as parsed (query.ts), each with any other ways of saying it. */
  words: string[];
  /** Small words typed and left out ("how", "to"): they still say what kind of question it is. */
  ignored: string[];
  /** It asks how to do something or what to do, by the order of its words (query.ts `asksWhatToDo`). */
  practical?: boolean;
  /** The words as typed, without their other ways of being said: what a word of `LEANS_MEDICAL` or `NEEDS_MEDICAL` is read beside. All of `words` when not given. */
  typed?: string[];
}

export interface IntentSource {
  title: string;
  /** Where it is: a reference article's collection, a document's category, a page's notebook. */
  collection: string | null;
  tags: string[];
  /** Text it shows (a snippet), for telling which sense a word is in. */
  text?: string;
  /** True for a reference article: its own title says what it is about, not what kind of source it is. */
  article?: boolean;
  /** A passage of it says what to do about what the question asks (instructions.ts `saysWhatToDo`). */
  saysWhatToDo?: boolean;
}

export interface IntentAdjustment {
  /** Multiplies the score. 1 when nothing applies. */
  factor: number;
  /** Added to the score before it is multiplied (`SAYS_WHAT_TO_DO`). Not given when nothing is. */
  bonus?: number;
  /** Said beside the result: "favoured: first aid source", "another meaning of “cpr”". Empty when nothing applies. */
  notes: string[];
  /** A first aid or medical source, for a question about first aid or medicine. */
  trusted?: boolean;
  /** Plainly in another sense of an ambiguous word of the question (`OTHER_SENSE`). */
  otherSense?: boolean;
}

const stems = (text: string) => new Set(text.split(" ").map((word) => stem(word)));

const MEDICAL = stems(
  "burn burns scald wound wounds bleed bleeding blood nosebleed cpr resuscitation resuscitate hypothermia frostbite " +
    "heatstroke dehydration diarrhoea diarrhea vomit vomiting fever infection infected bite sting snake poison poisoning fracture " +
    "sprain splint bandage dressing medicine medicines medication dose tablet symptom symptoms pain injury injured choking " +
    "allergy allergic anaphylaxis asthma diabetes shock concussion rash pregnancy antibiotic paracetamol ibuprofen aspirin " +
    "doctor hospital illness sick headache cough flu heart stroke sunburn compressions breaths breathing unconscious " +
    "recovery position casualty paramedic seizure faint fainting bruise bruised sore swollen swelling",
);
/**
 * Plainly medical words that also have another sense: a person bleeding or a radiator bled, shock or a shock absorber, a
 * stroke or a two-stroke engine, a strained muscle or strained pasta. Medical unless the question names the other
 * sense (`OTHER_SENSES`): a word not listed never turns them off.
 */
const LEANS_MEDICAL = stems("bleed bleeding bled shock stroke strain strained");
/** What names the other sense of a word of `LEANS_MEDICAL`: machines and their parts, electricity, cooking, a pool, paint. */
const OTHER_SENSES = stems(
  "absorber absorbers suspension damper dampers strut electric electrical electricity static voltage socket wire wiring " +
    "radiator radiators brake brakes hydraulic valve screw fluid engine engines piston pistons cylinder motor outboard " +
    "two four golf swimming swim breaststroke backstroke brush paint ink dye colour color pool chlorine " +
    "pasta yoghurt yogurt stock soup broth tea juice sieve colander rice vegetables cable rope bolt gauge",
);
/**
 * Everyday verbs with a medical sense too: "cut" a hand or the grass, "set" a bone or a table, "dress" a wound or for
 * winter, "break" an arm or a password, "drain" a blister or a sink. Medical only beside the body, a person or
 * another medical word (`BODY`, `MEDICAL`): a word not listed never turns them on.
 */
const NEEDS_MEDICAL = stems("cut cuts set dress dressing dressed break broken drain");
/** The body, people and animals that get hurt: beside these a word of `NEEDS_MEDICAL` is in its medical sense. */
const BODY = stems(
  "body hand hands arm arms leg legs foot feet head face eye eyes ear ears nose mouth lip lips tooth teeth tongue gum gums " +
    "finger fingers thumb toe toes knee knees ankle ankles wrist elbow shoulder neck chest skin bone bones hip rib ribs " +
    "muscle muscles collarbone leg shin heel " +
    "person someone somebody child children baby babies kid kids toddler adult man woman patient casualty victim " +
    "son daughter mother father mum mom dad wife husband grandma gran grandad friend dog cat pet",
);
/**
 * Words that say someone is hurt or ill now, in a question that does not ask anything: "someone is choking", "bitten
 * by a snake", "child has diarrhoea", "bleeding wont stop". With a medical word beside them the question asks what to
 * do (`Intent.whatToDo`): the person it has happened to, or that it has happened or will not stop. Not "I" or "my":
 * "can I take paracetamol and ibuprofen together" asks a fact. As typed, not by stem: "burned" says it has happened,
 * "burn" does not.
 */
const PEOPLE = new Set("someone somebody anyone person child children baby babies kid kids toddler casualty victim".split(" "));
/** Those of `PEOPLE` that say nothing of who: what to do for someone is what to do. */
const ANYONE = new Set("someone somebody anyone person casualty victim".split(" "));
const HAPPENED = new Set(
  "bitten stung choking drowning drowned fainted collapsed swallowed scalded burnt burned poisoned unconscious won't can't".split(" "),
);
/** Words that ask for treatment wherever they stand: "sunburn treatment", "treating a blister". */
const TREATING = new Set("treat treating treatment treatments".split(" "));
const FIRST_AID_WORDS = stems("first aid");

/**
 * Medical by its words: a word only medicine uses ("burn", "fever", "wound"); a word of `LEANS_MEDICAL` unless the
 * question names its other sense; or a word of `NEEDS_MEDICAL` beside the body or a person.
 */
function readsMedical(stemmed: string[], typed: string[]): boolean {
  if (stemmed.some((word) => MEDICAL.has(word) && !LEANS_MEDICAL.has(word) && !NEEDS_MEDICAL.has(word))) return true;
  if (typed.some((word) => LEANS_MEDICAL.has(word)) && !typed.some((word) => OTHER_SENSES.has(word))) return true;
  return typed.some((word) => NEEDS_MEDICAL.has(word)) && typed.some((word) => BODY.has(word));
}
const VEHICLE = stems(
  // Not fuel: "store petrol safely" is about a shed, not a car.
  "car cars vehicle van truck lorry tyre tyres tire tires engine brake brakes clutch gearbox coolant radiator " +
    "exhaust alternator wiper wipers headlight motorbike motorcycle mot puncture driving driver windscreen windshield",
);
/** Things whose safe use is a matter of official guidance. */
const HAZARD = stems("generator generators heater heaters chainsaw candle candles stove stoves barbecue bbq gas fuel petrol paraffin");
const SAFETY = stems("safe safely safety danger dangerous risk risks hazard indoors poisoning");
const HOW_WORDS = new Set(["how"]);
const ACTION = stems("fix repair replace change make build tie use mend start stop treat purify store");

const MEDICAL_SOURCE =
  /\b(medic\w*|health|nhs|first[- ]aid|wikimed|clinical|nursing|paramedic\w*|red cross|st john|ambulance|resuscitation)\b/i;
const FIRST_AID_SOURCE = /\bfirst[- ]aid\b/i;
/** A collection that is filed as more than first aid ("Medicine and first aid"): being in it does not make a book a first aid source. */
const WIDER_THAN_FIRST_AID = /\b(medic\w*|health|clinical|nursing)\b/i;
/**
 * A title written for those who treat people for a living: a nursing or pharmacology textbook, a surgical manual. Such
 * a book is a medical source, and not a first aid source, however it is filed.
 */
const CLINICAL_TITLE =
  /\b(nursing|nurses?|surgery|surgical|surgeons?|pharmacolog\w*|clinical|clinicians?|patholog\w*|physiolog\w*|anatomy|anaesthe\w*|anesthe\w*)\b/i;

/**
 * A first aid source: written to tell anyone what to do. One of the person's own titled or tagged first aid ("First
 * aid manual", "Basic advice on first aid at work"), or anything in a collection that is first aid and nothing wider
 * ("First aid", not "Medicine and first aid"), unless its title is a clinician's (`CLINICAL_TITLE`). By the whole
 * title, the question's words included: "First aid manual" is one for "first aid for a sprained ankle" too. An
 * encyclopaedia's article is never one.
 */
export function firstAidSource(source: Pick<IntentSource, "title" | "collection" | "tags" | "article">): boolean {
  const collection = source.collection ?? "";
  if (source.article && ENCYCLOPAEDIA.test(collection)) return false;
  if (!source.article && CLINICAL_TITLE.test(source.title)) return false;
  if (FIRST_AID_SOURCE.test(collection) && !WIDER_THAN_FIRST_AID.test(collection)) return true;
  return !source.article && FIRST_AID_SOURCE.test([source.title, ...source.tags].join(" \n "));
}
const ENCYCLOPAEDIA = /\b(wikipedia|wikimed|encyclopa?edias?)\b/i;
/**
 * What an encyclopaedia's article keeps of its score for a question asking how to do something or what to do
 * ("what to do for a burn", "treat a snake bite", "how to change a car battery"): its article on a burn says what a
 * burn is, and a first aid manual what to do. Every burn article's title holds "burn", as "Ken Burns" does, and came
 * before the first aid manual.
 *
 * 0.88, not 0.9: a question with one word that matters gives an article titled for it 0.94 and a manual with the word
 * in its text 0.80, which being a favoured first aid source lifts to 0.83. At 0.9 the article keeps 0.85 and still
 * leads, as "Friction burn", "Low-temperature burn" and "Radiation burn" did on a real library (18 December 2026); at
 * 0.88 it keeps 0.83 and comes just after. Tried on that library's recorded candidates for the 165 evaluation
 * questions: 0.88 and 0.85 change nothing for the worse, 0.8 does (scripts/search-eval.mjs --replay).
 *
 * What the replay could not show, seen on that library once it ran this (19 December 2026): the replay does not lift
 * documents by meaning as the server does. Live, "what to do for a burn" puts Basic Emergency Care, War Surgery and a
 * nursing textbook first, then the burn articles, and the note that led is gone; but the passages those books show
 * say how deep a burn is, not what to do, so the evaluation grades them 0 and the question fell from 0.28 to 0.06
 * (nDCG@5), while the leaflet that says "cool with cold water" stayed twelfth. The order is the one meant; the
 * answer is not yet the one wanted. The whole set was not worse (0.827 against 0.803 and 0.808 before).
 */
export const SAYS_WHAT_IT_IS = 0.88;
const HOW_TO_SOURCE =
  /\b(questions and answers|q&a|stack ?exchange|manuals?|handbooks?|guides?|how[- ]to|wikihow|instructions|instructables|ifixit)\b/i;
const VEHICLE_SOURCE = /\b(motor|vehicles?|mechanics?|cars?|automotive|driving|highway code)\b/i;
const SAFETY_SOURCE =
  /\b(safety|fire (and rescue|service|brigade)|hse|osha|cdc|fema|ready\.gov|red cross|government|gov\.uk|public health|nhs|official)\b/i;

interface Sense {
  /** The ambiguous word, by stem. */
  word: string;
  /** The question is in the household's sense of it: beside these words, or (when null) always. */
  context: Set<string> | null;
  /** A source plainly in the other sense. */
  other: RegExp;
}

const SENSES: Sense[] = [
  { word: stem("cpr"), context: null, other: /\b(railway|railroad|canadian pacific|locomotives?|rail line|freight)\b/i },
  {
    word: stem("generator"),
    context: stems(
      "safe safely safety power cut outage blackout backup portable petrol diesel fuel use run running carbon monoxide home house",
    ),
    other:
      /\b(function generator|signal generator|random( number)? generator|code generator|pwm|waveform|pulse generator|tone generator|generator functions?|python|javascript|yield)\b/i,
  },
  { word: stem("stroke"), context: MEDICAL, other: /\b(two[- ]stroke|four[- ]stroke|pistons?|swimming|golf|brush ?strokes?)\b/i },
  { word: stem("shock"), context: MEDICAL, other: /\b(shock absorbers?|suspension|dampers?)\b/i },
  // Bleeding on its own is a person's ("bleeding wont stop"); "bleeding brakes" names the other sense and is taken at its word.
  { word: stem("bleeding"), context: null, other: /\b(brakes?|brake fluid|radiators?|bleed valves?|bleed screws?|hydraulic)\b/i },
];

export interface Intent {
  medical: boolean;
  howTo: boolean;
  /**
   * It asks how to do something or what to do ("how to change a car battery", "how do I…", "what to do for a burn",
   * "treat a burn"), not how something works or how long, much or many (query.ts `asksWhatToDo`): practical guidance answers it, and an
   * encyclopaedia's article on the thing does not (`saysWhatItIs`).
   */
  practical?: boolean;
  vehicle: boolean;
  safety: boolean;
  /** Ambiguous words of the question in the household's sense, with the pattern of the other sense. */
  senses: Array<{ word: string; other: RegExp }>;
  /** The question's words, stemmed. */
  stems: Set<string>;
  /** What it is about, stemmed: its words without those that say what to do ("take", "treat", "stop"). */
  about?: Set<string>;
  /** The subjects it is about (kiwix/routing.ts `TOPICS`), by id. Empty when its words name none. */
  subjects?: Set<string>;
  /**
   * It asks what to do about an injury or an illness: medical by a word of its own, and either practical ("what to do
   * for a burn", "how to treat hypothermia"), or asking for first aid or treatment ("first aid for a sprained ankle",
   * "sunburn treatment"), or only saying that someone is hurt now ("someone is choking", "bitten by a snake"). Not
   * "signs of hypothermia", "snake bite" or "first aid kit list". What a first aid source answers (`SAYS_WHAT_TO_DO`).
   */
  whatToDo?: boolean;
  /**
   * What a passage must be about to say what to do about it, stemmed: `about` without "someone" and the like, without
   * "won't" and its like, and without the words "first aid". A passage lacking another word of the question can still
   * say what to do about it ("apply direct pressure" for "bleeding wont stop"); one lacking a word of this cannot.
   */
  subject?: Set<string>;
}

/** What kind of question it is, from its words. */
export function intentOf(query: IntentQuery): Intent {
  const words = query.words.flatMap((word) => word.toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter(Boolean);
  const stemmed = words.map((word) => stem(word));
  const has = (set: Set<string>) => stemmed.some((word) => set.has(word));
  const phrase = words.join(" ");
  const ignored = query.ignored.map((word) => word.toLowerCase());
  const typed = [...words, ...ignored].join(" ");
  const senses = SENSES.filter(
    (sense) =>
      stemmed.includes(sense.word) &&
      (sense.context === null || stemmed.some((word) => word !== sense.word && sense.context!.has(word))) &&
      // "CPR railway" is about the railway.
      !sense.other.test(typed),
  ).map((sense) => ({ word: words[stemmed.indexOf(sense.word)]!, other: sense.other }));
  const practical = query.practical ?? false;
  const medicalByWords = readsMedical(
    stemmed,
    query.typed
      ? query.typed
          .flatMap((word) => word.toLowerCase().split(/[^\p{L}\p{N}]+/u))
          .filter(Boolean)
          .map((word) => stem(word))
      : stemmed,
  );
  const about = new Set(words.filter((word) => !ACTION_WORDS.has(word)).map((word) => stem(word)));
  // What it is about, without whoever it is ("someone"; a child is kept: what to do for a child is not what to do for
  // anyone), without "won't" and its like, which say only that something is wrong, and without the words "first aid".
  const subject = new Set(
    query.words
      .filter((word) => !/['\u2019]/.test(word))
      .flatMap((word) => word.toLowerCase().split(/[^\p{L}\p{N}]+/u))
      .filter((word) => word && !ACTION_WORDS.has(word) && !ANYONE.has(word))
      .map((word) => stem(word))
      .filter((word) => !(phrase.includes("first aid") && FIRST_AID_WORDS.has(word))),
  );
  // Every word typed, the small ones too, whole ("wont" is read "won't"). As typed, not their other forms: "snake
  // bite" does not say anyone was bitten.
  const said = [...(query.typed ?? query.words), ...ignored].flatMap((word) => word.toLowerCase().split(/\s+/));
  const whatToDo =
    medicalByWords &&
    subject.size > 0 &&
    (practical || phrase.includes("first aid") || said.some((word) => TREATING.has(word) || PEOPLE.has(word) || HAPPENED.has(word)));
  return {
    medical: medicalByWords || phrase.includes("first aid"),
    howTo:
      ignored.some((word) => HOW_WORDS.has(word)) ||
      (ignored.includes("what") && ignored.includes("do")) ||
      (stemmed.length > 1 && ACTION.has(stemmed[0]!)),
    practical,
    vehicle: has(VEHICLE),
    safety: phrase.includes("carbon monoxide") || (has(HAZARD) && has(SAFETY)),
    senses,
    stems: new Set(stemmed),
    about,
    whatToDo,
    subject,
    subjects: new Set(TOPICS.filter((_, index) => stemmed.some((word) => subjectStems[index]!.has(word))).map((topic) => topic.id)),
  };
}

/** True when the intent asks for nothing to be adjusted. */
export function plainIntent(intent: Intent): boolean {
  return !intent.medical && !intent.howTo && !intent.vehicle && !intent.safety && intent.senses.length === 0 && !intent.subjects?.size;
}

/** True when `collection` is plainly about a subject, and none of the question's: "Radio communications" for a car question. */
function offSubject(intent: Intent, collection: string | null): boolean {
  if (!collection || !intent.subjects?.size) return false;
  const about = TOPICS.filter((topic) => topic.archive.test(collection.toLowerCase())).map((topic) => topic.id);
  if (about.length === 0 || about.some((id) => EVERY_SUBJECT.has(id))) return false;
  return !about.some((id) => intent.subjects!.has(id));
}

/** True when `collection` is for the whole household (preparedness, outdoors, repair, water): about every question. */
function forEveryQuestion(collection: string | null): boolean {
  if (!collection) return false;
  return TOPICS.some((topic) => EVERY_SUBJECT.has(topic.id) && topic.archive.test(collection.toLowerCase()));
}

/**
 * Asked how to do something or what to do (`Intent.practical`), whatever the subject, an encyclopaedia's article says
 * what the thing is (`SAYS_WHAT_IT_IS`): its title naming the thing does not make it the answer, and for an injury or
 * an illness it is not favoured as a medical source. Practical guidance (a manual, a guide, questions and answers,
 * first aid) says what to do. Asked how long, how much or how something works, an encyclopaedia is judged as any source.
 */
export function saysWhatItIs(intent: Intent, source: Pick<IntentSource, "collection" | "article">): boolean {
  return Boolean(intent.practical) && Boolean(source.article) && ENCYCLOPAEDIA.test(source.collection ?? "");
}

/** How a result's score is adjusted for the kind of question, and why. */
export function adjustFor(intent: Intent, source: IntentSource): IntentAdjustment {
  if (plainIntent(intent)) return { factor: 1, notes: [], trusted: false };
  // What kind of source it is: a reference article by its collection; one of the person's own by that, its tags, and
  // the words of its title that are not the question's ("First aid manual" for "rescue breaths" is a first aid source;
  // "Electric car battery chemistry" for "car battery" is not a vehicle source by saying "car").
  const ownTitle = source.article
    ? ""
    : source.title
        .split(/([^\p{L}\p{N}]+)/u)
        .map((part) => (intent.stems.has(stem(part.toLowerCase())) ? " " : part))
        .join("");
  const kind = [source.collection ?? "", ...source.tags, ownTitle].join(" \n ");
  let favour = 1;
  const kinds: string[] = [];
  const trusted = intent.medical && (MEDICAL_SOURCE.test(kind) || firstAidSource(source));
  const aboutOnly = saysWhatItIs(intent, source);
  // A first aid source is told from a nursing textbook or a surgical manual filed beside it: both are favoured, and
  // each is called what it is.
  const firstAid = intent.medical && !aboutOnly && firstAidSource(source);
  if ((trusted && !aboutOnly) || firstAid) {
    favour *= 1.25;
    kinds.push(firstAid ? "first aid source" : "medical source");
  }
  if (intent.safety && SAFETY_SOURCE.test(kind)) {
    favour *= 1.25;
    kinds.push("safety guidance");
  }
  if (intent.vehicle && VEHICLE_SOURCE.test(kind)) {
    favour *= 1.2;
    kinds.push("vehicle source");
  }
  if (intent.howTo && HOW_TO_SOURCE.test(kind)) {
    favour *= 1.1;
    kinds.push("how-to source");
  }
  // The strongest reason is said; two would make the line long and say little more.
  const notes = kinds.length > 0 ? [`favoured: ${kinds[0]}`] : [];
  let factor = Math.min(MOST_FAVOUR, favour);
  const shown = `${source.title} \n ${source.collection ?? ""} \n ${source.text ?? ""}`;
  const namesIt = () =>
    source.title
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .some((word) => intent.about!.has(stem(word)));
  if (offSubject(intent, source.collection)) {
    factor *= OTHER_SUBJECT;
    notes.push("on another subject");
  } else if (
    intent.medical &&
    intent.practical &&
    intent.about?.size &&
    !MEDICAL_SOURCE.test(kind) &&
    !forEveryQuestion(source.collection) &&
    !namesIt()
  ) {
    factor *= NOT_A_MEDICAL_SOURCE;
    notes.push("not a medical source");
  }
  if (trusted && source.article && intent.about?.size && !namesIt()) {
    factor *= NAMES_ANOTHER;
    notes.push("about something else");
  }
  if (aboutOnly) {
    factor *= SAYS_WHAT_IT_IS;
    notes.push("says what it is, not what to do");
  }
  let otherSense = false;
  for (const sense of intent.senses) {
    if (sense.other.test(shown)) {
      factor *= OTHER_SENSE;
      notes.push(`another meaning of “${sense.word}”`);
      otherSense = true;
    }
  }
  // The answer to a question asking what to do about an injury: a first aid source whose passage says what to do.
  if (intent.whatToDo && firstAid && source.saysWhatToDo && !otherSense) {
    notes.push("says what to do");
    return { factor, bonus: SAYS_WHAT_TO_DO, notes, trusted, otherSense };
  }
  return { factor, notes, trusted, otherSense };
}

/** A score with an adjustment applied: what is added first (`IntentAdjustment.bonus`), then the factor (`adjusted`). */
export function applied(score: number, adjustment: Pick<IntentAdjustment, "factor" | "bonus">): number {
  return adjusted(Math.min(1, score + (adjustment.bonus ?? 0)), adjustment.factor);
}

/**
 * A score adjusted, on the same 0–1 scale, to three places. Lowered, it is multiplied.
 * Raised, it is multiplied too, but never by more than it lacks of full marks divided
 * the same way: 0.4 × 1.25 is 0.5, while 0.9 rises only to 0.92. A favoured result never
 * reaches 1, and two results the words put far apart stay apart.
 */
export function adjusted(score: number, factor: number): number {
  const value = factor <= 1 ? score * factor : Math.min(score * factor, 1 - (1 - score) / factor);
  return Math.round(Math.max(0, value) * 1000) / 1000;
}
