# All water is the flowing voxel water (#30)

Bug report `5wmf8`, Survival: "The lake is not made of water that was developed earlier. we even had fluid physics.
It should be used for all water."

## Why

The big lakes of Survival are voxel water that flows. The pond on its village green, and pond and lake of `/longsim`,
are a painted ellipse on level ground (`makeWater`), solid for everybody. Alex: "there should be no fake ponds in the
world", and the same everywhere, `/longsim` too.

## What gets built

- Every pond and lake lies in a basin and is filled with the water of `server/water.js`. The painted surface goes.
- Everybody can wade in, players, survivors, settlers and the dead, as in the lakes of Survival. It runs out when
  somebody digs beside it. Animals stay out, as they do at the lakes.
- Nothing is built, planted, parked or spawned in water, as today.
- No reset: Survival keeps its world and the settlement of `/longsim` goes on.

## Approaches

1. **Approved by Alex: a basin with a water level of its own, cut inside the shoreline.** Measured on seeds 1 to 12 of both
   modes: the ground under every one of them is on one level and nothing stands in it, so nothing else moves.
2. Lowering the ground to the common water table (-2 m): a crater three to five metres deep, or a new map and a reset.
3. Painting the surface like the lakes: still does not flow.

## How it works

- `layout.terrain.basins`: `{ x, z, rx, rz, top, depth }` per entry of `layout.waters`. `top` is the voxel row of the ground around.
  Inside the ellipse the ground is one voxel lower at the shore (a body steps out again) and falls to `depth` in the middle:
  1.5 m for ponds, 2.5 m for the lake of `/longsim`. Exact per column, not on the 2 m grid of the landscape.
- The top row of water is filled 6 of 8, 12 cm below the grass, everything under it is full. So it is at rest from the start.
- Server and browser each fill the basins themselves; only changes are sent and saved, as with the lakes.
- `/longsim` has no water table (`terrain.table: false`), or hollows far outside would fill.
- `World.waterAt` stays, but only answers "is this a place for something"; it no longer blocks anybody.

## Compatibility

Neither `MAP_VERSION` nor `TOWN_V` is raised: buildings, trees and roads stay where they are. Old saves name no water in
the basins, which means "as it was made", so they come up full.

## Not part of it

Drinking, fishing, swimming, slower walking in water, sounds. The sheet of the map (`M`) keeps drawing ponds.

## Risk

The dead of `/longsim` can now come straight through the pond in front of the home. That may shorten the warning. It is
measured before and after.

## How to tell it works

- Twelve seeds of both modes: water at rest, nothing outside the ellipses changed, one can walk in and out.
- A hole beside the pond of Survival drains it and no water is lost.
- Old saves of both modes load with full ponds.
- Screenshots of the ponds in both modes and of the lake in `/longsim`.
- Report `5wmf8` is marked solved with a description.
