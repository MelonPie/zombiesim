# Window Ledge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players are stopped by the pane, not by its cell, and climb onto the ledge in front of it.

**Architecture:** One new pure function in `shared/glass.js` says whether a step of a body meets a pane. `_moveHoriz` and `server/mantle.js` use it in place of `glassSolid`. Everybody but players stays with the cell.

**Tech Stack:** Node, `node --test`

**Spec:** `docs/superpowers/specs/2026-12-25-window-ledge-design.md`

## Global Constraints

- `PANE_GAP = 0.18` m, from the plane of the pane to the middle of the body.
- Players only: do not touch `glassBlocks`, `panesInWay`, `inTheWay`, `path.js`, `combat.js`.
- No change to saves, messages or the client.
- Work on `main`, commits carry `(#60)`, never "fixes #60".

## Review Focus

- A sprinter's step (0.33 m a tick) is longer than the gap: must not jump across the plane (Task 1).
- Standing close to glass and facing away: climbing something else still works (Task 2).
- One broken column between whole ones: a player still gets through, off centre too (Task 1).
- Somebody already nearer than the gap (old save, landed there from a jump): always gets away (Task 1).
- On the ledge the dead still reach the player (Task 2).

---

### Task 1: The pane stops players, its cell does not

**Files:** Modify `shared/glass.js`, `server/World.js` (`_moveHoriz`, import). Test: `test/glass.walk.test.js`

**Interfaces:** Produces `PANE_GAP` and `paneStops(vctx, ax, az, bx, bz, yFeet, yHead) -> boolean`: does a body going from a to b, between those heights, come into an intact pane?

- [ ] **Step 1: Tests.** In `glass.walk.test.js`:
  - `nobody walks through an intact front`: for players expect `(h.z - Z) * side >= PANE_GAP - 1e-6`; in addition crouched players end nearer than 0.28. The others stay at `> 0.2`.
  - `who jumped into the cell of a pane walks out again`: one lands on either side of the low pane now. After the landing, with `own = Math.sign(h.z - Z)`: pushing `(0, own)`, `(1, 0)` and `(-1, 0)` for a second leads more than 1 m away; pushing `(0, -own)` never changes the side.
  - new, `one broken column lets a player through`: `front(w, 36, 40, 10, 4)` with only the column `gx` 40 BROKEN; from `x` 20.05, 20.25 and 20.45, `Z - 1.2`, walking and sprinting, `h.z > Z + 0.5`.
- [ ] **Step 2:** `node --test test/glass.walk.test.js`: the crouched players fail (they stop 0.55 m away).
- [ ] **Step 3: `paneStops`**, beside `glassSolid`:

```js
// Players are stopped by the pane itself (#60), a plane in the middle of its cell, everybody else by the cell.
export const PANE_GAP = 0.18; // m from it to the middle of the body: any nearer and the camera cuts into it
export function paneStops(vctx, ax, az, bx, bz, yFeet, yHead) {
  const G = PANE_GAP, cell = (v) => Math.floor(v / V);
  for (let gx = cell(Math.min(ax, bx) - G); gx <= cell(Math.max(ax, bx) + G); gx++) for (let gz = cell(Math.min(az, bz) - G); gz <= cell(Math.max(az, bz) + G); gz++) {
    if (!mayHaveGlass(vctx, gx, gz)) continue;
    for (let gy = Math.floor(yFeet / V); gy * V < yHead; gy++) {
      const s = slotAt(vctx, gx, gy, gz);
      if (s?.state !== INTACT) continue;
      const onX = s.axis === 'x', lo = (onX ? gx : gz) * V, hi = lo + V, m = ((onX ? gz : gx) + 0.5) * V;
      const a = onX ? ax : az, b = onX ? bx : bz, n = (onX ? az : ax) - m, k = (onX ? bz : bx) - m; // along it; off it
      if (n * k < 0) { const at = a + ((b - a) * n) / (n - k); if (at >= lo && at < hi) return true; } // through it
      if (Math.abs(k) >= G - 1e-6) continue;
      if (b >= lo && b < hi && Math.abs(k) < Math.abs(n) - 1e-9) return true; // nearer to it, never away from it
      if ((a < lo && b > a && b > lo - G) || (a >= hi && b < a && b < hi + G)) return true; // into its end
    }
  }
  return false;
}
```

  In `_moveHoriz` replace the `glassSolid` line by `if (paneStops(this.vctx, h.x, h.z, tx, tz, y + 0.05, head)) return;` (`tx`, `tz`, not `lx`, `lz`: the gap is in the function).
- [ ] **Step 4:** `node --test test/glass.walk.test.js test/glass.path.test.js test/glass.break.test.js test/swim.test.js`: all pass.
- [ ] **Step 5:** Commit `Only the pane stops a player, not its whole cell (#60)`.

### Task 2: Onto the ledge

**Files:** Modify `server/mantle.js`, `CLAUDE.md`. Test: `test/mantle.test.js`

**Interfaces:** Consumes `paneStops`, `PANE_GAP`, `intactOn` from `shared/glass.js`. `findEdge` and `startMantle` keep their signatures.

- [ ] **Step 1: Tests.** The helper `inside` in `mantle.test.js` asks `glassSolid` for the cell; a body is in glass now when it is nearer than `PANE_GAP - 0.01` to the plane of an intact pane in its rows. Drop the whole pane from `a whole pane, a shut door, ... are not climbed` (keep the rest). New, with `houseWorld()` and a window row along x, from outside and from inside (`y` = `(baseVy + 1) * V`), starting 0.6 m from the pane:
  - `a glazed window is climbed onto its ledge`: `climb > 0`; then `h.crouch`, `h.grounded`, `h.y` 1 m over the floor (±0.02), distance to the plane between `PANE_GAP` and 0.23; walking at the pane for 10 ticks changes nothing; sideways one moves more than 0.2 m and stays up; walking back one is on the ground again and stands up; no pane is broken.
  - `glazed or empty, the same spots can be climbed`: every column of the row, both sides, yaw off by -0.8, -0.4, 0, 0.4, 0.8: `climb > 0` with glass exactly where it is after `clearAll`.
  - `from the ledge one breaks the glass and goes in`: `strike` straight ahead from `h.y + 0.9`: still outside after 10 ticks of walking; a second one downwards (`dir.y` -3), then 40 ticks: on the other side, `!h.crouch`.
  - `close to a pane, facing away, one climbs what is there`: 0.2 m in front of a `front(...)` of glass, a `toolbox`-high or `cupboard` box behind one's back: turned to the box, `climb > 0`.
  - `the ledge is not safe`: a player on it, a `relentless` zombie at (0, 6), (4, 6), (0, -3) and (-8, 3) m (along the wall, outwards): `hp < 100` within 10 s of `w.tick(DT)`, for both ledges.
- [ ] **Step 2:** `node --test test/mantle.test.js`: the new ones about the window fail with `climb` 0.
- [ ] **Step 3: `server/mantle.js`.**
  - `thingAt` gets the body and asks `paneStops(from the body to (x, z), y + FIT, y + PLAYER.HEIGHT)` in place of `glassSolid`. The order stays: the sill (`columnBlocked`) is found first, glass down to the floor is still `false`.
  - `free` no longer asks for glass. `room` asks `paneStops` once, from the body to `to`, from `high + FIT` to `high + body`; `AHEAD` does not count for panes.
  - `findEdge` tries one more spot after `INWARD`: along the look, `(PANE_GAP + 0.005) / |cos of the angle to the pane's normal|` before the first intact pane. Look for it with `intactOn` from the edge 0.6 m along the look, at `edge.y + FIT` and 0.5 m above it. Only where there is a pane, and only if the spot is more than 0.02 m past the edge.
  - `tickMantle` ends the climb when `paneStops` from the body to `next`: a pane may be set in the meantime.
- [ ] **Step 4:** `node --test test/mantle.test.js test/headroom.test.js test/glass.walk.test.js`, then `npm test`: all pass.
- [ ] **Step 5: `CLAUDE.md`.** Under Glass: players are stopped by the plane (`paneStops`, `PANE_GAP`), everybody else by the cell, and why 0.18. Under "Jumping and climbing": a ledge in front of a whole pane can be climbed.
- [ ] **Step 6:** Commit `Space climbs onto the ledge in front of a window (#60)`.

### Task 3: Look at it, and out

- [ ] **Step 1:** In the real client (Survival, a glazed house, day and night): climb up, look straight ahead and 45 degrees aside. Nothing of the pane or frame is cut open, no view into the wall. If it is, raise `PANE_GAP` to 0.2 at most: the ledge is 0.25 m deep. Put a screenshot on the issue.
- [ ] **Step 2:** `scripts/deploy.sh`, then mark report `22hst` solved with `scripts/reports.mjs solve` and one paragraph on how.
