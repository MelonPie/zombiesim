# Glass in the windows, and glass as a building block (#33)

Bug report `wg9le`, Survival, with a picture of the glass door of a pharmacy cabinet: "This transparent pane is it
possible to also make windows for the holes in the wall. they should work like this. any adjacent panes of glas become a
window and on the borders of a window there is a window frame but not in between of the glas panes."

## Why

Houses look unfinished without glass. And it should break when shot (Alex).

## What there is today

- A window is a gap in a building's wall: 2 cells wide, 3 high, sill at 1 m, the next one 2 m further on (`WIN_*` in
  `shared/voxel.js`, buildings with `windows: true`). So neighbouring windows never touch.
- Voxels can only be broken (`destroyed`), never added. What players build are structures standing on the floor.
- Building happens in build mode, seen from 15 to 90 m above, with a ghost under the mouse (`client/game/building.js`).
- `glass` is an item of `/longsim` only.

## Goals

- The windows of the houses have panes: Survival, the horde hill, `/longsim`.
- Panes that touch look like one window, with a frame round the outside and nothing between them.
- Panes break. Shooting out of a window goes on working.
- Players build panes as a normal building block, to any shape, and mend windows.

**Not part of it:** wider windows and shop fronts in the towns (that changes walls, so a new world), glass roofs or other
lying panes, settlers of `/longsim` or survivors who place glass, the dead reacting to the sound of glass, the story bunker
(it has no windows).

**Must not happen:** a house gets safer or less safe by its glass; the dead or people get stuck at a pane; a reset of
the Survival world; a changed village for the settlement that is running; a noticeably slower tick.

## Approaches

1. **Panes as a layer of their own on the voxel grid: picked by Alex.** Thin, any shape, frames follow from the
   neighbours, only differences are saved. Shots, hands, bodies and both path searches have to learn it once.
2. A voxel material like brick: collisions for nothing, but half a metre thick, and every sight line needs an exception.
   Adding voxels would have to be invented all the same.
3. A structure like the placed wall: made to stand on the floor and not to stack, and thousands of them in a town.

## How it behaves

Agreed with Alex:

| | |
|---|---|
| Size | one pane fills one 0.5 m cell and is thin, along x or along z |
| Joining | panes in one line that touch are one window; at a corner each side has a frame of its own |
| Shots | break the pane they pass and fly on, with nothing lost; one pane per bullet and layer, the rest stays |
| Blows, explosions, the dead | break it too; the dead need one blow |
| Sight | through it both ways, as through the gap today |
| Hands | nobody bites, hits or grabs through an intact pane |
| Broken | stays broken, also after a restart; the frame stays, with a few shards at its edge |
| Hole | one can walk or climb through where a body fits |
| Mending | a new pane into the frame costs 1 glass; a blow at an empty frame clears it away |
| Hold | a pane needs wall, floor or another pane beside, above or below; when the last goes, it shatters |
| Sound | it breaks with a sound for players; the dead do not react to that (#31: they come for a gunshot) |
| At the start | about one window in four is broken already |
| Fortress | without glass at the start, but players may glaze it |
| Survival world on prod | gets glass in every window that is still there, no reset; where the wall round a window is broken already, it stays empty |
| `/longsim` | the running settlement stays without; the houses of the next run have it |
| Material | item glass, 1 a pane, in kitchens and shops |

## Placing

Decided by Alex: in build mode, from above, like everything else (not in first person with the pane in the hand).

- `Glass pane` is in the build menu, cost `{ glass: 1 }`. The ghost is a pane, `R` turns it by 90 degrees (not 45).
- A click puts it into the lowest free place of that cell on the floor one stands on; the next click goes on top. In the
  cell of a window that is its gap: from the sill up, broken panes first. There the pane turns itself along the wall.
- Dragging lays a row, one pane per cell, as with walls.
- Up to 3 m above the floor. Not where a body stands, not where another thing or a pane across is in the way.

## How it works (calls made while writing)

**`shared/glass.js`**, pure, used by both sides.

- A *slot* is a cell with an axis and a state: intact, broken (an empty frame) or cleared. One slot per cell.
- Slots of the houses come from the building: `b.glass` marks a building whose windows are glazed, and the same rows and
  columns that make the gap say which cells. Which are broken from the start comes from a hash of seed and place, never from
  the generators' `rng`: the rest of a world must not change because glass came. Counted by window:
  in half of the broken ones all panes are out, in the others one to three. Where a door cuts into a window band, the door wins.
- `world.glass` is a `Map` of cell key to `{ axis, state }` with everything that differs from that. It is what is saved
  and sent, beside `vox.destroyed`, and the client fills its copy from it. `slotAt(ctx, gx, gy, gz)` asks the map
  first, then the building. Asking must be cheap: `isSolid` runs thousands of times a tick, so a column without glass is
  turned away by a set of columns and the building's wall line, without allocating.
- `panesOn(ctx, a, b)`: the intact panes a segment crosses, in order. Real crossing of the thin plane in the middle of the
  cell, not marching.
- `held(ctx, slot)`: follows touching slots of the same line, empty frames included, to a solid voxel. Asked only when a voxel
  beside a slot goes or a frame is cleared.

**Glazed buildings:** those made by `townBuilding` for Survival, the hill and `/longsim`, and the home of `/longsim`. Not the
fortress. A saved `/longsim` run carries a mark whether it has glass; without the mark it has none. `TOWN_V` and
`MAP_VERSION` stay as they are.

**A save without `glass`** (Survival, first start after this): windows with a destroyed voxel round their edge are
cleared, all others are as made.

**Shots:** `solidPointAt` and `shotBlocked` do not know glass, so nobody's aim changes. In `tickProjectiles` every intact pane
between the old place and the new one (or the impact, if it comes first) breaks. That holds for bullets, arrows, rockets and
grenades; a rocket does not go off at a pane. Towers do not fire projectiles: they break what is on their line when they fire.

**Hands:** `losBlocked` stays sight and does not know glass. Where it stands for a hand, `glassBetween` is asked as well: the
bite in `Zombie.js`, the player's blow in `handleAttack`, `swing` in `survivorAI.js`. If only glass is between, the blow
breaks it and the next one lands. A player's blow with nobody to hit breaks the pane under the crosshair, or clears an
empty frame, if that is nearer than the block behind it. That check comes before the torch
and pickaxe branches.

**Bodies:** an intact pane fills its whole cell for `isSolid` and a player's steps (not `solidSpan`, or standing up
and climbing would trap people), from the feet up and not only above
step height: otherwise one walks through a row standing on the floor. It is never something to stand on. Whoever is in such a
cell already (jumped over it) can always walk out. A broken pane stops nobody.

**The dead:** a pane costs one blow in `cellEval`. In a wall column that still has something to gnaw it costs nothing extra,
so the way they choose is the one they choose today. `zombieChew` breaks panes in the rows of the body with one bite, in the cell
bitten and those beside it, before it goes on to the wall. A cell with glass left in it must never be
priced as shut for good: nobody could finish a breach.

**People and animals** go round panes. They never break one to pass; survivors shoot through as players do.

**Explosions** break every pane within `EXPLOSION.RADIUS`.

**Torches** cannot hang on glass or be hung through it. **Light** falls through (`lightpick.js` stays as it is).

**Looks:** panes and frames are built with the chunk in `voxelworld.js`, two more meshes a chunk at most: glass (see-through, both
sides, the tint of the cabinet door, no shadow, no texture) and frames (opaque, painted wood, 5 cm wide, a little deeper than
the pane). A side gets a frame where the neighbour in the line is no slot. Shards are small triangles at the edges of a
broken pane that have a frame. No new lights, no textures. `setRoofless` and the cutaway leave out what they leave out of the walls.
Sound and a puff of splinters come with an event `glassBreak`, once per blow, not per pane; the sound is made in `sfx.js`.

**Item:** `glass` in `ITEMS`, category `material`, not in `MATERIALS` (the starting gear hands out 99 of those), as with hide.
Loot of 2 to 4 in cupboard, fridge, shelf, cooler and car of `LOOT_TABLES`. `/longsim` keeps its own tables.

## Neighbours

#24 (solid things), #30 (water) and #34 (seams) touch `isSolid`, the path cells and the mesher too. None has to come first;
whoever comes later builds on what is there.

## How to tell it works

- Tests: frames for one pane, a 2 x 3 window, an L and a corner; a bullet breaks exactly the pane on its line and still hits
  the zombie behind; bite and blow stop at glass, the second one lands; holding and falling; save and load; an old save.
- The world made from a seed is the same as before except for the glass (containers, doors, trees, the dead).
- The dead: `test/horde.test.js`, `test/survival.test.js`, `test/path.test.js` stay green without weaker assertions. The way into a
  glazed house is the same as into the same house without glass. Twelve seeds: nobody hangs at a window. A house of
  free-standing panes delays them for a blow, not longer.
- `/longsim`: a few seeds headless before and after, attacks survived within the usual spread. The running run loads unchanged.
- Tick time in the town of Survival before and after.
- Screenshots: a street by day, a room from inside, a broken window, a glass front built by a player.
- Report `wg9le` is marked solved with a description.
