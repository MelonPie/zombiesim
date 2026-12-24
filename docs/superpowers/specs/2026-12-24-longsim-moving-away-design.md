# Long time simulation: the settlement gives up its home and moves away (design, #53)

Talked through with Alex on 2026-12-24. **(call)** marks what Claude proposed; the numbers among them may
be tuned, the decisions not. Waits for #5. The plan is written once #5 is Done, against the code as it is then.

## Why

A settlement for which things go badly should have another way out than dying where it stands. Moving is a
decision with a price that changes the story: relief, but most of what they built is lost, and the graves stay behind.

## The four steps

| Card | What it brings |
|---|---|
| #5 | the settlement grows and takes over the houses next door; its buildings become a list (`server/longsim/homes.js`) |
| #53, this one | places to live, and the whole group moves to one |
| later card 1 | the settlement splits, both places live on; visits, trade, moving across |
| later card 2 | the two become rivals: refusing, demanding, stealing, raiding |

What Alex decided for the later cards is at the end. Nothing in #53 may stand in its way.

## Goals

1. They can move to the farm (house, barn, fields) or to the lonely house, and live in the rooms as they are.
2. They move because things go badly, after somebody scouted the place, by a vote, for reasons one can read in the log.
3. It buys them time and costs them most of what they built.
4. The old home stays in the world as a ruin with its graves and what they left.
5. All of it works without a model.

Not in here: a second living settlement, people who stay behind, people fighting people, new buildings or a new map.

A failure even if it works: moving becomes the best answer to everything; they run away every time it gets hard;
they die on the way or in the first night because the move itself was badly made; the farm is a copy of the first house.

## Approaches

- **A. One settlement stays one `LongSim`; what exists only once goes into a thin layer above it.** Picked by Alex.
  The ~150 calls of `sim.crew()` keep their meaning "my people"; the ~30 uses of `world.sim` outside will ask
  whose settlement it is.
- B. One `LongSim` with a list of settlements inside. Every function would have to be told which one it is about.
- C. Two worlds. Nobody could really walk from one to the other.

The layer is built with the split, not here. For #53 it means: whatever belongs to a place hangs on the place, and
nothing new may count "all chests / graves / barrels in the world" as theirs.

## A place to live

A **place** describes ground and rooms: id, name, `centre`, plot, buildings with their outlines (`footprintsOf`),
rooms, doorways, spots for beds, chests and workbench, where to shelter, which side the lane is on. The first home
becomes one such place and must behave exactly as before. Build it on `homes.js` of #5 (footprints, rooms, doorways, beds,
ground of each building), do not write a second list. #5 leaves the first house at (0, 0) and still counts stores, barrels
and gardens over the whole world: freeing both from that is work of this card.

- **The farm**: house (12 x 10 m), barn (16 x 12 m, 20 m beside it), the fields behind. Beds go in the house, stores and
  workbench may go in the barn, the strawberry beds on the field soil. **(call)**
- **The lonely house**: one house of 12 x 10 m, fuller cupboards, smaller plot. Suits few people. **(call)**
- Spots come from the actual rooms: along the walls, clear of doorways and of the furniture that stands there, each
  reachable by a body (`cellFor`, `cutsOff`). What does not fit indoors goes into the yard or barn. A place says how
  many it sleeps; more than that is allowed and weighs on the mood.
- The plot is worked out from the layout without `rng`, so the world of a seed stays the same: no lake, no
  neighbour, no steep ground, at least room for the smallest wall `checkPlan` accepts.

Measured over seeds 1 to 12: farm 156 to 182 m from the first home, lonely house 159 to 205 m. A walk of about a
minute, some 1.5 hours of the clock.

## Why they move

`wantsAway` adds up, from what they know themselves **(call)**: deaths in the last five days, attacks that broke through,
little left to find within 60 m, food for less than a day, low mood. Against it: a good wall, full stores, graves
for those who were close to the dead, and character (bold and disloyal ones go sooner). One bad night is not enough.

- **Scouting:** a place can only be proposed when somebody has been there within the last three days **(call)**. A new job
  `scout` goes there by day, looks into the rooms and reports: how many dead, how many beds, what there is to find.
  Without having found the place (`map.places`) nobody can know of it.
- **Proposing:** anybody can, the leader included; also a group in opposition.
- **Voting:** like a new defence plan (`Politics.propose`), same share, same rule `planVote`. Prompts through
  `Minds.person`, or by character. Outvoted: not again for three days **(call)**.
- **Who was against** comes along in this card, with a grudge: less trust in whoever proposed it, a memory, a grievance.
- **Again** after ten days at the earliest, and never back to a place they gave up.
- Works with any number of people, one included.

## The move

1. **Packing**, the rest of the day of the vote: cook, bandage, fill backs and carts. Order **(call)**: medicine, weapons and
   ammunition, food and water, seeds, tools, then wood and nails for the first wall. Nothing is conjured along.
2. **Leaving** in the morning, all together, along the lanes and tracks. Only when nobody bleeds, no attack is expected
   before they arrive and it is light until well after. Otherwise the next morning; after three failed mornings it is off,
   and the log says why. Whoever is badly hurt is waited for.
3. **On the way** they stay together, the armed ones in front and behind. An attack on the way is fought where they are.
4. **Arriving:** the armed ones clear the house first, the others wait outside. Then the place is the home: stores go
   into the first chests, a new defence plan is drawn and voted on as after an election.
5. **The point of no return** is the departure. A save in the middle of a move goes on where it was.

## Afterwards

- **Three nights without an attack.** Then 40% of the usual number, back to all of it over eight days. Only the number
  drops: kinds and toughness go on by the attack counter (`_kind`).
- **Attacks come to where they live now**, from `TOWN.SPAWN` round the new centre, kept 8 m inside the edge of the map and
  never nearer than 50 m **(call)**. On the side of the edge the way is shorter, so the warning must still suffice: measure
  `noticed - t0` from every side.
- **The old home** is a ruin. The dead move in (as in a house of the centre), a few pieces of the wall fall every morning
  **(call)**, chests keep what was left. Going back for it is an ordinary trip with the ordinary limits (`backInTime`), and
  it competes with the other jobs. Nothing there counts as stock, bed, barrel or wall of theirs.
- **Graves** stay. Whoever was close to a dead person may wish to visit, by day; that is a trip.
- **Newcomers** come to the new place, the banished from before the move a day later, because they look at the old one first.
- **The page:** the picture follows the home, the old one keeps its name on the map; the log tells reasons, vote, departure,
  arrival. The Defence tab shows the place they live in.

## Where the first home is assumed today

`HOME`, `annexesOf`: `plans.js`, `defence.js`, `jobs.js`, `personal.js`, `Sim.js`. Distances from (0, 0): `trips.js`
(`tripTime`, `hoursTo`, `backInTime`), `jobs.js` (wood, loot, drops), `plans.js` (`place`), `Sim.js` (`_spawn`, `_newcomer`,
decoys). `Streets` takes the plot of the layout. `Stock.chests`, `barrels`, `gardens`, `countOf`, `benchFor` and `best` look
at the whole world. #5 changes part of it (`Plans.yard`, `rooms`, `houseAt`, `shelter`): search again before planning.
A settlement that took over neighbours (#5) leaves all of its houses behind when it moves.

## How to tell it works

- Tests over twelve seeds: at both places every bed, chest, bench and gate spot is reachable, a wall plan can be drawn and
  closed, attacks from all four sides arrive. A move from start to end headless. A save and restore in each phase.
- The first home behaves as before: compare headless runs of the same seeds before and after.
- Runs with a settlement in trouble: some move, some stay. Moved ones must not nearly all die within five days, nor
  live so much longer that moving is always right. The numbers go on the issue.
- A run saved before this goes on without a break (`TOWN_V` stays).

## For the later cards (decided by Alex)

**Split:** who wants to go goes, who wants to stay stays, both places live on. **(call, not objected to):** at least three on
each side, otherwise the minority comes along with a grudge; the stores are shared by heads, as far as they can be carried;
each place gets attacks sized by its people, the new one starts with the quiet nights; the run ends when both are dead.
They visit, trade, help, move across, and know of each other only what a visitor saw or told.

**Rivalry:** they can become enemies, step by step and each time for a reason they remember: refuse trade and turn visitors away,
demand, steal at night, raid armed after a vote (who is against may refuse to go). An apology, a gift or help calms it.
**People can die, but a raid is about supplies:** most break off when wounded, whoever gives up is spared, a death weighs heavily
on both sides. Nobody takes over the other place, and one raid cannot wipe it out. This lifts, between settlements only,
the rule of #2 that they never attack each other.
