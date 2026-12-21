/**
 * The topics a household asks about: the vocabulary search and the reference collections share. Search reads what a
 * question is about from it (intent.ts), and the reference collections choose which archives to ask first
 * (kiwix/routing.ts). It lives here, with search, so that search needs nothing from the modules built on it.
 */

export interface Topic {
  id: string;
  /** Words of a question about it, as written; compared by stem. */
  query: string;
  /** What an archive about it says of itself. */
  archive: RegExp;
}

/**
 * The topics a household asks about, each with the words that show a question is about
 * it and the words that show an archive is. Kept short and plain; a question that fits
 * no topic still finds the general archives and those whose own words it uses.
 */
export const TOPICS: Topic[] = [
  {
    id: "medicine",
    query:
      "burn burns scald wound wounds bleed bleeding blood nosebleed cpr resuscitation hypothermia frostbite heatstroke dehydration " +
      "diarrhoea diarrhea vomit vomiting fever infection infected bite sting snake poison poisoning fracture sprain splint bandage " +
      "dressing medicine medicines medication dose tablet tablets symptom symptoms pain injury aid choking allergy allergic asthma " +
      "diabetes shock concussion rash pregnancy baby antibiotic paracetamol ibuprofen aspirin doctor hospital disease illness sick " +
      "headache cough cold flu heart stroke sunburn compressions breaths breathing unconscious recovery position carbon monoxide " +
      "splinter tick ticks lice",
    archive: /\b(medic|medicine|health|nhs|first aid|wikimed|clinical|nursing|drugs?\b)/,
  },
  {
    id: "vehicles",
    query:
      "car cars vehicle van truck lorry tyre tyres tire tires engine brake brakes clutch gearbox oil coolant radiator jump petrol " +
      "gasoline diesel exhaust spark alternator wiper wipers headlight motor motorbike motorcycle mot puncture driving",
    archive: /\b(motor|vehicles?|mechanic|cars?\b|automotive|trucks?\b)/,
  },
  {
    id: "bicycles",
    query: "bike bikes bicycle bicycles cycle cycling puncture chain derailleur spoke spokes saddle tube pedal",
    archive: /\b(bicycl|bikes?\b|cycling)/,
  },
  {
    id: "food",
    query:
      "food cook cooking recipe recipes bread yeast flour bake baking rice bean beans freezer freeze frozen fridge canning jar jars " +
      "pickle pickling preserve preserving dried meat fish egg eggs milk sugar salt flatbread soup stew vegetables " +
      "tinned canned ferment",
    archive: /\b(food|cook|recipe|kitchen|cuisine|canning|preserv)/,
  },
  {
    id: "water",
    query: "water purify purifying purification filter filtering filtration boil boiling bleach chlorine drinking well rainwater",
    archive: /\b(water|sanitation)\b/,
  },
  {
    id: "radio",
    query:
      "radio frequency frequencies channel channels antenna aerial mhz khz ham amateur callsign repeater repeaters vhf uhf hf morse " +
      "pmr446 cb transceiver",
    archive: /\b(radio|wireless|morse)\b/,
  },
  { id: "knots", query: "knot knots bowline hitch splice rope lashing", archive: /\b(knots?|rope)\b/ },
  {
    id: "outdoors",
    query:
      "fire camp camping tent hike hiking compass map navigation shelter survival wild bushcraft hypothermia matches tinder forage " +
      "foraging snow mountain",
    archive: /\b(outdoors?|scout|survival|camping|hiking|wilderness|bushcraft|nature)\b/,
  },
  {
    id: "garden",
    query:
      "garden gardening grow growing plant plants planting seed seeds soil compost potato potatoes tomato tomatoes vegetable vegetables " +
      "fruit tree trees prune blight pest pests weed weeds",
    archive: /\b(garden|plants?\b|agricultur|farm|sustainab)/,
  },
  {
    id: "repair",
    query: "fix fixing repair repairing broken replace replacing mend leak leaking dripping tap fuse socket wiring appliance",
    archive: /\b(repair|restart|fix|diy|how things work|mechanic)/,
  },
  {
    id: "electricity",
    query:
      "solar panel panels battery batteries charge charger charging voltage volt volts amp amps inverter usb circuit arduino led " +
      "resistor generator electricity electric wiring",
    archive: /\b(electronic|engineering|arduino|electric|solar|sustainab)/,
  },
  { id: "wood", query: "wood timber saw plane chisel joint joinery glue varnish", archive: /\bwood/ },
  { id: "printing", query: "print printer printing filament pla abs nozzle", archive: /\b3d print/ },
  { id: "brewing", query: "beer wine brew brewing fermentation mead cider hops", archive: /\bbrew/ },
  { id: "travel", query: "travel visit city airport border visa", archive: /\b(travel|voyage)/ },
  { id: "countries", query: "country countries population capital government economy", archive: /\b(factbook|countries of the world)/ },
  { id: "words", query: "meaning define definition word synonym spelling", archive: /\b(dictionary|wiktionary)/ },
  { id: "quotes", query: "quote quotes quotation saying proverb", archive: /\bquot/ },
  {
    id: "preparedness",
    query:
      "emergency prepare preparedness prepper disaster flood storm earthquake evacuation evacuate power cut outage blackout supplies " +
      "stockpile",
    archive: /\b(preparedness|prepp(er|ers|ing)|disasters?|emergenc\w*|survival)\b/,
  },
];
