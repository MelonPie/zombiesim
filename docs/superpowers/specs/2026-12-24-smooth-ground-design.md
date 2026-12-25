# Smooth ground, dug away bit by bit (#49)

From bug report `vprqi`: "the roads and hills dont look very realistic. can you make it so that such corners are evened out so
that also the hills look smooth slope wise? Can you ressearch how 7dtd did it." The screenshot shows a road in Survival with a
jagged step of half a metre right across it, and hills like stairs. Every mode: all of them share the ground.

**It would have failed if** feet sink in or float, there are gaps beside houses, zombies no longer find their way, a
hole looks open but lets nobody through (or the reverse) in ordinary play, or the server gets slower for everybody.

## What Alex decided

- **The way of 7 Days to Die** (C below), over a smooth picture only (A) and over slopes with square holes (B, Claude's advice).
- **Digging bit by bit**: every blow takes a little off, over whole blocks that leave a rounded hollow.
- **No trial first.** It is built into the game; if it breaks badly it is reverted with git.

## Research

7 Days to Die has building blocks (cubes) and ground blocks. Those carry a "density", and their shape follows from their own and
their neighbours'. Players report what it costs: a V-shaped gap where ground meets building blocks, and spikes when digging. All of
this is from modders and players, nothing official was found:
[density](https://community.7daystodie.com/threads/block-density.4719/), [gap](https://steamcommunity.com/app/251570/discussions/4/3800527029402792949/).
Minecraft mods do the same to the picture; in [one](https://www.curseforge.com/minecraft/mc-mods/smoothterrain) bodies stay on the cubes unless one switches that.

## Approaches

- **A. Only the picture.** Small. One still hops up steps, feet are up to 25 cm off.
- **B. Smooth height where nobody has dug, square holes.** Medium, no gaps, least risk.
- **C. A surface through a density field, holes included.** Chosen. Largest: digging, tunnels, walking, rays and mesh all change.

## What gets built

- **Smooth:** the ground (earth, grass, asphalt, gravel, paving, soil) outside of buildings and the earth under them, with every hole, crater and tunnel in it.
- **Straight as today:** whatever belongs to a building: walls, roofs, floor slabs, stairs, the bunker with its rock and caves.
- **Everybody is on what one sees:** players, crew, zombies, animals, ragdolls, dropped things, cars, trees, structures.
- **A blow takes a bite** in proportion to its damage. Speed stays: earth 60 hp and 34 a blow, so 2 blows for half a metre; asphalt 240, 8 blows.
- **Blasts** leave a round crater with a soft rim. **Digging zombies** wear their tunnel out bite by bite.
- **No cracks on ground**, the hollow shows the damage. Buildings and the slabs of #45 keep theirs.
- Ground can only be taken away, as today.

## How it works

**One field, no new data.** A value at the middle of every block, positive in the ground, negative in the air; the surface is where it is zero.
For untouched ground it follows from `terrainHeight + 0.25`: that is within 25 cm of today's block tops, and its sign at the middle of a
block is exactly "is there a block". Damage comes from what exists: `voxHealth` is the fill level, `destroyed` means gone. As health falls the
value sinks evenly to that of a gone block, so nothing jumps when it breaks. On level ground a block hit from above sinks by its lost share of
50 cm, give or take 8 cm.

**The save format, the messages and `MAP_VERSION` do not change.** This is what makes git a way back: an older version reads newer saves
as they are. Old saves work too; blocks already damaged show as dents.

**One module in `shared/`** (`smooth.js`) answers for both sides: value at a block, height of the surface at (x, z) under a given y, hit of a
ray. Only `+ - * /` and `Math.sqrt`. Untouched ground takes the short way, straight from `terrainHeight`; only columns with a
damaged or gone block in reach need the field. Whoever changes `destroyed` or `voxHealth` directly (`Sim.js`, `jobs.js`, `StoryRunner.js`,
`pathdebug.js`, `battle.js`, loading) has to keep that record of touched columns right.

**Blocks still decide:** whether a body fits, the path search and its prices, sight, water, glass, and when something counts as dug through.
**The surface decides:** the height of feet and things, the picture, where a blow, bullet or grenade meets the ground, ragdolls.

- *Heights:* `supportY`, `surfaceY`, `groundSupportY` on ground. On built blocks they stay.
- *`buriedAt`* asks the block at the feet today. Feet may now be 25 cm below its top: it has to mean "well below the surface".
  The same trap is in `solidPointAt`, `standAt`, the ray for blows and the spans that begin at the feet.
- *A blow* goes to the nearest block that is still there under the point hit, never to an empty one: no blow without effect.
- *Tunnels:* rounding makes narrow ones look tighter. One block of ground between two bodies' worth of hole still blocks. In a passage two blocks
  high and wide a crouching player gets through, and the camera does not look through the ground.

**Beside buildings** the ground runs straight on to the wall and is cut off there. Under a floor slab it ends at its flat underside. No gap,
no ground inside a room. For that the ground at a wall has to be level with the floor. Measured, every ground cell beside a wall:

| World | Cells | Off by |
|---|---|---|
| Survival, seeds 31802, 7, 5, 7331 | 25,856 | 0 |
| `/longsim`, `/battle`, story | 4,924 | all 25 cm too low |
| horde hill | 952 | 931, from 25 cm low to 41 cm high |

Survival's level places are multiples of 0.5 **plus 0.25**; the others lie on 3 and 6. They become 3.25 and 6.25: the same blocks
where it is level, which in `/longsim`, the only one of them that is saved, is the whole map (flat to 380 m, map to 250 m). The houses on
the horde hill get level pads like those of Survival; that world is never saved. `/pathdebug` and `/survivors` get 3.25 as well.

**Mesh** (`voxelworld.js`): marching cubes over the middles of the blocks, or an equal result; it meets the surface exactly there. Untouched
ground may be a plain grid of heights if the seam to dug ground is tight. Normals come from the field, so slopes are shaded smoothly. The borders of #34 stay on
their true lines, on slopes too. Only the original surface shows grass or road; the sides and bottom of a hole show what was dug into.
The texture needs a way for slopes between floor and wall that does not stretch.

**Water:** its surface reaches one block further, under the bank, or there would be a rim of air along a sloping shore.

**Things on a slope** stand at the lowest ground under them, so that nothing floats. Things saved with a `y` of their own that lie on
open ground (dropped items, bodies) settle onto the surface on load. Cars get the new height with the same place, number and look.

**Slabs of #45** follow the slope: their 10 cm go on top of the smooth height, and one still digs the slab before the ground.
The jump of #47 lands on the smooth ground.

## Must not change

Layouts for a seed (places, ids, random numbers; only heights may, by up to 25 cm, more on the horde hill), digging speed, what gets through where, prices of the path search, buildings.

## Calls made by Claude, not by Alex

- Blocks decide whether a body fits, so zombies behave as before. The price: right before a block breaks, a hole looks a little more open than it is.
- The bunker's rock and caves stay angular: they belong to a building, and hardly anything can dig them.
- Sight keeps to the blocks; 25 cm at the feet do not matter there and rays are what costs.
- No limit to how steep one can walk, as today.

## Not in this

Heaping ground up, shovels, ground sliding down, smooth rock in the caves, rounded buildings.

## Order

After #36 (water), #45 (slabs), #46 (camera, standing up) and #47 (jump): all of them change the same heights. The plan is written then, against the code as it is.

## How to tell it works

- **Headless, every mode, several seeds:** height at untouched places within 25 cm of today's block top; no ground cell beside a wall more
  than 2 cm off its floor; the sign rule holds; server and browser code agree; nothing in the layouts moved.
- **Digging:** 2 blows for earth and 8 for asphalt; each lowers the ground, none is without effect; deep holes, sideways, up from below, at a house wall and under it.
- **Bodies:** players, crew, zombies and animals over slopes, craters and tunnel mouths, walking, crouched and crawling: never in the ground, never hanging, never stuck. The existing
  tests of paths, floors, horde (dig, tunnel, breach from every side), survival, town, longsim, animals, cars, solids, ragdoll and water stay green.
- **Mesh:** closed across cells, chunks and house walls, before and after digging.
- **Saves:** one from before loads; one from after loads in the version before.
- **Cost:** server tick within 5 % of before, building a chunk within 25 %, measured as in the plan of #45, plus a place with many craters.
- **Pictures on the issue:** the road of the report, hills, a crater, a tunnel from inside, a house wall on a slope, a lake shore, a pavement on a slope, `/longsim` from above.
- `scripts/battle.mjs` and a few seeds of `scripts/longsim.mjs` before and after.
- Report `vprqi` marked solved, a section in `CLAUDE.md`.
- One commit series with `(#49)` that can be reverted as a whole.

## Checked against the code, 2026-12-25

#36, #45, #46 and #47 are Done. The design stands. A trial (`2026-12-24-smooth-ground-trial.mjs`) confirmed its numbers: at the middle of a
block 25 cm at most, elsewhere up to 40 cm on steep ground; ground at walls within 3 mm in Survival, and in the other worlds once they lie on
3.25 and 6.25; no blow of 16,000 without a block. What it adds:

- **A tunnel two blocks high is 84 cm clear**, not 100, and 84 wide. The blocks still let a crouching player through, the camera ducks a little further.
- **The surface may only shift the height a block gives**, by a bounded amount. Asked for by itself it is ground at every height near the wall of a narrow hole, and lifted bodies out through the earth.
- **Counting rows needs the block's height back.** `offSlab` did that for the 10 cm of a slab and only works while blocks end at multiples of 0.5; a general one takes its place.
- **The key of a slab lies in the same records**, one cell above the ground: the field never looks up a cell that was air from the start.
- **Browser and server need the same health**: the rounded fraction that is sent, not the hp.
- **The horde hill** gets a level pad under each house, 1 m wider, 8 m of slope around it: no wall cell off in 8 seeds, no floor moved, steepest place 0.97.
- Half finished it must not reach prod: the commits are pushed together at the end.
