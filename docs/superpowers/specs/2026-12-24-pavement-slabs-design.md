# Pavements as slabs with kerb stones (#45)

Alex: "there is a clear border missing. can you add some kind of borderstone at the junktion so it looks more like a
real sidewalk". And: "I would like the pavement being a slab on the block. one has to dig up the pavement before one
can reach the block underneath".

![The trial](2026-12-24-pavement-slabs-trial.jpg)

Alex saw these pictures (town of seed 31802) and wants this look. The code behind them is
`2026-12-24-pavement-slabs-trial.js`: a throwaway to take numbers and geometry from, not to be copied as it is.

## Why

Road and pavement are blocks of one height, only the picture on them changes. A real sidewalk is a step up with a row
of stones along it. #34 left kerbs out on purpose; this adds them.

## What gets built

- **A slab, 10 cm thick, on every paved block**: pavements, paths to the doors, the market square. The block under it is earth.
- **It is really that high**, on the server too: bodies, cars, lamps, benches, dropped things stand on it.
- **Kerb stones** where a slab meets asphalt: 15 cm wide, 50 cm long, with joints and a front face, along the true
  line of #34, curves and junctions included. Corners stay sharp.
- **An edging stone**, 7 cm wide, on the side of the grass, along the pavements of lanes.
- **None** where there is no pavement: country roads, tracks. At the entrance of a car park the slab stops, the entrance
  stays at the height of the road.
- **A few tufts of grass in the gutter**, fewer than in the trial and in irregular spots.
- In every mode that has pavements: Survival, `/longsim`, the horde hill. The story has none.

**Digging.** The slab is a thing of its own, one per block, 150 hp (five blows of the pickaxe), with its own cracks. Blows from
above hit it first, then the earth (60 hp, two blows). Its kerb and edging stones go with it. A gone slab leaves a square of bare earth.

**Must not change:** the road (a full block of asphalt), the format of saves and messages, `MAP_VERSION`, the look of #34
elsewhere. Slabs give no material.

**It would be a failure if** anybody got stuck at a kerb, feet or wheels sank in or floated, slabs hung in the air, or
stones flickered or had gaps.

## Approaches

1. Stones only drawn on the flat ground. Cheap, flat when one stands beside it.
2. Raised stones on flat ground, only for looks. Feet sink in, and it is no step.
3. **Chosen by Alex: the pavement is higher.** As a slab on the block, not by lowering the road: then feet would be
   inside a solid voxel, and `buriedAt` lifts such bodies out.

## How it works

**Is there a slab?** One pure function in `shared/`, used by both sides. A slab lies in a cell when the block's cover is
`paving`, no building stands there, the top voxel of the ground still stands and the slab is not marked as gone. The
mark is the key of the empty cell above the ground (`tVy + 1`) in `destroyed`, its damage the same key in `voxHealth`. So
saves, WORLD updates and the remeshing of chunks carry it as they are. Whoever reads those two must not take the key
for a block; `solidVoxel` and `voxelMaterialAt` never answer for that cell.

- An earth block that goes takes its slab along: no slab floats, and a paved block already dug out in an old save has none.
- A road block at the border may show a sliver of slab. That belongs to it and goes with it.

**Material.** The voxel under paving is `earth` now; 150 hp move to the slab. `topMaterialAt` still says `paving` while
the slab lies there (saplings and beds ask it) and `earth` after.

**Height.** `supportY` and `surfaceY` add 0.1 on top of the ground voxel where the point is inside of the true outline of
a slab that is there. The outline is computed from the strokes of `covers.js` (see `slabField` in the trial). `supportY` is called
all the time: only cells at a border may need the outline, everything else is answered from the cover; keep the
answers per cell. Only `+ - * /` and `Math.sqrt`, both sides must agree.

**Damage.** `_damageAimedBlock`: a ray that enters the ground voxel through its top hits the slab. From the side, out of a
hole beside it, one hits the earth. `explode`: in the core both go; outside of it the damage goes to the slab, and what is
left over to the earth. Zombies that dig work from below and hit the earth. Whoever sets `destroyed` directly has no paving under it.

**Sight, bullets and rays** keep to the whole voxels and do not know the 10 cm. Ragdolls (`ragdoll.js`) must know them, or the
dead lie in the pavement.

**Old saves.** Things that lie or stand on a pavement with a `y` of their own (dropped items, bodies, placed structures) are
lifted onto it once on load, if they are within the slab. Structures without `y` follow by themselves.

**Picture.** The ground under slabs is drawn without paving: earth, or grass and asphalt up to their line. The slabs are
polygons cut along the outline, their top in the block material so that the pattern runs on. Sides where a neighbour is
missing or lies lower. Cells without a border are one square, only border cells are cut finer (12.5 cm in the trial).
Stones cast and receive shadows. Seams between chunks have to be tight. Cracks lie on the slab.

## Calls made by Claude, not by Alex

- One can undermine a slab from the side. Digging from above always meets the slab first, as Alex asked.
- Where a paved area lies one ground step (50 cm) higher than the next, the slab shows its side and no kerb.
- The path search stays without a cost for the step.
- Tufts: from a hash of the place, so that everybody sees the same.

## How to tell it works

- **Tests, headless**, several seeds of Survival, `/longsim` and the hill: server and client code give the same height; on
  each side of every kind of border (road, grass, car park, door path) the height is right; five blows remove the slab and
  two the earth; blast in the core and at the edge; earth gone from below takes the slab; save and load, and a save from
  before; nothing in the layouts moved.
- **Walking**: players, zombies and survivors cross kerbs both ways, crouched and crawling too, into houses with a paved
  path, without stopping. `test/path.test.js`, `floors`, `cars`, `seats`, `solids`, `survival`, `town` and `horde` stay green.
- **Mesh**: no gaps between neighbouring cells and chunks, no slab where the function says none.
- **Pictures** of the five places of the trial, plus night with a lamp, a corpse on the pavement, `/longsim` from above.
- **Cost** before and after: server tick within 5 %, building a chunk within 25 %.
- `npm test`, then deploy.
