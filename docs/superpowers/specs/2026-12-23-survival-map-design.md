# Survival and Horde: living maps with roads, real places, hills and lakes — design

Date: 2026-12-23, issue #15. Sketch of both chosen maps: `2026-12-23-survival-map-map.png` beside this file.

Decided by Alex unless marked **(call)**: those are Claude's and may be changed by the builder for a reason.

## Why

Alex: the long simulation and story mode are better by now. The maps of the main mode and of Horde should catch
up: more alive, with roads, and more complex buildings as in the long simulation. The main mode, called "Game" until
now, becomes "Survival". The old world of it may be thrown away.

Today Survival has 8 + 20 + 40 one-room boxes in three jittered grids on bare grass, containers at random spots, no roads. Horde
is one fortress on a bare hill with a few wrecks.

## Goals

1. Three different places in Survival, joined by roads: a **hamlet** with a farm, a **village** round its green, a **town**.
2. A landscape: a long **ridge** that hides the town from the other two, other hills, and **lakes**.
3. Furnished houses, shops, church, school, police, supermarket; streets with cars, lamps, benches.
4. Horde: the **hill above a hamlet**. Four roads, abandoned houses at the foot, rooms in the fortress.
5. "Survival" as the name, on the page and in the code.

## Non-goals

- Any change to `/longsim`, story, `/battle`, `/pathdebug`, `/survivors`. Their worlds stay as they are, byte for byte.
- New loot, items, zombies or waves. New Meshy models: **no credits are spent on this issue**.
- Power for the street lamps, bridges, houses with more than one floor.

## Anti-goals (a failure even if it works)

- Survival feels like the village of the long simulation again. Every seed looks like the last one, only mirrored.
- Anybody gets stuck: players at cars or furniture, survivors and dead at slopes, kerbs or in the houses.
- Horde plays worse: the dead gather behind houses, or their leaders' orders go wrong.
- The server gets slower.

## Approaches

- **A. A new generator that uses the existing building kit (chosen by Alex).** Made for hills, the town gets a layout
  of its own, `/longsim` stays untouched. A second map generator to look after.
- **B. Extend `generateTown` and use it three times.** It is built round the home at (0, 0), on flat ground, with a
  garden to defend. Three places alike, and every change risks the settlement on prod.
- **C. Draw the map by hand once.** Most control, but the same map after every reset.

## Survival: the landscape

`generateWorld(seed)` keeps its name and moves to a new file `shared/survival.js` (re-exported by `worldgen.js`).
Deterministic from the seed. About 640 x 640 m; the layout says so itself in `bounds: { x0, z0, x1, z1 }`.

- **The arrangement** as in the sketch: hamlet and village on one side of the ridge, the town on the other. The seed
  turns and mirrors it (which side the town is on, hamlet left or right) and moves everything: course and height of the ridge,
  place of the gap, lakes, woods, outline of each place. A draw that breaks a rule is drawn again, as in `town.js`.
- **The ridge** runs across the map, 10 to 14 m high, with one gap for the main road. A track leads over the top from the
  hamlet to the town. It can be walked over everywhere: no step may be higher than what a body climbs by itself.
- **Two or three more hills**, 6 to 9 m, away from the places.
- **Lakes**: one near each place, 45 to 100 m long. They are basins below `WATER.LEVEL`, so today's voxel water fills them
  and they can be drained as today. Not `layout.waters`, which is only a surface. The fixed basin (`SEA`) is off in this world.
- **Level ground** under each place and a strip along every road and track, blending into the hills. All buildings of a
  place stand at the same height; slopes along a road at most 1 in 6.
- **(call)** How: `layout.terrain.land` holds a few numbers (ridge line, hills, lakes, level places, roads).
  `terrainHeight` works them out once per seed on a grid of 2 m and interpolates, on server and client alike. It is called
  for every column, so nothing may walk the lists on each call. Without `land` the function returns exactly what it does today.
  `initWater` and `client/ui/map.js` have to pass the terrain on and use `bounds`, not the constants of the three old towns.
- **Woods and single trees**, about as many as `TREES` in `country.js`, with thick woods in four to six spots. None on roads,
  fields, in water or within 2 m of a wall. `layout.areas` names woods, meadows and lakes in the format of
  `/longsim`, so that the animals of #7 find their homes.

## Survival: the places

| Place | Buildings | Dead per house | What stands there |
|---|---|---|---|
| Hamlet | 8 to 12 | 0 to 1 | a road and a lane, farm with barn and field |
| Village | 18 to 24 | 0 to 3 | a green with church and pond in a ring of road, two lanes; bakery, pharmacy, hardware store |
| Town | 40 to 50 | 1 to 3, up to 5 in the big ones | blocks along 6 to 8 streets, not all square to each other or of the same size; market place with church; supermarket with car park, school, police, 5 to 8 shops |

- **Outside**: a lookout on a hill, a hunting lodge, a lonely house, each at the end of a track, each with one container more than
  an ordinary house and at least one locker or toolbox.
- **Buildings** come from `townBuilding` and the plans in `townBuildings.js`: rooms, furniture, containers where they
  belong, a second door for the big ones. Nothing in there changes for `/longsim`.
- **Safe houses**: one in each place, without dead. A new player starts in the hamlet; after death in any of the
  three, at random. The first building of each `city` stays the safe one, `cities` stays three entries.
- **Streets**: `layout.lanes` and `layout.paint` as in `/longsim` (asphalt, pavement, middle lines, tracks of gravel), a path to every
  front door. Cars parked, in the car park, and some left in the middle of the road.
- **Street furniture and lamps** (`layout.props`, `layout.lamps`) become structures with `town: true` when a new world is made,
  as `_fixture` does in `Sim.js`; share that code. Saved with the world, so what is broken stays broken. All lamps are dark.
  Nobody can pick them up for material. **(call)**
- **Where the roads leave the map** two wrecks stand across the road. The ground goes on behind them as today. **(call)**
- **Food**: every place holds at least nine cans at the start on average over ten seeds (the rule of #7).

## Survival: the dead, survivors, speed

- `populateZombies` goes by the table and puts them on `b.spots`.
- **They sleep** while nobody is within 40 m (the rule of `World.tick` behind `world.sim`), and those in houses notice whom they
  see and follow no further than `LEASH`. Make that a flag of the layout instead of `world.sim`. Migration between
  buildings has to go on although they sleep. **(call)**
- **Wanderers** appear on a street of a place, never in a house, wall or lake.
- Survivors who follow a player have to manage slopes, the ridge and the doors of furnished houses.
- **Not slower than today**: 8.4 ms per tick measured here on a fresh world of 98 dead, without players. The new one stays below that on
  the same machine, also with one player walking through the town. The start of the server takes at most 3 s longer.

## Survival: the reset

- The save gets a map number (`map: 2`). A `world.json` without it, or with another, is **renamed** to
  `world.<date>.json` and a new world is made, with a line in the log. If renaming fails the server stops instead of overwriting it.
- *Gone*: the old world with everything built, the shared stash, recruited survivors.
- *Kept*: accounts and what each player carries (`players.json`), reports, settings.
- Alex agreed to this. The agent may deploy it; nothing has to be done by hand.
- The map people have explored starts anew by itself, because it is stored per seed.

## Horde

Hill, plateau, footprint, outer walls, four doors, windows, upper floor, hatches and ladders of the fortress stay, and so
do spawn ring (72 m), waves and starter kit.

- **Rooms** on the ground floor: a cross of two halls from door to door, at least 4 m wide, and a room in each corner. Inner walls
  are `vox.inner` with a `top` below the upper floor. Two rooms hold the ladders. Every corner room has two doorways, one to
  each hall, so that a breach leads on. The upper floor stays open for shooting.
- The rooms: store, workshop, kitchen, sick room. Containers stand against the walls by kind instead of at random; still eight.
- **Four roads** from the doors down the slope, slightly bent, each with a wreck or two beside or on it.
- **10 to 14 abandoned houses** from the kit, 46 to 66 m from the centre, in groups along the roads, two of them shops. Their
  containers hold ordinary loot and do not refill. Without dead at the start. Doors stand open, or the dead chew on them. **(call)**
- **The slope stays open**: nothing but wrecks within 44 m, so one can shoot over it. Trees and a fence or two further out.
- **Where the dead start**: every one of the twelve points is free, with a way to the fortress, no house nearer than 5 m. A dead one
  that sets out between houses must not stop there.
- `HordeBrain` takes the first building for the fortress: keep it first, or better name it (`layout.fortress`). Door reports,
  openings and "inside" go by that building only: `_doorOn` and the two loops over `world.doors` take the door of any building today.
- `scripts/battle.mjs` uses a world of its own and must give the same result as before.

## The name

- Debug bar: `▶ Game` becomes `▶ Survival`. The page stays at `/`.
- Mode and room are called `survival` instead of `main`, `layout.mode` is `'survival'` instead of missing. Everything that asks for
  "no mode" (`_spawnDoors(!layout.mode)`, for one) has to be found and changed.
- The server still takes `main` from pages that are open during the deploy. Bug reports say `survival`; old ones that say `game` are
  shown as Survival.
- "normal game" in comments and texts becomes "Survival" where only that mode is meant. Where it means every mode, it stays.
- `CLAUDE.md` describes the new maps.

## How to tell it works

1. A test over twelve seeds: rules of the landscape kept; every building, container and spot can be reached on foot from its street; the
   three places are joined by road and over the track; nothing stands in water or on a road; the same seed gives the same world.
2. The hash test in `town.test.js` changes only for `generateWorld` and `generateHordeWorld`.
3. A walk of a survivor behind a player from the hamlet through the gap to the town, and one over the ridge, headless.
4. Horde: door, breach, tunnel, dig and swarm from each of the four sides end inside the fortress, on three seeds; whole waves
   from all twelve points without a dead one stuck.
5. Reset: an old save is renamed, a new one is loaded again unchanged, broken lamps stay broken.
6. In the real client: screenshots of the three places, ridge, a lake, the paper map, Horde from the roof and from the foot of the hill.
   Frame rate in the town no worse than in the town of `/longsim`.

## Left to the builder

How the town's streets are drawn, names of places and streets, which furniture goes where, the exact numbers inside the ranges
above, and how the shared helpers of `town.js` and `country.js` are moved, as long as `/longsim` gives the same world.
