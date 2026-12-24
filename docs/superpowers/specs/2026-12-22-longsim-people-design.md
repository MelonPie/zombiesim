# Long time simulation: people, not a work crew (design, #2)

Talked through with Alex and approved by Alex on 2026-12-22. **(call)** and **(call, new)** mark what Claude
proposed and Alex approved with the rest; the numbers among them may be tuned, the decisions not.

#4 is done. What changed in the code since then is in the last section, the step by step plan in
`docs/superpowers/plans/2026-12-24-longsim-people.md`. Order of the issues: #4 → #7 (animals) → #2 → #5 → #6.

## Why

Alex wants to open /longsim in the morning and find that a society has formed: people who have outgrown
their first house, live by their own rules and have relations to each other. This issue makes the people
such a society can be made of. #5 lets them move or expand, #6 is the society itself.

What the seven recorded runs showed (5775 log lines):

- Of 797 spoken job choices 13 name another person and 12 hold a word of feeling (a word count, rough).
- Klaus died on day 2 of the run of 2026-12-22; four game minutes later Otto proposed a gate. Only Otto has
  a memory of it, because `_buryDead` writes one only for those with a bond above 0.3 (all get one when it was
  the leader).
- `h.memory` (8 short entries, oldest dropped) reaches the prompts of elections, plan votes, refusals, groups
  and rules, not `_choose`, `_fire`, `_vote`, `_diary`, `_battle`, the plans or the leader.
- Models pick from the five best scored jobs, all of them useful work.
- Outside of votes and rules nobody answers anybody.

Research behind the concepts: memory with importance, reflection (Generative Agents, arXiv 2304.03442);
needs, emotion and closeness that change plans (Humanoid Agents, 2310.05418); models are by themselves too
cooperative and too alike (2605.12894), so differences must come from state and past, not from the prompt
"be human"; real people in disasters help each other more than they panic (Frontiers in Public Health 2024,
1396517). More human must not simply mean more conflict.

## Goals

1. Everybody has a past with a strength and a burden that both have an effect in the game.
2. Mood that follows from what happens and changes how they work, talk and obey.
3. Panic: some run even when somebody calls for help. It can cost a life, and people deal with it.
4. Memories weighted by importance, convictions drawn from them, both in every decision.
5. Conversations in which people answer each other and which change something.
6. Things to choose that are not work.
7. The relations shown on the page.

Non-goals: walking out for good, splitting up, moving (#5, #6); trades, property, customs (#6); anything
outside /longsim; new character models.

Anti-goals, a failure even if it works:

- **They never attack each other.** No weapon, no blow, no poisoned food.
- A camp that starves or bleeds to death because it is sad. Low mood slows, it never stops anybody.
- Everybody miserable all the time, or every talk a quarrel.
- Talks that eat the model calls, so that everyday choices or the leader fall silent.
- The game stepping in to save somebody from the effects of panic. Alex chose real consequences.

## Approaches

- **A. The models decide everything**, feelings included. Most freedom, but panic cannot wait seconds for an
  answer, it needs many times today's calls, and nothing could be tested without a model.
- **B. The code keeps the feelings, the models make the choices (Alex's pick).** Mood, fear and ties are
  numbers that follow from events. Models are told them in words, with memories and convictions, and choose
  from a wider list, talk, and form convictions. What a talk changes comes from a fixed list. Works without a
  model and is testable headless; elections and trust are built this way. Price: they can only do what is built.
- **C. The code decides, models only speak.** Cheap, but only sounds human.

How much weakness may cost: Alex picked "weakness can kill, and people deal with it" over "only colour" and
over "no safety net", tuned so that settlements last about as long as today.

## The design

### The past

One per person in `PEOPLE` (16), as data in `shared/longsimDefs.js`: a line of history the models are told,
one strength, one burden. Strengths and burdens each come from a small fixed set of effects, so that no
person needs code of their own. Examples that were shown to Alex:

| | Past | Strength | Burden |
|---|---|---|---|
| Otto | carpenter, smoker | builds faster | without cigarettes his mood sinks |
| Ilse | nurse who once lost a patient | treats wounds better | a death hits her twice as hard |
| Jonas | former soldier | rarely panics | sleeps badly after attacks |

- The builder writes the other 13, fitting the `trait` and `CHARACTER` that exist. Two to four of the 16 smoke.
  At least two pasts have a loss in them (family, home).
- `skill` exists already and makes people faster at one thing; a strength may build on it, but must not simply
  repeat it. Modest numbers: 10 to 25 percent **(call, new)**.
- **Cigarettes** are a new item of the simulation only (`NEW_ITEMS`, `LOOT`: car, drawer, desk; `SIZE` small).
  Rare: about one find of 3 to 6 in two days of looting for a crew of four **(call, new)**. One lasts a smoker
  half a day. Without one the mood sinks slowly to a floor, not to zero; after five days without the craving is
  over **(call, new)**, so that a burden can be overcome.
- A trade is known to all (`trait` is in the election prompt and the log today, that stays). The rest, the loss
  and the burden, others only learn in a talk or by watching **(call, new)**: keep it out of `trait`. The page
  shows it from the start.

### Mood

`h.mood`, 0 to 100, drifts to a resting value set by character. Events move it: hunger, thirst, little sleep,
wounds, a death (more for a friend), being left alone, a punishment, darkness, the craving; and upwards a meal
together, a talk that went well, an attack without a loss, a thing finished, being thanked, a quiet evening.

Low mood: work up to 20 percent slower **(call, new)**, more refusals (`politics.obeys`), shorter answers, more
wish to be alone. It never touches what is at or above `URGENT`. High mood: a little faster, steadies others.
After a death there is **grief** for one to three days, by closeness: it holds the mood down and offers
mourning as something to do. The model gets words for it, never numbers.

### Panic

A decision of the code, in `survivorAI.js` behind `world.sim`, taken when danger is near or somebody calls for
help. It rises with zombies close by, own wounds, darkness, low mood, a friend just killed; it falls with
boldness, a friend within a few metres, a weapon with rounds, nights survived. A roll per moment of danger, not
per tick, like `POLITICS.ROLL`.

- Whoever panics runs to safety (the house, else away from the zombies) for 4 to 12 seconds **(call, new)** and
  does not answer calls. No fighting, though hands still ward off what is at arm's length. Then they are
  themselves again and cannot panic for a while.
- Panic needs a movement of its own: `flee` shoots, heals, runs to a friend, never to the house, and throws
  when `threat` is null and a friend is near (panic can come from a call alone). The house by path if the way is
  clear, else away from the zombies (`backOff` looks only 6 m far). They must not run into zombies.
- Fear is catching only a little: seeing somebody run raises the chance, never beyond one step.
- Whoever saw it (`sees`) or was left alone remembers it; trust and liking suffer (`RELATE`, a stronger case of
  `harmed`). `Sim.bite` applies `harmed` to anybody near in `mind === 'flee'`, a tactical retreat included: panic
  gets a `mind` of its own, so that nothing counts twice. The one who ran feels guilt: a mood blow and a memory. If somebody died of it, both are far greater.
- Each attack survived without running steadies them for good, up to a limit.
- The log says it plainly: "Klaus panicked and ran. Ilse was calling for help."

### Memory and convictions

A memory is `{ day, text, weight 1-10, about: [names] }`. Weights are given by the code per kind of event.
At most 24 are kept **(call, new)**; the ones to go are the light and old ones. For a prompt pick the best six by
weight, age and whether they are about somebody present or involved, by plain names, no embeddings.

- **Everybody** remembers a death in the settlement, not only friends; so do births of rules, betrayals, rescues.
- Once a night each person draws one or two **convictions** from the heaviest memories ("Klaus runs when it
  counts", "Ilse always comes for me"): one model call each, or a sentence from a template by code. At most
  five, each about a person, the place or themselves. A new one may replace an old one on the same subject.
- A conviction about a person carries a sign (good, bad, neutral) and moves the bond a little.
- Memories and convictions go into every prompt a person gets: choice, evening, votes, elections, rules,
  talks, the plan, the diary, the leader's decisions. Today every prompt is put together separately; make
  `whoIs` and `memories` in `minds.js` the one place and use them everywhere (short in `_battle`).

### Conversations

Two people near each other with a reason talk. Reasons: something unsaid (saw them run, was rescued, a
theft, a death), a shared meal, watch together, the fire, somebody of low mood beside a friend.

- Two to four lines, alternating, **each line from the speaker's own model**, so two to four calls. The code
  settles the outcome from both: with their line each names a stance from a fixed list (warmer, colder, forgive,
  promise, tell, comfort, nothing), and it only counts for the one who said it. Nobody forgives or promises for
  the other **(call, new)**. Lines are shown over their heads, in the log as one entry, and turned to each other.
- **Outcomes** (fixed list, code carries them out): closer, further apart, forgiven, a promise, a secret told,
  a rumour passed on, comfort (mood), nothing. A promise is one of a few kinds the code can check (stand by me
  in the next attack, bring me cigarettes, take my watch); kept or broken becomes a heavy memory.
- **A rumour** hands a memory to somebody who was not there, marked as heard from whom. It may be wrong only
  when the one it comes from lied.
- Lying: **the code decides first** whether somebody denies (character, guilt, how close they are) and tells the
  model to **(call, new)**; what a model makes up by itself changes nothing. A denied thing is kept as a memory
  marked false, with its source. A witness knows better.
- Talks never happen during an attack and stop when one comes. They cost game time but no urgent work.
- Without a model, or without calls to spare, the outcome is chosen by character and the log has one plain
  sentence: "Otto and Klaus talked about the night at the south gate. They are closer."

### Things to do that are not work

New kinds of jobs beside the work in `autopilot.propose`, scored by mood, ties and character: sit with
somebody, mourn at a grave, look for cigarettes, smoke, stay away from somebody (choose work elsewhere),
apologise, thank, help a friend with their job, be alone for a while.

- `choices` offers three or four pieces of work **and** one or two personal things, if there are any that fit.
  All below `URGENT`; blood, hunger and holes come first as today.
- **Before the leader's orders?** `_nextJob` works off `h.todo` first; that stays, with one exception (Alex):
  a strong feeling (grief, guilt, a kept or broken promise) may put one personal thing before an order, at most
  once a day, never with danger known or anything at `URGENT`. The order stays on the list and it is **not** a
  refusal: no `refused`, no sulking. A strict leader may still like them a little less for it.
- At most a quarter of the daylight of a person goes to them **(call, new)**, none while danger is known.
- **Graves**: a death leaves a grave near the settlement (a mound with a cross of two boards), dug by whoever
  was closest to them **(call, new)**. Where no spot can be reached, a cross at the house wall is enough.
- **Taking in secret**: with low mood, craving or hunger and little loyalty somebody may take cigarettes or one
  portion of food from the stores. Stores show the lack; whoever saw it, or counts them (`organize`), may find
  out. What follows is under "Offences". Never medicine or ammunition
  **(call, new)**, and never when the food is under one day.

### Offences: theft and running away

Alex decided: theft can be punished, panic only where they made a rule about it; nobody chooses to panic.

- **The leader only knows what they saw themselves or what somebody reported.** Whoever witnessed a theft or
  somebody running can keep it to themselves, confront the person in a talk, tell a friend, or **report it to
  the leader** (Alex). Which one follows from strictness, liking, trust in the leader and what it cost; with
  calls to spare the model chooses. Reporting is a short talk with the leader. The one reported learns by whom
  and resents them; strict people think better of whoever reports, friends of the reported worse. While nobody
  leads, it is told to all at the fire instead.
- **Theft, proven** (seen by the leader, or reported by a witness): the leader may punish without the two refusals
  `Politics.punish` asks for. The first time a warning at most, the second up to half rations or the night
  watch, disarming from the third, banishment last of all; its other limits stay (five people, food, the
  punishment cap of a rule). A report from hearsay is no proof: it allows talking, not punishing **(call, new)**.
  Without a model `_leadByInstinct` does the same by strictness.
- **Running away**: no punishment unless a rule says so. New `RULE_KINDS`: `desertion` ("whoever leaves somebody
  behind gets X") and `theft` ("whoever takes from the stores gets X"), X from `PUNISH`; the rule then decides
  instead of the leader. Trouble of that kind makes them propose such rules by character as well.
- Punishing somebody for panic without a rule is refused with that reason, so that the leader can propose one.

### On the page

- A tab **Relations** on /longsim: everybody a circle, lines for liking, resentment and trust in the leader,
  thicker when stronger, one colour per kind with a legend; the dead stay for a while, pale. Clicking somebody
  shows past, mood, convictions, memories, who they are close to and why. Alex wants no mockups; the look is the
  builder's, in the style of the page.
- In the list of people: mood beside food and water, and what weighs on them in two or three words.
- The log gets the kinds `talk` (as whole conversations) and `feeling` (panic, grief, theft found out), both
  in the filter.

### Calls to the models

The cap stays at 260 an hour (`MIND.PER_HOUR`). Order when calls run short **(call, new)**: everyday choices
and the leader, then politics and rules (`spare()` as today), then talks, then convictions.

- Talks: at most 40 **calls** an hour (some 13 talks, three or four a day at normal speed), convictions at most 20;
  both also wait for `spare()`. Half of that with nobody watching. One talk with models at a time; all others
  that are due happen by character and get their plain sentence.
- Convictions ask a model only for people to whom something of weight 6 or more happened that day; otherwise a
  template, or none.
- The page can run at up to 16x while the caps are per real hour: talks go by character more often then. Fine.
- What a death needs does not depend on spare calls: that evening all who are awake sit together, and whoever
  speaks at the fire (`council`) speaks about it.

### Saving and the running settlement

All new state is saved per person in `snapshot` and has defaults in `_restore`: an old memory gets weight 4, a
missing mood the resting value, a past comes from the name. The banished keep theirs. **No run has to be ended
for this issue** (#4 will end the run anyway).

## How to tell it works

- Tests beside `test/longsim*.test.js`: every past has valid effects; mood never blocks an urgent job; panic
  ends, does not run into zombies, and is remembered by who saw it; a death is remembered by all; the heaviest
  memories survive 40 light ones; each outcome of a talk does what it says; a broken promise is noticed;
  a theft nobody saw stays unknown to the leader, a reported one can be punished, a run without a rule cannot;
  a feeling delays an order once a day and is no refusal; save and restore; everything runs without a model.
- **Survival, headless**: `node scripts/longsim.mjs 20` on the same 10 seeds before and after (recipe in the
  notes: `git archive` of the old commit beside the new one). The median of days survived and of people alive
  on day 10 may fall by at most 15 percent **(call, new)**. The spread is large, so add seeds before tuning.
- **Behaviour, headless over those runs**: panic happens in at least half of them and is not the cause of more
  than a third of the deaths; no person stays at the lowest mood for more than two days.
- **With the real models** on prod, in a throwaway container with a copy of the data (never the live run): read
  two days of log. A death is spoken about the same evening; at least a quarter of the spoken lines
  name another person; talks answer each other; no two people sound alike.

## Left to the builder

Exact numbers within the ranges, the wording of prompts, the other 13 pasts, file layout (a file of its own
for feelings and one for talks is sensible, `Sim.js` is over 1100 lines), the look of the tab.

## Checked against the code on 2026-12-24 (`4fd4f68`)

#4, #7, #24, #30, #31 and #33 are in since this was written. The design stands as it is; what changed around it:

- `_choose`, `_fire`, `_vote`, `_diary`, `_battle` still get no memories, `flee` still throws without a `threat` while a friend is near, and
  `Sim.bite` still counts every `flee` as `harmed`.
- **The fire** is a real thing now (`campfire`). Evenings and the talk about a death are held there, in the living room while there is none.
- **Everything is solid.** The cross of a grave is as well; its mound is only picture and lower than a step. So no new exception in `NOT_SOLID`.
- **Food** is counted with meat (`foodPoints`, `foodDays`), also for "never when the food is under one day". Raw meat is not stolen.
- **Personal things are drawn by chance, not by score.** Everyday work scores 70 to 77 all day; hunting at 44 never happened.
- **Twenty seeds** instead of ten before and after: ten were too noisy for #7.
- People who are not in `PEOPLE` ("Stranger 12") get a past by a hash of their name.

Plan: `docs/superpowers/plans/2026-12-24-longsim-people.md`.
