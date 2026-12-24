# Naming craft

How `/name-search` makes names and how `/name-report` judges whether they're
clever. `src/quality.js` sets the floor: no made-up words, no altered
spellings, no filler. This guide is about the ceiling: the difference
between Best Service and Robinhood, which the floor grades about the same.

What we're after is a name made of words people actually say that rewards a
second look. The listener hears something familiar, then notices it's doing
a second job.

## 1. Build a word bank from the customer's world

Before writing a single name, list 25+ words and phrases from the brief:

- **Things** the customer touches, sees, or worries about (keys, the porch
  light, mail piling up on the step)
- **Actions**, what they do and what gets done for them (check in, walk
  through, keep an eye on)
- **The before and after**, the feeling that sends them looking and the one
  they want instead (a knot in the stomach → "it's handled")
- **Things people in this world say out loud** ("eyes on the place",
  "holding down the fort", "we do the legwork")
- **People** they'd trust with this (the neighbor, the night watchman, the
  caretaker)

Category words ("home", "watch", "care", "service") go in last. Every
competitor already has them, so a name built only from them can't stand
apart.

## 2. Generate wide, across every technique

Write 50+ raw candidates, at least five from each technique below. The
first idea in each technique is usually the one everyone would have; keep
going past it. Every word in every name must be one a stranger already
knows.

| Technique | How it works | Examples |
|---|---|---|
| **Bend a phrase** | Take a saying the customer already knows; use it whole or swap one word | Headspace ("in a good headspace"), Legwork ("we'll do the legwork"), Nextdoor |
| **A word doing two jobs** | One word that is literal about the product and figurative about the result | Hinge (what a door turns on, and what a relationship hinges on), Slack (slack in a line, and cutting someone some slack) |
| **An object as the promise** | A concrete thing whose picture carries the benefit | Lemonade (insurance for when life hands you lemons), Dropbox, Basecamp |
| **A character** | A person or role the customer would trust with the job | Robinhood (takes from the brokers, gives to the little guy), Oscar |
| **Say the action** | What the customer gets to do, as a verb | DoorDash, OpenTable, Snapchat |
| **An unexpected pair** | Two everyday words that rarely meet, at least one tied to the product | Mailchimp, Nerdwallet, Sweetgreen |
| **Insider words** | A word the trade says aloud that outsiders half-know | rounds, walkthrough, punch list |

Mixing is fine. Robinhood is a character *and* a bent story.

## 3. Words and shapes to treat as tired

Every AI naming pass reaches for the same words first. They aren't banned,
but a name leaning on one scores 0 on "stands apart" unless the name does
something unusual with it:

Haven, Harbor, Beacon, Compass, Anchor, Keystone, Summit, Apex, Pinnacle,
Elevate, Thrive, Bloom, Nest, Hearth, Nimbus, Lumen, Nexus, Vista, Horizon,
Zenith, Sage, True North, Spark, Pulse, Kindred, Bridge, Quest.

Tired shapes:

- **Category word + filler**: Home Watch Pro, CareHub, NameHQ, ShipNow.
  `quality.js` flags the worst of these filler words.
- **Category word + "-wise", "-works" or "-ly"**: Homewise, Carewise.
- **Two category words squashed together**: HomeCare, NameService. This
  describes the category, not this business.

## 4. Check every candidate

Run `node src/quality.js <all candidates> --json` first. It reads phrase
names of up to four words ("proof of visit", "fall for it"). Pass each
phrase as one quoted argument with its spaces, `"On the Record"`: typed
words are read as the words, while a squashed `ontherecord` makes it guess
the boundaries (and it guesses `onthere` + `cord`). Check its
`parts` for each name: if it split a name in a way no listener would (five
or more words, say), judge "heard once, kept" yourself and say why. Then
score each name 0–2 on five questions:

| Question | 0 | 1 | 2 |
|---|---|---|---|
| **Click.** Is there a second layer the listener discovers: a double meaning, a bent phrase, a story? | Just a label (Home Watch Pro) | A pleasant image | An "oh, I get it" moment (Robinhood for free trading) |
| **Points at the promise.** Does that second layer say something true about what the customer gets? | No second layer, or a pun about nothing | Loosely related | It *is* the benefit (Lemonade) |
| **Picture.** Does it put a concrete image in your head? | Abstract (solutions, smart, prime, nexus) | Vague image | You can see it (a mailbox chimp, a door dash) |
| **Heard once, kept.** Could a stranger hear it once over a bad phone line, spell it, and repeat it tomorrow? | `quality.js` grade D or F | `quality.js` grade C | `quality.js` grade B- or better |
| **Stands apart.** Next to the names competitors actually use, does it stand out? Name at least three you compared against. | Tired word or tired shape, or sounds like a competitor | Different, but in the same family | Nothing else in the category sounds like it |

The total, out of 10, maps to a letter grade:

| Total | 10 | 9 | 8 | 7 | 6 | 5 | 4 | 3 | 0–2 |
|---|---|---|---|---|---|---|---|---|---|
| Grade | A+ | A | A- | B+ | B | B- | C | D | F |

**The bar is 7.** Show 10 to 20 names that clear it. If fewer clear, write
more candidates until enough do; if they still don't, present fewer and say
so. Don't pad the list, and don't round a 6 up.

Be a hard judge on "click" and "points at the promise." Those are the two
questions a bland name can't fake, and a lenient score there is how Best
Service ends up on a shortlist.

## 5. Show the work

For each name that clears the bar, give:

- the name
- the technique it came from
- **the click in one sentence**: what the listener notices on the second
  look. ("Lemonade: what you make when life hands you lemons, and the last
  word you'd expect from an insurer.") If you can't write this sentence, the
  name has no click; score it that way.
- its score out of 10 and its `quality.js` grade

Then list every cut name in one line each, grouped by reason ("Tired word:
Harbor Watch, Beacon Home"). Nothing disappears silently. If you believe in
a cut name anyway, say so and keep it; the checklist is a tool, not a
verdict.
