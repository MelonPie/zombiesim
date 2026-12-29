# Survival's lakes are 5 m deep (#85)

Approved by Alex on 2026-12-29. From bug report `niezh`: "this sea should be deeper".

**Goal:** the lakes of Survival are open water to swim and dive in, not a wide flat bowl.

## What gets built

- **All three lakes are 5 m deep** (water over the bed; before 3 m in the very middle). Shallow at the shore as now, then down
  half a metre per metre, then a flat bed. About three quarters of a lake is then 2 m deep or more (before a third).
- **Open water is a refuge from the dead**, on purpose. They walk along the bottom and bite 2 m up or down, so whoever floats over
  about 3.6 m of water or more is out of reach; near the shore, or diving close to the bed, one is not. Nothing changes in how the
  dead behave.
- **The running world stays.** Only the beds change: `MAP_VERSION` stays, `BASINS` in `server/World.js` goes up, so that water
  beside an old hole flows again.

## What does not

- The lake and pond of `/longsim` (settlers do not swim), Survival's pond (3 m), the shoreline, everything on land.

## Approaches

1. **Another line for the bed in `landHeight`** (chosen): shape and depth in one place, no saves touched.
2. Only a deeper bowl: deep in one spot, most of it stays shallow.
3. Lakes as basins like the pond: the same result for more code moved, and basins need level ground.

## Measured on a scratch copy (seed 31802 and 1 to 12)

- Layouts identical in all 13, no neighbouring columns of the bed more than one row apart.
- Water cells on the live map 92,000 -> 224,000, filling them 0.17 -> 0.25 s. **Not measured:** building the picture and frame time.
- An old save with holes dug in a lake loads, comes to rest after 65 water ticks and loses no water.
- A zombie on the bed bites a floating player over 3 and 3.5 m of water, not over 4 and 5 m; a diving one always.

## Constraints

- Only `+ - * /` and `Math.sqrt` in the terrain: server and browser must agree to the voxel.
- The report came from a weak laptop (Intel HD 400, 44 fps): the lake may not cost it noticeably more.
