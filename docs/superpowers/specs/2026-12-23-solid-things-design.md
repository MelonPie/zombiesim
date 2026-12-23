# Everything in the world is solid (#24)

One can walk through every lootable container. Alex wants them solid in every mode, for everybody, as
cars became in #12, and the same for whatever is added later.

## What is there today

- No container but the car stops anybody: nothing in `isSolid`, `solidPointAt`, `solidSpan` or the path
  searches knows them. `furnish()` in `shared/townBuildings.js` says so in a comment and counts the floor
  under a container as floor.
- The things of story mode that one uses (`objects` in `shared/stories/quietHours.js`, looks in
  `client/story/props.js`: broken generator, tool bench, trial desk, fans, pumps...) are only drawn.
- Cars have a system of their own: `carAt`, `carTopAt`, `_carStops`, `_offCar` in `server/World.js`, and
  `carAt` with some room around it in `path.js`, `humanNav.js`, `Zombie.js`, `plans.js`, `trips.js`.
- Rough count with everything made solid (ground floors, three seeds each, bodies tested as squares):
  Survival 4 to 13 of about 300 containers out of reach and one house shut in one of three towns; villages
  of /longsim 7 of 284 in one of three; horde none; story houses none, the bunker was not counted.

## Goals

- Players, zombies, survivors and animals walk round containers and story objects, in every mode.
- One system for all of it, cars included. Boxes have any size, any place and any angle, and can be moved
  and turned while the game runs: "Driveable vehicles" (#25) builds on that.
- Something new without collision makes a test fail.

Not wanted: containers nobody can reach, people or dead stuck at furniture, a slower server, a changed
village for the settlement that is running, cars that fit worse than after #12.
Not part of this: driving (#25), containers that break, new models.

## Approaches

- **Solid boxes apart from the voxels: picked by Alex.** Exact size, any angle, can move. Each check has to
  ask them, as it was done for cars.
- Placed structures (`world.structures`): most checks know them, but they are squares, take damage, are
  saved and sent, and each of that would need an exception.
- Voxels: Alex picked this first and took it back. Cells of 0.5 m cannot stand at an angle, and a
  vehicle that drives cannot be part of the voxel world.

## How it behaves

Decided by Alex: it holds for everybody, any angle, cars in the same system. The rules below were shown to
Alex and agreed.

- **Walking**: containers stop everybody. Nobody gnaws at them; the dead go round.
- **Bullets** stop at them up to their height. Sight does not: one sees over and past them, as with cars.
- **Jumping**: a player gets onto low ones (crate, toolbox, desk, cupboard, drawers) and stands on them; the
  dead beside it reach them there, as on a car. Walking never climbs one, also when it is lower than
  `PLAYER.STEP`, like the toolbox (0.31 m). From the floor a fridge or a locker is too high. Mind that a jump
  reaches 1.38 m and a car also gives a hold `STEP` higher: that hold is only for things up to 1.2 m, and cars.
- **Explosions** do nothing to them, as today.
- **Cars** keep the shape of #12: `carTop`, `carLean`, standing on them. `test/cars.test.js` stays
  green without weaker assertions.
- **Searching** works as before, from every side one can stand on, also standing on it.

## The parts

**`shared/solids.js`** (new, pure): the box (`{ x, y, z, rot, hw, hd, h }`), the hit test with `pad`, the
height of its top at a point (flat, or a function as for the car), and `SOLID`, the size of every container
type and every story look. Sizes are those of the stock models of `shared/looks.js`; measured (w, d, h):

| Type | Size | Type | Size |
|---|---|---|---|
| crate | 1.0, 0.6, 0.5 | shelf | 1.4, 0.48, 1.7 |
| toolbox | 0.6, 0.32, 0.31 | cooler | 1.2, 0.7, 1.9 |
| fridge | 0.94, 0.68, 1.6 | medcab | 0.9, 0.4, 1.7 |
| locker | 0.58, 0.5, 1.85 | gunlocker | 0.8, 0.5, 1.85 |
| cupboard | 1.1, 0.44, 0.95 | desk | 1.3, 0.65, 0.78 |
| drawer | 0.88, 0.54, 0.95 | sack | 0.94, 0.5, 0.8 |

Another model chosen on /debug does not change the box.

The way a container faces is worked out in `containerYaw` of `client/render/world.js` when it has no `rot`.
It moves to `shared/`, so that the server turns the box exactly as the client draws it.

**`server/solids.js`** (new): the boxes of a world in buckets of 4 m, `at(x, z, pad, y)`, `add`, `remove`,
`move`. `move` and `add` count a version, so that nothing caches a place that is gone. `World` builds it from
the containers and cars of the layout; the four car functions become the same for every solid, and every place
that calls `carAt` today asks this instead. Boxes have a height and a floor: the fridge upstairs is not in the
way downstairs. All of `isSolid`, `solidPointAt`, `solidSpan`, the player's step and landing, and both cell
functions of `path.js` ask it. `isSolid` is asked thousands of times a tick, so no allocation there.

**Getting out.** Whoever is inside a box (an old save, a spawn, an object that appears) is let out: players
walk, everybody else is pushed to the nearest free side. Spawns look for free ground first.

**Going to a container.** Survivors (`survivorAI.js` loot) and the settlers (`jobs.js`) walk to the container's
own position today. A goal no body fits in floods the search, so they go to a free place beside it, in the
same room (`cellFor` does this for the settlers) and in reach of it. Dropped things that would lie inside a
box land beside it.

**Things in the way.** After a world is drawn, `settle(layout)` looks at each building: every container must have
a free place beside it that is reached from a door, no doorway, ladder, hatch or stair may be blocked, and no
floor cut off. One that breaks this is moved, first along its wall, then to another place in the same room;
the rest stays exactly where it is. It draws no random numbers and gives the same answer every time. Ids do
not change, so saves keep what was searched. It is part of the generators, so clients get the result. The new
Survival world of #15 goes through it as well, and `furnish` places new things with this in mind only if that
leaves existing villages as they are.

**Story objects** are added and removed with the list of `StoryRunner.objects()`. Places are shared: Henning
stands at `engineside`, where the switch panel is, and Edda at `desk`. People and goals at such a place use
free ground beside the thing; `STORY.REACH` must still be met. The issues #16 to #23 change some of these
objects, so look at how they are then.

**Beds** are solid as well (Alex). They are structures of /longsim (`walk: true` today) and longer than their
square: 0.95 x 1.95 m, 0.45 high, turned by `rot`. Each gets a box of that size, added and removed with the
structure; on the outside they stay what they are, with health and a price.
- Going to sleep walks onto the middle of the bed today (`sleep` in `jobs.js`, `stop: 0.35`). Now they go to a
  free place beside it, and only `Sim.sleep` puts them on it. Who sleeps is not pushed out of the box; `wake`
  puts them back on free floor beside it.
- `Plans.place` and `cutsOff` count the real size, or a row of beds shuts the bedroom, and nobody reaches the
  last one. As many beds must fit into the house as today; look at `HOME.beds` and measure it first.
- In a running settlement beds stand already. One that shuts something off when the run is loaded moves to the
  next allowed place; if there is none, it is taken down and its full price goes to the stores.

**The client** only needs the boxes where it decides something itself: the ghost when building
(`cellSolid`) and falling bodies (`obstacles`, ragdolls lie on and beside them). Movement is the server's.

**The rule for later.** `test/solids.test.js` goes through every container type, story look and structure type
and every kind of thing in the layouts, and fails for one that has neither a size nor a place on the
list of exceptions, with a reason each: torch, ladder, lamp (overhead), sapling, the traps one walks into
(staked trench, tangle wire, spikes), and of the story `mark` (invisible), `lure` (a tool in the hand) and
`button` (a thin post that changes places). CLAUDE.md says it in a few lines, beside Cars.

## Checked against the code after #15 (f649eaf, and #16 as far as 9c8082e)

- Containers made solid in memory, with furniture, twelve seeds each of Survival, village and horde (one storey
  houses, ground floor): **no container out of reach**, where the old maps had up to 13. What is left for `settle`:
  some floor cut off in barns (15 to 35 cells) and supermarkets (14), and now and then a place of the dead (`b.spots`)
  inside a box. The fortress upstairs, the bunker and the home of /longsim (its inner walls are structures) were not counted:
  their containers are placed by hand, so a test finds what is wrong there and the data is changed by hand.
- That count let a body as close as 0.35 m, the test of `bodyOpenAt`. So that is what paths keep from a box; cars keep 0.3 / 0.45.
- A saved world holds ids of containers, never places. Moving one needs neither a new `MAP_VERSION` nor a new `TOWN_V`;
  raising either would throw a world away.
- All six beds of `HOME.beds` can be reached with their real size.
- The path search ends only in the goal's own cell. A player beside a fridge or on a crate is in a cell nobody can enter, and
  the search floods. With cars that was rare, indoors it is not: the goal has to move to the nearest cell that takes a body.
- Survivors outside /longsim do not ask whether a shot is blocked (`shotBlocked` is the settlement's). They have to now.
- The settlement on prod was stopped on 2026-12-23 after 79 s, with no bed in it. For the test of an old save one is made
  with the code from before; the one on prod is only copied if a longer run exists by then.

## Left to the builder

How much room paths keep from a box: 0.3 m for the dead and 0.45 m for people is what cars have; indoors
that may close a way that is open, then less. Names, and how `settle` tries places.

## How to tell it works

1. Every container type in every mode, from all sides: walking, sprinting, crouching stops; jumping ends on top or
   beside, never inside. Boxes at 30 degrees too. A box that is moved blocks the new place and not the old one.
2. Twelve seeds of every generated world and the story: `settle` leaves nothing out of reach, for a body, by the
   real path searches; a second `settle` changes nothing.
3. Survivors and settlers search every container of a house; a zombie gets round a fridge to a player behind it.
4. All three endings are played (`test/story.play.test.js`), all survivor scenes and the floor courses pass.
5. `node scripts/longsim.mjs` with several seeds before and after: settlements do not last shorter, and trouble
   about unreachable places does not grow. A copy of the real `run.json` from prod continues headless without
   anybody stuck, and everybody with a bed gets into it and out again; nothing on prod is changed for that.
6. Time per tick with a full Survival world and a settlement: within 5% of before.
7. In the real client: screenshots of a house, the supermarket, the bunker; one cannot walk into the furniture.
