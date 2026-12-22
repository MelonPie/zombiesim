# Long time simulation: leaders, trust and a defence plan of their own (design)

Asked for on 2026-12-22. Part of this was built before this document was written (see
"State today"); this document is what it is checked against, and parts may be rebuilt.
Calls marked **(call)** were mine, not Alex's.

## Why

Every settlement built the same fort: the shape of the wall, the gates, the trap rows, the
yard and the order of building were a template in the code, and the leader (a model) only
said *what* to build *on which side*. Alex wants the survivors to have "maximal control":
**we shape their personality, not their plan.** The leader draws the defence; the others
choose the leader, can outvote and disobey them; trust and punishment make a little
politics that one can watch and read about in the log.

Success: two runs look different and one can tell from the log *why* (who drew which plan,
who voted how, who refused what, who was punished). The settlement still survives about as
long as before. Failure: a camp that tears itself apart by rule (every night a mutiny), a
leader who starves or banishes everybody, plans nobody can build, or politics that eat all
the model calls so the everyday decisions stop.

Non-goals: survivors fighting or killing each other; politics in other game modes; a new
look for the walls themselves.

## Who decides what

- **The defence plan** (where the wall runs, gates, traps, outer ring, garden / barrel /
  tower spots, build order): the leader. Before there is a leader, the group (below).
- **Who leads**: the others, by election.
- **Whether an order is followed**: each person, from their trust in the leader and their
  character. The leader's orders are the jobs the leader model hands out (minds.js `_lead`).
- **Whether a new plan is adopted**: a vote of everybody.
- **Punishment**: the leader, from a fixed list, only for repeated refusal.
- **What the code still decides**: survival needs (bleeding, hunger, thirst, the fight
  during an attack), how things are walked to and built, and everything when no model
  answers (then by character: "instinct").

## Approaches considered

1. *More settings on the template* (size, aspect, gate count from the seed). Cheap, still the
   same fort. Rejected: it was the state before this change and Alex saw no difference.
2. **Chosen: a plan language the leader fills, checked and built by the code.** The wall is a
   closed line of straight runs (along x or z) given as corner points; gates, traps, outer
   ring, yard spots and an order list go with it. The code checks it, explains what is wrong,
   turns it into pieces. Everything that used to assume the square asks the plan.
3. *The wall follows the town* (taking in neighbouring buildings as part of the wall). Most
   organic, about three times the work, and the zombie attack logic, loophole posts and trap
   strip would all need rethinking. Not now.

## The defence plan

Format, as the model writes it and as it is kept (metres; x east, z south, north is -z):

```
{ "why": "...",
  "wall": { "corners": [[x,z],...], "gates": [[x,z],...], "loopholes": 2-4 },
  "traps": { "sides": ["north", ...] or ["all"], "rows": 0-2 },
  "outer": { "distance": 3-5, "sides": [...] } or null,
  "gardens": [[x,z],...], "barrels": [[x,z],...], "towers": [[x,z],...],
  "order": ["wall north", "gates", "gardens", ...] }
```

Rules the checker enforces (errors go back to the leader once, then their instinct plan is
used): 4-16 corners, every run along x or z and at least 3 m, no corner further than 22 m
from the middle **(call: the town now leaves 28 m free for every seed)**, no crossing, the
house and the rooms that can be added (x -11..11, z -14..14) strictly inside, at least one
gate on the wall and not at a corner. Gates are snapped onto the wall (up to 4 m); spots that
are not usable (outside, on the house, in front of a gate, overlapping) are dropped with a
note. Order steps: wall (optionally per side), gates, traps, outer, gardens, barrels, towers,
torches, beds; what is missing is appended.

How it becomes pieces: one piece per metre of wall, each run owning its starting corner
(corners get boards both ways on screen); loopholes every n pieces away from corners and
gates; trap rows 1.6 and 2.8 m outside the runs of the named sides, never in a gate lane or
inside a concave corner; outer barricades on the wall line moved out by `distance`, with a
3 m way left open in front of every gate. Piece ids carry side and position
(`ring:south:4_15`). A piece counts as built only if what stands there is of the kind the plan
wants; building over the wrong kind replaces it (half its material back).

The order: the first unfinished step gets +18 in the job ratings (autopilot), later
unfinished steps -10, and the current step is always on the list. **Never held back**: rain
barrels while water is short, gardens while food lasts less than 2 days, beds at night.
(Found while building: a careful leader's order put barrels fifth and people died of thirst.)

Changing the plan: pieces at positions the new plan shares stay. Pieces of the old plan that
the new one does not use are torn down only once the new wall is 97% closed. Until then people
walk through the gates that really stand (`openGates`), not the planned ones.

Placement in the yard and the house also checks that nothing is put in a doorway or a gate
lane, and floods the floor before anything goes in (`Plans.cutsOff`): nothing may cut off a
part of the house or yard (a tool shed in the living-room doorway once starved four people).

## The beginning: no leader

At founding every person proposes a plan drawn from their own character (below) and
everybody votes for the one that suits them best; the most votes wins **(call: without model
calls, so the first wall can start at once)**. The log says whose plan it is and why.

## Characters, memory, bonds

Each person has four values 0..1, written in words into every prompt about them:
**loyalty** (follows whoever leads / goes their own way), **boldness** (bold / careful),
**strictness** (rules are rules / lenient), **ambition** (wants to lead / does not).
They come from a table for the 16 people who can turn up, matching their written traits
**(call)**. Each person remembers the last 8 things that concerned them (elections,
refusals, punishments, deaths of friends) and has a liking of -1..1 for the others (who they
voted for, who punished them). Without a model these numbers decide by themselves.

Instinct plans by character: careful people draw bigger walls, two trap rows all round and an
outer ring; bold ones a tight wall, fewer traps, towers; farmers put the gardens first. About
four in ten cut one corner of the rectangle out (an L). Gates: one, two with boldness, a third
by chance, on random sides.

## The election

First election at dusk of day 2 **(call)**, by everybody alive, each may vote for
themselves. With models: one call per person (who they are, character, memories, the
candidates with trade, days, kills, jobs done) answering `NAME|WHY`. Without: a score from
what the candidate did, liking, similar boldness, ambition (the very ambitious vote for
themselves). Most votes wins, ties by kills. After an election no new one for a day.

When the leader dies nobody takes over; the next election comes 0.3 days later **(call)**.

## Trust

Each person except the leader has a trust 0..100 in the leader.
- At the election: 42 + 16 x loyalty, +14 if they voted for them, -6 if not, +20 x liking,
  kept between 10 and 90.
- Drifts slowly towards 48 + 14 x loyalty.
- After an attack: -9 per death (x (1.25 - loyalty)), +4 if nobody died and little broke.
- In the morning: -4 when hungry or food lasts less than 0.7 days.
- Plan votes: -3 for who voted no on a plan that passed; on a failed plan -1/+2.
- Punishments (below).

**Refusing orders**: below 40 trust, a leader's order may be refused with chance
(40 - trust)/40 x (1 - 0.6 x loyalty), +0.15 while being punished. Never refused: bandage,
eat, drink, treat, sleep, gear, anything during an attack. A refusal is logged, the leader
is told at their next decision, and with a model the person says why in their own words
(the decision itself is the numbers', the model only explains: one call per refusal).

**What a refusal costs (Alex: option B, "they sulk")**: whoever refuses does nothing for the
group for an hour of game time: they look after themselves (eat, drink, sleep, bandage, keep
themselves alive in a fight) and stand around otherwise. A camp with little trust is visibly
slower; that is what makes trust and punishment matter. The log and the card say who sulks.

**Recall**: at dusk, if more than half of the others are below 30 and the last election was a
day ago or more, they elect again (the leader may win again).

## Relations between them

The liking (-1..1) each has for each other one is a real relation, and it grows or sours with
what they live through together **(proposal)**:

| what happens | liking |
|---|---|
| working on the same job (wall, chopping, looting the same house) | + small, per job |
| one bandages, treats or saves the other in a fight | + big for the one helped |
| sitting by the fire the same evening, eating together | + small |
| voting the same way | + small; the other way: - small |
| refusing the same order, sulking together | + medium (solidarity) |
| one punishes the other, or votes to banish them | - big |
| one's carelessness gets the other hurt (bitten while the other ran off) | - medium |

Liking decides, with model or without: whom they vote for; how a plan of a liked leader is
voted on; whom a medic bandages first; which job they pick (a little more for jobs people they
like are doing); how a punishment of a friend sits with them (already above). With a model,
the friendships and grudges are in every prompt about them in words ("you like Ilse, who
bandaged you on day 3; you resent Greta, who put you on half rations").

## Standing together

When a leader's decision is refused by two or more people, or two or more voted no on a plan
that passed, those who share that grievance form a **group** around it, like-minded people
who act together **(proposal)**:

- They sulk together, and somebody who likes a member is more likely to refuse with them.
- One of them speaks for the group: the most ambitious among them. At the next dusk the
  speaker (model, or instinct by character) picks one thing to do:
  - **demand**: the leader is told what the group wants (take the decision back, a different
    plan, no punishment for one of them). The leader may give in (their trust rises) or not;
  - **counter-plan**: the speaker draws their own defence plan and everybody votes on it
    against the leader's;
  - **no confidence**: if the group is at least half of the camp, they force an election at
    once, without waiting for trust to fall below the line.
- Punishing one of them costs the trust of every member twice as much as of anybody else.
- The group falls apart when its members' trust is back above 50, when the leader gave in,
  or after three days.

The log shows who belongs to which group and what it wants; the Plan tab lists the groups.

## Their own rules (Alex)

The whole camp can give itself rules that **everybody** agrees on, at most **5**, and change
them later. They talk until all agree; the rules bind the leader as well.

**Where a rule comes from** **(proposal)**: anybody may propose one by the fire in the
evening (the evening call gets a `rule` field next to `wish`), more likely after trouble:
refusals, punishments, deaths, a plan voted down. The leader may propose one in their
decision. A proposal can be a new rule, a change of rule n, or dropping rule n; with 5 rules
a new one has to replace one.

**The discussion** **(proposal)**: one at a time, at most one started per evening.
1. Everybody answers `AGREE|why` or `OBJECT|what they would change`, in their own words and
   with their character, relations and memories in the prompt.
2. All agree: it is a rule. Otherwise the proposer rewrites it, taking the objections into
   account (one call), and everybody answers again.
3. After 4 rounds without everybody agreeing it is dropped for now ("no agreement on ...");
   the same thing may come up again after two days.
Each round is logged with what everybody said. Without a model: proposals come from
character (the strict want punishment rules, the careful a curfew), and each answers by how
well it fits their character and likings; an objection moves the rule's number towards the
middle (e.g. "two refusals" becomes "three") until all agree or the rounds are used up.

**What a rule does** **(proposal)**: a rule is words; the models read all of them in every
prompt and are told the others expect them to keep them. Where a rule says something the game
can make true, the judge (the model that already turns wishes into inventions) reads it as one
of a fixed list, with a number, and the code holds everybody to it; the Rules tab shows how the
game reads it. The list:

| kind | what the code then does |
|---|---|
| curfew | nobody is sent outside the walls at night |
| buddies | nobody goes looting alone: a second person is sent along |
| watch N | at least N on watch at night |
| no-punish-above X | no punishment harder than X (e.g. no banishment) |
| punish-ladder N, X | who refuses N times gets X, by the rule, not by the leader's mood |
| term N | a new election every N days |
| plan-vote P | a new defence plan needs P% (50-100) |
| shared-rations D | when the food lasts less than D days, everybody eats half |

Anything else ("we eat together", "nobody touches the bench without asking") stays words for
the models. Breaking a word-rule is not detected by the code; the models are told the rules,
and a person can bring a breach up by the fire like any grievance. No rule can switch off
eating, drinking, bandaging or defending: such a rule stays words, and the code ignores it.

**The page**: a **Rules** tab next to Plan: the current rules (wording, since when, who
proposed it, how the game reads it), the discussion going on now round by round, and the
rules that were changed or dropped.

## Punishment

Only for somebody who refused at least twice since their last punishment. The leader model
names it in its decision (`"punish":[{"who","how","why"}]`); a leader without a model punishes
by strictness. The list:

| | severity | what it does |
|---|---|---|
| warning | 1 | nothing but the note |
| watch | 2 | the next night on guard (sleep pushed back) |
| rations | 3 | food fills half as much for a day |
| disarm | 4 | their guns go into the stores for a day |
| banish | 5 | they leave with what they carry (may come back later as a newcomer) |

The punished lose 8 x severity trust and some liking for the leader. Each other person judges
it: severity - (offences - 1) - 2 x their strictness, +1 if they like the punished; above 1 it
was too hard and they lose 4 x that x (1.25 - loyalty) trust, otherwise they gain 2.

## Brakes (from the review of this document)

The rules above can feed on themselves. These keep them from it, all **(call)**:

- **Punishment cannot empty the camp.** No banishment while fewer than 5 live there; a
  banished person never takes the camp's last gun or last medkit (those stay). Rations are
  not given while the food lasts less than 2 days; a disarmed person gets their gun back
  the moment an attack is noticed. The extra chance to refuse while punished ends with the
  punishment.
- **A fresh leader starts above the line.** For half a day after an election nobody refuses,
  and nobody's trust starts below 45: losing a vote is not yet being against the winner.
- **Refusals are rolled at most once per person per 2 game hours**, not once per order, so how
  often orders come does not decide how disobedient a camp is. A second order within that time
  is followed or refused as the first was.
- **Blame follows the strength of the attack.** Trust lost per death is divided by how hard the
  attack was compared with the first ones (1 + wave/10), and no recall while an attack is going
  on or on the night after one with deaths: in a crisis they hold together first.
- **An election does not automatically bring a new plan.** A new leader may replan only if the
  last plan is at least 1.5 days old (or less than 30% of its wall stands); otherwise they keep
  it and may replan later like anybody.
- **Old pieces can be salvaged.** If the wood for the next stretch of the new wall is missing,
  old pieces the new plan does not use may be torn down for it even before the new wall is
  closed, starting with those furthest from the side the last attack came from.
- **A plan must be buildable.** The checker refuses a wall longer than 140 m (the old square
  was 120 m) and reports roughly what it costs; instinct plans stay within it.
- **Politics yield the model calls first.** When more than 70% of the hourly cap is used,
  elections, plan votes and refusal lines fall back to instinct; the everyday decisions keep
  their share. In an election every voter without an answer votes by instinct.
- **Groups cannot paralyse the camp.** At most two groups at a time, and nobody is in two.
  A forced election (no confidence) is not possible in the day after an election, and a
  counter-plan follows the same 1.5-day rule as the leader's plans. Sulking ends when an
  attack is noticed, for everybody.
- **Who comes back.** A banished person may return as a newcomer after 3 days or more, with
  their memory, likings and grudge: their trust in the leader who banished them starts at 20.

## Model calls

Rules: per round one call per person plus one rewrite; up to 4 rounds; one discussion at a
time, at most one started per evening; it yields the calls like the other politics (Brakes).
Election: one per person. Plan vote: one per person but the leader. Refusal: one line per
refusal. Defence plan: big model, up to two tries (second one with the errors). All go through
the existing hourly cap and fall back to instinct when no model answers. The leader's regular
decision prompt now also lists how each person stands to them and the current plan, and may
contain `punish` and `replan` (at most every 1.5 days).

## The page

Person card: a trust bar, punishment or recent refusals, the character and memory in the
tooltip. Status box: who leads, or when the election is. Plan tab: the defence plan in words,
whose it is and why, the order with the current step marked, the past leaders, the banished.
On the ground: the planned wall line, the outer ring dashed, the gates as rings. The log has a
"politics" filter. Clicking a person shows their model calls (built earlier).

## What ends

A run saved before this change cannot go on in the new town: at the first start it is recorded
as ended with a note, and a new run has to be started on the page (agreed by Alex). For tuning
the attack curve, the `run.json` of a run started after this change is used instead.

## State today (before this document)

Built and running headless, not committed: `server/longsim/defence.js` (checker, pieces,
square plan, plan in words), `server/longsim/politics.js` (all of the above), Plans / Sim / jobs
/ autopilot / streets switched to the plan, prompts and model calls, the page. Four 6-day test
villages after the thirst fix: all alive, one death on day 1 in one of them, 45-105 failed
jobs (higher than the 20-42 before this change; not yet looked into). Seven tests still assume
the square wall and a leader from day one.

## Left to the builder

The exact numbers above are first guesses to be tuned with headless runs; the wording of
prompts; how the plan is drawn on the ground; what goes into the log line of each event.

## Tuned (headless villages, seeds 801-804, 6 days; 12 days of 801 and 802)

- Their own plans draw `WALL_A_HEAD` = 30 m of wall a head (108-120 m for four), shared between
  width and depth by each person's draw; how careful each one is moves ±0.25 per run. With
  "careful = a wide wall" every founding plan was 140 m and four people could not hold it.
- A step of the order, once done, stays done until it falls well back (wall under 80%, traps or
  barricades under half): at 97% a wall damaged every night held the traps back for good.
- Beds go in front of and behind the house where the yard beside it is too narrow.
- Outside the wall, the way to its far side runs round its corners, 3.4 m out (one gate).
- A street corner once passed stays passed for that job (they shuttled at the ring road).
- Result, new against the code before this change on the same seeds: failed jobs 10-44 against
  15-47, traps on day 6 47-74 against 17-39, deaths in 3 of 10 runs against 2 of 9. The code
  before lost people on seed 803 in 4 of 5 runs, so "at most one death in four villages" was never
  met; it is read against that. An election in every run on day 2, a rule by instinct in both
  12-day runs, founding plans that differ by seed.
