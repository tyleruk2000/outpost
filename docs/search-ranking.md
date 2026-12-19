# How search ranks results

The order of a search's results, the sources it favours, and why each result is there. What the search box understands is in [Search](search.md).

Every result, whatever found it, is scored on one scale from 0 to 1, so a page of your
own and an article in a reference collection can be put in one order. Half the score is
how much of the query a result holds, rarer words counting for more; the rest is the
words in its title, how near together they are, whether they stand side by side in the
order typed, and how often they occur. Words held far apart count for less: a passage that
says "car" at its start and "the battery is flat" at its end is not about a flat car
battery, and says "All 3 words, far apart". An item is scored by its best passage and shows up
to three, with the words that matter marked; a PDF opens at that passage's page. Words
that only say what to do ("change", "keep", "put", "up") count for a little
less than what the question is about: a page on the spare wheel answers "put on the spare
wheel" though it never says "put". The exact weights are in [development/answers-and-search.md](development/answers-and-search.md#ranking-weights).

- **Places and repeaters** whose names match are shown apart, under **Places and
  repeaters**: after the results, or before them when what you typed looks like a name, a
  callsign or a frequency.
- **What is on this device comes first.** Catalogue entries would have to be downloaded,
  so on **Everything** they are listed last, under **Available to download**, after **In
  reference collections**.
- **One title, one row.** Results of the same title (an installed collection, the
  document made from one of its files and its catalogue entry) are shown once, best
  placed, with the others named under it: "Also in: Document, Radio manuals; Available to
  download". Reference articles are not joined this way.

## Favoured sources and other meanings

Words cannot tell that a first aid manual answers "rescue breaths" better than a hiking
forum using the same words. So, mildly, a medical question favours medical and first aid
sources, a question about generators, heaters, stoves or carbon monoxide favours official
safety guidance, a question about a car favours vehicle collections, and a "how to…"
question favours manuals, guides and questions and answers. A source's kind comes from
its collection, category, tags and title. These settle near ties; they never lift a poor
match over a good one.

For a medical question, an article in a medical collection whose title names nothing the
question is about counts a little less, and says "about something else": asked whether
paracetamol and ibuprofen can be taken together, the page on taking acrivastine with
other medicines mentions both, but is about acrivastine. A book or a manual is not judged
by its title this way.

The other way round, a collection plainly about another subject than the question counts a
little less, and says "on another subject": a radio manual for "car battery flat", a woodshop
forum for "first aid kit list". Collections for the whole household (preparedness, the
outdoors, repairs, water) are never another subject.

Asked how to do something or what to do ("what to do for a burn", "treat a snake bite"),
an encyclopaedia's article counts a little less, and says "says what it is, not what to
do": its article on a burn tells you what a burn is, and a first aid manual what to do
about one. Asked what something is, how it works or how long it takes, an encyclopaedia is
judged as any other source.

When such a question is a medical one, a result that is no medical source and names
nothing the question is about in its title also counts a little less, and says "not a
medical source": a note of your own with "burn" in a heading about something else, or a
chemistry handbook. A page of yours named for it ("Burns: what we do") is left whole,
since its title is all that says what a note is about, and so is anything tagged or filed
as first aid or medicine.

Asked what to do about an injury or an illness, a first aid source is told from a book
written for those who treat people for a living. The question may ask it outright ("what to
do for a burn", "how to treat hypothermia", "first aid for a sprained ankle", "sunburn
treatment") or only say what has happened ("someone is choking", "bitten by a snake",
"bleeding wont stop"); "signs of hypothermia", "snake bite" and "first aid kit list" do not
ask it. A source of your own titled or tagged first aid, and anything in a collection that
is first aid and nothing wider, says "favoured: first aid source"; a nursing or
pharmacology textbook or a surgical manual says "favoured: medical source", wherever it is
filed. Both are favoured as much as before. Until 19 December 2026 a leaflet and a nursing
textbook filed together under "Medicine and first aid" were both called a first aid source.

For such a question each result of your own shows first the passage that says what to do,
from where it begins to say so, and opens at its page: "Cool the affected part with cold
water…", not the page on how deep burns are, which says "burn" more often. A passage says
what to do when it gives at least two instructions ("Cool…", "Keep…", "Do not…", "seek
medical help", "immediately") within a few sentences of a word the question is about, and
holds everything the question is about: it may lack "stop", "someone" or "wont", which say
what to do, for whom, or that something is wrong, and not "snake" or "child". A long book is searched for such a passage beyond its
best by words. A result's score is still that of its best passage by words: only what is
shown changes. Measured on 19 December 2026 with a library made for it (a leaflet, a
nursing textbook and a surgical manual; a burn, a snake bite, choking and a broken arm): the
textbook's page of instructions is shown first for the question that asks what to do, and
its pages of description for "burn" alone. On a real library this could not be measured
before it ran there: what a server shows of its passages is all a recording holds.

A first aid source with such a passage is the answer, as an article whose title is the
question is, and is lifted by as much (0.15 added before it is favoured). It says "says
what to do". Both are needed: a first aid kit list that mentions burns is not lifted, and
neither is a surgical manual, whose instructions are for a surgeon. Measured on 19 December
2026. On the evaluation library, of 146 questions one changed, for the better ("bleeding
wont stop", the first aid manual first: nDCG@5 0.55 to 0.62), and every set's nDCG@5 and
success@3 stayed the same or rose (persona questions 0.656 to 0.661). On a real library's
recorded searches, put in the order its server would give them (165 questions, of which the
replay gave the server's own order for 150 with nothing changed, the burn question among
them to three places, and the other 15 are not medical), two changed: "what to do for a
burn" has the leaflet that says to cool it first instead of twelfth (0.06 to 0.47), and
"treat a burn" has it third instead of fifth (1.00 before and after); the persona questions
went from 0.781 to 0.812 and success in the first three from 85% to 92%, the everyday and
household questions stayed at 0.909 and 0.907, and none was worse. That library holds one
first aid source, a short leaflet: of fourteen further questions about injuries
("someone is choking", "how to stop severe bleeding", "broken arm what do I do") it holds
every word of only the burn question, so only that one moved. "How to stop severe bleeding"
does not find the leaflet's "Severe bleeding: apply direct pressure" because the leaflet
never says "stop", and "someone is choking" asks every result for "someone": words that say
what to do or who is hurt are still asked of every passage, which is the next thing to mend.

Some words have a medical sense and another. "Bleeding", "shock", "stroke" and "strain" are
taken as medical unless the question names the other sense: "bleeding gums" and "person in
shock" are medical, "bleed the radiator", "shock absorber" and "electric shock" are not.
Everyday verbs such as "cut", "set", "dress", "break" and "drain" count as medical only beside
the body or a person: "cut my hand on a knife" and "set a broken arm" are, "cut of beef",
"set the map" and "how to dress for winter" are not.

A few words have a strong other meaning: "CPR" in a railway history, a signal
"generator", the "stroke" of an engine, a "shock" absorber, "bleeding" brakes. When the
question is in the household's sense and a result is plainly in the other, it counts for
less. A question that names the other meaning ("CPR railway") is taken at its word.

## Why each result is there

Beside each result a few words say why: "All 3 words in the title", "All 3 words, side by
side", "All 3 words, far apart", "2 of 3 words, not “sand”", "also matched tire", "favoured: first aid source", "says what to do",
"another meaning of “cpr”", "Found by meaning".
