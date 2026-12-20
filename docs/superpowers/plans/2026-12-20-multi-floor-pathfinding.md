# Multi-Floor Pathfinding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Zombies and survivors reach any floor, in every mode, and `/pathdebug` proves it.

**Architecture:** The A* node gets a height row beside `gx,gz`. Ladders become links between the
cells at their foot and the landing cells around their hatch (`server/floors.js`), which also
runs the climbing itself. Collision takes the body's feet height; without one it is unchanged.

**Tech Stack:** node 22, `node --test`, three.js, vite. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-20-multi-floor-pathfinding-design.md`

## Global Constraints

- Zombies climb at 0.9 m/s, people at 2.2 m/s, one AI body per ladder.
- A hit of 25 damage or more makes a climbing zombie fall.
- Zombies step off any edge; survivors drop 2 m at most.
- Server tick in a full Horde wave: 1.5x the old one at most (before: mean 1.86 / 1.60 ms).
- Battle: no more than 1% mistakes. Long simulation, seeds 3, 7, 11: alive after 4 days.
- The uncommitted long simulation changes stay. Work on `main`; nothing is committed unasked.

## Review Focus

- The ladder is destroyed with somebody on it: they fall and the path is dropped (Task 3).
- The target goes to another floor while being chased: new path within 3 s (Task 4).
- The target is upstairs and no ladder is left: gather below, no search flood (Task 3).
- A player hangs on the ladder: it must not block the zombies (Task 4).
- An old save has ladders and structures without `y`: they stand where they did (Task 2).

---

### Task 1: Buildings with several levels, also underground

**Files:** Modify `shared/voxel.js`, `shared/worldgen.js`. Test: `test/floors.test.js` (new).

**Interfaces, produces:**
- building spec `levels: [{ k, hatches: [{x0,x1,z0,z1}] }]`, `roofHatches: [...]`, `buried: true`,
  `baseVy: int`; a single `upper` keeps working
- `b.vox.levels: [{ k, hatches }]` sorted upwards, `b.vox.upper` = the lowest of them or null
- `floorRows(b): number[]` in voxel.js: shell rows whose top is a floor (`[0, k1, k2…]`)
- ladder spec `{ lx, lz, rot, level }`: from floor `level` to the next one, or to the surface;
  structures get `y` unless they stand on the ground floor of an ordinary building

- [x] Tests: a 4-level building has slabs at each `k` and open hatches; a buried building has
      earth above its roof, an open shaft under `roofHatches`, and its surface is the terrain
- [x] See them fail, implement, see them pass together with `test/path.test.js`, `test/core.test.js`

### Task 2: Collision at the body's height

**Files:** Modify `shared/voxel.js`, `server/World.js`, `server/combat.js`. Test: `test/floors.test.js`.

**Interfaces, produces:**
- `buildingBlockedAt(vctx, x, z, bodyK, y?)`, `world.isSolid(x, z, crawl, ignoreDoors, y?)`,
  `bodyOpenAt(world, x, z, crawl, y?)`, `world.baseOf(s): number` (= `s.y ?? ground`)
- feet within two rows of the building's floor test rows 1..bodyK, exactly as before

- [x] Tests: a wall block missing upstairs is a way through upstairs only; a closed door and a
      placed wall on the ground floor do not block upstairs; every wall cell of the fortress gives
      the same answer with and without `y` at ground level
- [x] See them fail, implement, see them pass

### Task 3: The search, the links and climbing

**Files:** Create `server/floors.js`. Modify `server/path.js`, `server/Zombie.js`,
`server/humanNav.js`, `server/survivorAI.js`, `server/combat.js`, `shared/constants.js`.

**Interfaces, produces:**
- `ladderLinks(world): [{ id, x, z, y0, y1, feet: cell[], landings: cell[] }]`, cached until a
  structure or voxel changes
- `floorsApart(world, ent, target): boolean`
- `mount(world, ent, waypoint): 'on' | 'wait' | 'far'`, `tickClimb(world, ent, dt)`, `ent.climb`
- `findPath(world, ent, tx, tz, ty?)`, `findHumanPath(world, ent, tx, tz, ty?)`; waypoints are
  `{ x, z, y, chew, crawl, climb? }`
- `walkTo(world, h, tx, tz, speed, dt, stop, ty?)`
- constants `LADDER.ZOMBIE_SPEED = 0.9`, `LADDER.SHAKE_OFF = 25`, `SURVIVOR.MAX_DROP = 2`

- [x] Tests: path up has exactly one `climb`; path over and under the same square; humans never
      drop more than 2 m; ladder removed mid-climb means a fall; a 25 hit shakes off, 24 does not;
      no ladder left means at most 3000 expansions
- [x] See them fail, implement, see them pass

### Task 4: The courses, run headless

**Files:** Modify `shared/worldgen.js` (courses), `server/pathdebug.js` (walker kind, climbs),
`server/Zombie.js`. Test: `test/floors.test.js`.

**Interfaces, produces:** `FLOOR_SCENARIOS = ['ladder','down','levels','twoways','bridge','queue','bunker']`,
`new PathDebugController(world, { who: 'zombie' | 'survivor' })`; telemetry has `y` everywhere.

- [x] Tests: each course solved by each kind of walker, 0 bites; target changing floor; a player
      hanging on the ladder
- [x] See them fail, implement, see them pass

### Task 5: Height everywhere else

**Files:** Modify `server/World.js`, `server/search.js`, `server/survivorAI.js`,
`client/game/building.js`, `client/render/world.js`.

- [x] Tests: no talking, picking up, door use or searching through a ceiling; something placed
      upstairs stands upstairs and blocks only there
- [x] See them fail, implement, see them pass

### Task 6: The debug page

**Files:** Modify `client/pathdebug.html`, `client/pathdebug/main.js`, `client/render/voxelworld.js`,
`client/render/world.js`, `server/index.js`.

**Interfaces, produces:** `WorldView.setCutaway(y | null)`; URL `?scenario=levels&who=survivor`.

- [x] *Floors* group, walker switch, floor selector; paths at real height, other floors faded
- [x] Look at every course in the real client

### Task 7: Compare and ship

- [ ] All test files; tick time, Battle and long simulation against the baseline
- [ ] Horde in the real client: zombies come upstairs
- [ ] CLAUDE.md, then deploy and check prod
