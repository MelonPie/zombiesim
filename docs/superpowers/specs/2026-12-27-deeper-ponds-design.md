# Deeper ponds with a bed of dirt (#73)

Approved by Alex on 2026-12-27. From bug report `2kv75`: "this pond is so flat you should make ponds deeper. also the
ground should not be gras but some dirt".

**Goal:** the village pond of Survival is one to swim and dive in, and what lies under water looks like the bottom of it.

## What gets built

- **Survival's pond is 3 m deep** (2.9 m of water over the bed; before 1.4 m). Half a metre deep at the shore, then down
  at just under 45 degrees, flat in the middle. The narrowest pond (10 m) keeps 3 to 4 m of flat bottom.
- **Dirt** (`earth`, the texture there is) under every pond and lake of Survival and `/longsim`, and on an uneven strip
  of about half a metre on the shore. Digging there shows dirt as well, not the grass that is drawn one block deep.
- **The world that is running stays.** Basins are cut into the ground after everything else is placed, so nothing
  but the bed changes. `MAP_VERSION` and `TOWN_V` stay as they are. Old saves get the deeper pond on loading.

## What does not

- Lakes keep their depth (2.3 m in Survival, 2.5 m in `/longsim`), though the pond is deeper than them now.
- The pond of `/longsim` stays at 1.5 m: settlers do not swim and their ways ignore water, they would walk along the bottom
  out of sight. It only gets the dirt.
- Pits that flood later, the horde hill, the story and the old towns: no change.

## Approaches

1. **A bank and a flat bed for the basin, dirt as a cover in the picture** (chosen). Little code, no saves touched.
2. Only a larger depth: the bowl gets deep in one spot only.
3. The bed as a block material of its own: digging, saves and path search would have to know it, for a picture.

## Constraints

- Only `+ - * /` and `Math.sqrt` in the terrain: server and browser must agree to the voxel.
- No two neighbouring columns of the bed differ by more than one row, the shore is one row deep.
- Borders of covers have the same depth on both sides of a cell edge, or the picture has seams.
