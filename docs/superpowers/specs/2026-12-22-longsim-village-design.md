# /longsim: a village round a common, in wild country — design

Date: 2026-12-22, issue #4. Order of the issues: **#4** → #7 (animals) → #2 (people) → #5 (outgrow the
house) → #6 (society). Example maps of two runs: `2026-12-22-longsim-village-map.png` beside this file.

Decided by Alex unless marked **(call)**: those are Claude's and may be changed by the builder for a reason.

## Why

Alex: the base plan should not be as fixed as it is; now there is a designated area in the middle of the
city to build and grow trees in, which does not look like a city. The map can be twice the size, with the
town in the middle and wild country around it. The start should look like it is just a house in the village.

## Goals

1. **An ordinary house.** The home is one house in a row, with neighbours on both sides, a street in front
   and gardens behind.
2. **A new village**, drawn from scratch: bent lanes round a common with a church and a pond.
3. **The joined back gardens are the settlers' ground**, about 40 × 25-28 m, in another shape every run. What
   grows and stands there can be cleared.
4. **Every run is a different place.** The rooms inside the home stay the same.
5. **Wild country** out to 250 m from the home (the map today ends at about 125 m), with places worth the walk.

## Non-goals

- Animals, hunting, cooking (#7). Living in another house or taking over the neighbours' (#5).
- Other floor plans for the home. Drinking from or fishing in the lake and the pond.
- Turned houses: the walls are voxels, so buildings stand square to the grid and in steps along a slanted lane.
- Any change to the other game modes.

## Anti-goals (a failure even if it works)

- The home still looks like the one place that was kept free.
- People or the dead get stuck in the lanes, between the houses, or on the long ways into the country.
- Settlements die sooner because the ground is tighter, or never leave the village because it is too far.
- Every run has the same outline of common and gardens, only mirrored.

## Approaches

- **A. Turn the square inside today's ring road into a block of houses.** Least risk; the streets stay at right
  angles. Recommended by Claude, not chosen.
- **B. A new village with bent lanes (chosen by Alex).** Looks best. Replaces a town generator that works; the
  finding of ways along the streets has to be proven again.
- **C. Only put neighbours and hedges into the square.** The home would still stand alone in the middle.

Of three kinds of village shown as maps (street village, village round a common, grown village) Alex chose
the **village round a common**.

## The village

Written anew in `shared/town.js` (`generateTown`). The drawing of single buildings (`housePlan`, `shopPlan`,
`marketPlan`, `schoolPlan`, `barnPlan`, `townBuilding`, `furnish`) stays as it is. Deterministic from the seed.

- **The home stays at (0, 0)** with its doors to the north and south: all of `server/longsim/` measures from there.
- **The common** lies on one side of the home, north or south by the seed: a closed ring of lane of 6 to 10
  corners, 90-130 m long and 45-80 m deep, green inside, with the church and a pond. The home looks onto it
  across the lane.
- **Lanes.** Two roads lead from the common out of the map, one to each side; two to four smaller lanes leave
  it elsewhere, one on each side of the home's gardens. The open ones are polylines with bends of at most 50 degrees,
  the corners of the ring may be sharper.
- **Houses** stand along all lanes, close at the common, further apart outwards, the last about 105 m out. The
  four shops stand within 60 m, the supermarket (with its car park) and the school at the edge of the centre.
  40 to 65 buildings.
- **The row of the home**: a neighbour on each side with 5 to 7 m between the walls, others next to them. Closer does not
  work: a plan needs 3 m of its own beside the house (`coreOf`), and the plot keeps 2 m off the neighbours.
- **In front of the home**: about 4 m of front garden, a pavement, the lane. Its near edge is about 6 m from the door.
- **(call)** Parked and abandoned cars, street lamps, benches, bins, a bus stop and hydrants as today, along the
  new lanes, never on a corner walkers turn at.
- **(call)** The church is a brick building of its own kind (`church`): one hall with pews, higher than a house.
  Its looks are drawn in code like the other town furniture. No Meshy credits are spent on this issue.

### What differs from run to run

The side the common lies on, its outline, church and pond, number and course of the lanes, who the neighbours
are and what their houses look like, the shape of the gardens and what grows there, and where everything lies in
the country. Two seeds must not give the same garden outline.

## The gardens: the ground of the settlement

`layout.yard` becomes `{ garden: 'north' | 'south', plot: [[x, z], ...], centre: [x, z] }` in place of `{ edge }`.

- `plot` is a rectilinear polygon on whole metres, 6 to 12 corners. It holds the home, the strip in front of it
  up to the lane, and the gardens behind: 38-52 m wide, 25-34 m deep behind the house. It keeps 2 m off
  every other building. Its area is at least 1000 m² behind the house, so that every plan people make today has room.
- **What stands there at the start (call)**: hedges between the old gardens, with gaps a body fits through; one
  or two sheds; four to eight fruit trees; old vegetable patches (soil, only a look). One can look over a
  hedge but not walk through it; the dead can chew through it.
- **It can be cleared**: a new job `clear` takes away a hedge (1 wood a piece) or a shed (6 wood, 2 nails). Fruit trees
  are felled like any tree. People clear by themselves what stands on the next piece they want to build, and when
  wood is short. A piece of the plan blocked by a hedge must never count as impossible.

### The defence plan

- `AREA`, `FREE` and the `28` in the prompts go. `checkPlan` tests corners against the plot instead; an error names the
  plot's nearest corner. An outline that runs into the neighbours' ground is trimmed to the plot with a note, because models
  like to draw plain rectangles. `perimeterOf`, the flood of `Plans._standing`, `Plans.cutsOff` and the page use the bounds of
  the plot, no longer a square round (0, 0).
- **The outer ring may stand outside the plot**, on the lane in front too: people who block a street look right.
  It leaves its ways open as today. Pieces that would stand in a building, a car or a lamp are left out.
- **Sides count from the middle of the yard** (`centre`), not from the house: `sideAt`, the pieces `_order` aims at
  (`off(q) < 9`), the gathering place of a swarm (33 m today), the 48 m in `_defence`. A swarm gathers on open
  ground outside the plot on its side, never in a house.
- `planOf` (plans by character, without a model) fits its outlines into the plot; `WALL_A_HEAD` and `MAX_WALL` stay.
- The prompt gives the plot's corners, says which side is the street and which the gardens, names the
  neighbours' houses with their rectangles, and what still stands in the gardens.

### The four rooms

All four now lie on the garden side, because the lane is in front. The two against the house stay where they are
today (southwest and southeast, or northwest and northeast). The other two are a second row behind them, reached
through the first room's yard doorway, which `annexes` already leaves open. A second room can only be built once
the first of its side is done. `coreOf` follows: about 14 m deep on the garden side for the first row, 19 with the
second. **(call)** A plan only has to hold the first row; `annex` says "no room inside the wall" for the second
where the wall is tighter.

## The country

From the last houses to 250 m. Ground flat out to the corners (`terrain.hill.flat` grows with it).

- Always there: two or three **forests**, a **lake** (about 80 × 50 m), at least two **meadows**, a **farm** with
  barn and fields, a **lonely house**, a **hunting lodge** at the edge of a forest. Tracks from the ends of the lanes
  lead to each of them. At least one forest begins within 130 m of the home.
- **What is worth the walk (call)**: farm: seeds, food, saplings, as today. Lonely house: mixed finds, more than a village
  house. Hunting lodge: a gun locker, ammunition, a bench. **Few dead**: farm and barn as today, lonely house and
  lodge 0 to 2 each.
- **The lake and the pond** are solid for everybody, do not block sight, and are only a look otherwise.
  They are drawn as still water, not through the water simulation.
- **Trees**: 1000 to 1600 in all (today about 350), thick in the forests with gaps a body walks through.
- For #7: the layout names its areas (`areas: [{ kind: 'forest' | 'meadow' | 'field' | 'lake', ... }]`) so that animals
  can be put there later. Nothing uses it yet except the names in the log and on the page.

### Long ways

- `Streets` takes any polylines already. The tracks join it, so everybody walks along lanes and tracks and only
  searches the last bit. No place somebody has work at may be further than 60 m from a node of that net, or
  the search has to manage it: the test below decides.
- `yard.edge` in `Streets.via` and `setGates` becomes "inside the plot".
- `chop` looks at trees out to 240 m instead of 95 m, nearest first as today.
- **Back before dark (call)**: a job outside is only taken when the way there, the work and the way home fit before
  dusk, with a reserve. An urgent need still overrules that. The leader's report says how far a place is, in hours.
- **Attacks start 112 m out, as today**, on the asked side, on free ground outside houses, lake and pond. They come through the
  lanes, or over the fields to the gardens.

## Everything else it touches

- `planttree` picks places inside the plot, outside the wall line, never on a road or path (#3 stays open: that
  is the rule for every mode).
- `World.tick` lets the dead of far houses sleep as today. The two houses next to the home start **without
  dead (call)**: otherwise they wake at the first work in the garden.
- `SIM.LURK` and `LOOT` get entries for church, lodge and lonely house.
- **Bent lanes as paint**: `layout.paint` holds rectangles and goes to every client. A bent lane would be hundreds of
  them, so lanes are better sent as lines with a width and turned into cells where `makeVoxContext` builds its paint
  map. A lane must look like an even band, without gaps.
- **The page**: the camera can go anywhere on the map, and the ground is drawn wherever it looks. The defence plan and
  the status show the new sides. Place names in the log: the church, the lodge, the farm.
- `TOWN_V` becomes 4. **The run that is going on ends when this is deployed**, with a note in Past, as at the last
  rebuilding of the town. Ideas and past runs stay.
- `CLAUDE.md`: the paragraphs on the town, the yard and the house are rewritten.

## How to tell it works

Tests, for at least 12 seeds:

- Every container, every place the dead stand and every shop can be walked to from the home's door, the lodge, farm and
  lonely house included, by the real walk (`walkTo` with `Streets`), and back again.
- An attack from each of the four sides reaches the home or its wall within `SIM.LIMIT`.
- The gardens: plot 2 m off every other building, at least 1000 m², no two of the 12 alike; the plans of every
  character pass `checkPlan`; a model's plan with corners on the plot's edge passes.
- A piece of wall planned through a hedge gets built. All four rooms get built.
- Nothing solid stands on a lane's middle line except cars; no house on a lane, in the pond or in the lake.
- The old tests of walls, gates, posts and saving go through, adapted to the plot where they assume a square.

Headless: `node scripts/longsim.mjs 20` on the same 10 seeds with the old code and the new. The median of days survived
and of people alive on day 10 at most 15 percent worse; the spread is large, so add seeds before tuning. If it is worse, change the ground and the finds first, not the numbers of the attacks.

Speed: a tick in the same situation at most 20 percent slower than before, the page as smooth as today when zoomed in
on the home.

By eye, on the real page with three seeds: from above and from the street, the home can only be told from its
neighbours by its people. Screenshots of that go on the issue.

## Left to the builder

How the common and the lanes are drawn so that they always work out (draw and check, with another draw of the
same seed if a check fails, is fine); looks of hedge, shed, church and water; exact numbers within the ranges above.
