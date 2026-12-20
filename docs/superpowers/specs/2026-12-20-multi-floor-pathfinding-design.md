# Multi-floor pathfinding: design

Part 1 of 2. Story mode (`2026-12-20-story-mode-design.md`) is built on top of it.
Calls marked **(call)** were not discussed; they are the builder's and can be changed.

## Why

Nobody but a player can change floors. Measured in the Horde fortress, 2026-12-20:

| Case | Result |
|---|---|
| zombie below, human upstairs | stands right underneath for 90 s |
| survivor sent upstairs | not there after 40 s |
| zombie upstairs, human below | gets down after 9 bites and a broken block |
| both on one floor | fine |

Causes:

1. `searchPath` stores one node per `gx,gz`, so a map square has only one height.
2. Ladders are not edges. Only `applyControlledInput` (players) can climb.
3. Goals are `(x, z)`. Directly under the target counts as arrived.
4. `isSolid` / `buildingBlockedAt` test wall rows from the BUILDING's floor, whatever
   height the body is at. Doors and placed structures block on every floor.

## Goals

- Zombies and survivors reach any place a body can get to, on any floor, in every mode.
- `/pathdebug` shows and tests it, for zombies and for survivors.
- Buildings can have more than two levels and can lie underground.

## Non-goals

- No navmesh and no new movement physics for players.
- Zombies do not build, stack up, or chew upwards through a ceiling.
- The under-wall dig order of the organized horde keeps its own movement.

## What would make it a failure

- Battle obedience or the long simulation gets worse.
- The server tick gets noticeably slower in a full Horde wave.

## Approaches

- **A, chosen: one search that knows height.** Covers tunnels and blasted holes as well as
  built floors. Touches every mode.
- B: a graph of floors above today's search. Less risk, but only knows floors that are part
  of the map.

## Design

**Search.** A node is `gx,gz` plus the voxel row it stands on. Cell prices are cached per
row. Goals get a `y`; without one, the goal is the ground floor there, so old callers keep
working. A search is finished only on the goal's floor.

**Edges between floors.**
- *Ladder:* from its foot to the floor it serves and back. Price: height / climbing speed,
  plus a surcharge for everybody already on it or waiting.
- *Steps* work through the existing auto-step.
- *Drop:* zombies step off any edge; survivors only up to 2 m **(call)**.

**Collision at the body's height.** `isSolid`, `bodyOpenAt` and `laneClear` take the feet
height. Without it they behave as today. Doors and structures block only where they
overlap the body. The existing rules for windows, doorways and gaps in a wall line apply
per storey, not only at the bottom one.

**Climbing.** An AI body on a ladder has `climb = { ladder, dir }`. It moves vertically,
skips `groundEntity`, and steps off at the end. One body per ladder; the rest wait beside
it. Zombies climb at 0.9 m/s, people at the player's 2.2 m/s **(call)**. A hit of 25 damage
or more makes a zombie lose its grip and fall **(call)**. If the ladder is destroyed, whoever is on it
falls and paths over it are dropped.

**Height in the decisions around it.** Straight-line chasing only on the same floor. Biting,
talking, helping, picking up, doors and searching containers check height too, so nothing
works through a ceiling.

**Structures and containers upstairs.** Placing something on an upper floor stores its `y`,
which every reader of a structure's base then uses. Containers may name their level.

**Buildings.** `upper` becomes a list of levels, each with its hatches; a single `upper`
still works. `buried: true` with a fixed base puts a building under the terrain: earth stays
above its roof. With 3 m rooms there is room for three levels above bedrock.

**Effect on Horde.** Upstairs is no longer safe: that is wanted. The leaders' orders stay as
they are, since they end once a zombie is inside.

## Debug page

`/pathdebug` gets a *Floors* group. Every course runs with zombies or survivors (a switch)
and reports solved / timeout, time, bites, climbs and stuck time.

| Course | Tests |
|---|---|
| `ladder` | up to a target upstairs |
| `down` | back down by the ladder, without biting through the floor |
| `levels` | four levels with the hatches at opposite ends |
| `twoways` | the near ladder is blocked, the far one must be found |
| `bridge` | the way leads over a square and later underneath it |
| `queue` | six zombies, one ladder |
| `bunker` | from the surface down into a buried building |

A floor selector cuts the building open above the chosen floor. Paths and trails are drawn
at their real height, and those on other floors are faded.

## Proof

- The same courses run headless in `test/floors.test.js`, written before the fix.
- All 268 existing tests stay green.
- `scripts/battle.mjs` with the same arguments, and `scripts/longsim.mjs` with the same
  seeds, before and after.
- Tick time in a full Horde wave, before and after. Limit: 1.5x **(call)**.
- Horde played in the real client: zombies come upstairs.

## Constraints

`World.js`, `Zombie.js`, `path.js` and `survivorAI.js` hold uncommitted long simulation
changes. They are kept and built upon, never reverted or mixed into a commit unasked.
