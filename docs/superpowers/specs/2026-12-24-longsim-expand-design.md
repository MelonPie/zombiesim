# The settlement outgrows its house: a second one next door

Date: 2026-12-24, issue #5 (`LTS`). Moving away is #53 and waits for this one. #6 (society) comes after.

**(call)** marks what Claude decided and Alex has not discussed.

## Why

Alex wants to open /longsim in the morning and find that a society has formed, one that has outgrown its first
house. "They expanded or moved away": which of the two is up to them. This issue is the expanding.

Today nobody outgrows anything. The house has 6 beds and four rooms can be added; headless the median is 4 people
on day 10 and the end on day 18, on prod the four settlements that died out lasted 18 to 23 days. A stranger only
comes every 10 attacks. So growing is part of this issue.

## Goals

1. Settlements that do well grow, up to the 14 people there may be today.
2. They can take over the house next door, later the one on the other side as well: proposed, voted on, done by them.
3. Both houses are lived in: beds, chests, somebody's home, behind one wall.
4. One can see it: in the log, on the map, on each person.

Not in here: moving away (#53), the farm and the lonely house (#53), any other house of the village, giving a house
up again, building houses from nothing, more than 14 people. It must not fail by: a night without a wall because the
new one was begun, a room shut off by furniture, or settlements that die sooner because there are more mouths.

## Approaches

- **A. A new map for a move.** Least work, but no trek, no ruin, and nothing for expanding.
- **B. Copies of today's house** in a few places. All tables of `homeplan.js` stay valid; every home looks the same.
- **C. A few real places, lived in as they are.** Alex's choice: the two neighbours (here), the farm with its barn and
  the lonely house (#53). Where things stand is worked out from the rooms of each building. The most work, the most
  real. Taking *any* house was left out: most have no free ground round them.

## What was measured

`area: 'next'`, seeds 1 to 40, 80 houses: 8 to 12 m wide, 10 to 12 deep, 5 to 7 m from the home, 0 to 2 bedrooms.
- **They have a front door only**, towards the lane. The gardens cannot be reached from inside.
- **64 of 80 have 2 m or more of free ground beside them** (no lane, pavement or house), so a wall fits. In 38 of 40
  villages that is true of at least one of the two.
- **36 of 40 have room for three beds or more** beside the furniture (seeds 1 to 20, kitchen, bath and hall left out), without
  shutting anything off; 4 only for one or none.
- Inner walls are voxels (`vox.inner`), not boards: they stay where they are.

## Growing

- A stranger comes after `NEWCOMER` = 4 attacks (was 10); with fewer than `CREW` people after `NEWCOMER_SHORT` = 3 (was 5).
- With `CREW` or more there must be food for all (the test that is there) **and a free bed**. Without one the stranger
  moves on, and the log says why. Below `CREW` neither is asked, as today.
- Beds are only built while there are fewer than people, so there would never be a free one: `autopilot.js` builds
  one more than there are people, below the score of a bed that somebody lacks **(call)**.
- Attacks follow the number of the attack, not of the people. That stays.

## Deciding

Somebody proposes to take a house over when all of this holds:

- 7 people or more, or the stores over 90 % full and no further room fits (`annexFits`);
- the wall stands (`closed >= 0.9`), nobody died for a day, no attack is on;
- there is a neighbour that can be taken: 2 m of ground beside it, 3 m behind it, room for
  three beds **(call)**.

Anybody can propose, not only the leader. With a model it is a choice among their options, without one the most
ambitious proposes **(call)**. Everybody votes, by model while `Minds.spare()` allows it, else by character: bold and
ambitious for it, careful against it while the wall is thin, whoever has no bed for it. More than half decide.
Outvoted, the same house is not proposed again for two days **(call)**. Votes count for relations and trust as those
on a defence plan do. A rule on the vote share for plans applies here too.

With both sides possible they take the one with room for more beds **(call)**.

## Taking over, in this order

1. **Search it** (the normal loot job), and it is theirs: its name in the log and on the map changes.
2. **The leader draws a new plan** round all houses, voted on as always; without a leader or model by character.
   The plot now includes the ground of that house, and the checker demands that the outline holds both.
3. **The wall is built. The old one stands until the new one is closed**, as `obsolete` works today.
4. **A back door is knocked** into the garden wall of the new house, the way it is done for an added room.
5. **Only behind the closed wall they furnish it and move in**: beds first, then chests. Nobody sleeps there before.
6. **Who lives where**: two groups by their bonds, friends together, people who harmed each other apart, as many as
   there are beds. It is settled once; newcomers go where a bed is free. People sleep, rest and hide in their own
   house, and take any free bed when there is none.

If the takeover stalls (people died, no wood), it stays as it is and goes on later. Nothing is undone.

## In the code

- **The settlement is a list of buildings.** New `server/longsim/homes.js`: for the home and each taken house its
  footprint, doors, doorways, rooms as rectangles, places for beds and chests, windows, shelter. The home answers
  from `homeplan.js` exactly as before; a taken house from its own plan. `townBuilding` already hands out `doorways`
  and `bedrooms` as unlisted properties; all rooms are added the same way, so no layout, save or `MAP_VERSION` changes.
- `footprintsOf` and `coreOf` take the settlement instead of only the garden side. Beside a taken house the margin is
  2 m on the outer side instead of 3.
- **The yard follows from what is taken**: `Plans.yard` = the plot of the layout joined with the strip of each taken
  house, `centre` worked out anew. Never written into `layout.yard`.
- `MAX_WALL` is 140 m plus 40 for each taken house. `WALL_A_HEAD` stays.
- What names `'ls-home'` or `HOME` today has to ask the list: windows, posts, holes, broken doors, doors shut at
  night, shelter, panic, benches at the wall, `roomAt`, `_bedSpots`, `_roomSpots`, `byDoorway`, `loot` with
  `where: 'home'`, the prompts (`buildingsText`, the HOUSE line).
- `Plans.cutsOff` floods from the home's hallway and must reach the rooms of the taken house through the yard. A place
  for a bed or chest there is only used after it said yes.
- Saved: the ids of the taken houses, how far the takeover is, where each person lives, when it was last voted down.
  A save without these is a settlement with one house: `TOWN_V` stays, the run on prod goes on.
- No generated random numbers change: the village of a seed is the same as before.

## On the page

- Log: who proposed it and why, who voted how, each step, who lives where.
- Map: the name of the house changes from the family's to the settlement's, e.g. "second house (Weber)".
- A person's panel: "lives in the first house" / "in the second house". The models are told the same in words.

## How to tell it works

- `test/longsimExpand.test.js`: for both neighbours of twelve seeds, where the ground allows it: the outline is accepted,
  every room, bed and chest can be walked to, the way through the back door is free, nothing shuts anything off.
  The old wall protects (`enclosed()`) until the new one is closed. Votes with and without a model. Save and load in the middle of each step.
- 20 seeds, 20 days, no model, against the code before, on the same seeds: at least a third take over a house, and
  the median of days survived is not lower. Runs are noisy: one difference on one seed means nothing.
- A step takes no more than 10 % longer with one house **(call)**.
- If the third is not reached, only the numbers for strangers, beds and the proposal are tuned, never the attacks.
  If it still is not, that goes on the issue as a question.
- On prod: the running settlement goes on after the deploy.
