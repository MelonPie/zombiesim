# Blocks without visible seams (#34)

Bug report `5sjkn`, Survival: "there are visible seams between the voxels ... so it looks more planar. but also
not repetitive. there should be variation between the blocks. maybe adjacent blocks of the same type can be
part of a bigger texture face".

![Today on the left, the trial on the right](2026-12-23-seamless-blocks-trial.jpg)

Alex saw these pictures and wants this look. The code behind them is `2026-12-23-seamless-blocks-trial.js`: a
throwaway to take numbers, drawings and shader from, not to be copied as it is.

## Why

Every face of a 0.5 m block shows one whole tile of an atlas. The tiles do not continue in each other, asphalt has
only one (the same crack every half metre), and mipmaps let neighbouring tiles bleed in, which are the thin lines.
Ground, streets and walls should read as surfaces, not as a grid.

## What gets built

- **Textures run on across blocks**, for every material: grass, earth, asphalt, paving, gravel, markings, furrows,
  brick, concrete, rock, wood. Walls, floors, roofs and the sides of holes as well.
- **No visible repeat**: soft light and dark patches many metres wide, and in materials without a pattern a second,
  turned sample of the same picture. Asphalt and concrete get a few long cracks from a picture 7 m wide.
- **True borders between materials on the ground**: roads, pavements and tracks follow their real line, diagonal
  and curved, instead of a staircase. Hard against hard is crisp. Where grass, earth, gravel or furrows are
  involved the border frays by some 10-15 cm.
- **Road markings** are clean slanted rectangles.
- In every mode and on every page that shows blocks, because all of them use `ChunkedVoxelWorld`.

**What it must not change:** the server, saves, `MAP_VERSION`, what a block is made of, digging. Holes stay square.
Steps in the ground stay square too. The crack overlay still sits on the one damaged block. No outline is added
to blocks.

**It would be a failure if** the ground blurred at one's feet, flickered while walking, looked like a carpet of
equal patches from above (`/longsim`, `/pathdebug`), or cost a noticeable part of the frame rate.

## Approaches

1. **Chosen by Alex: the graphics card draws the border.** Each block near a border carries how far its corners
   are from the true line; the shader picks the material per pixel. Sharp at any distance, frays, hardly any mesh.
2. Cut the faces along the border. Less shader, but more triangles, slower chunks, and no fraying.
3. One big picture of the ground from above. Blurry close by, or too much memory.

Alex also chose true borders over leaving the staircase or only fraying its steps.

## How it works

**Pictures.** One `DataArrayTexture`, a layer per material plus one for the cracks, 512 px for 2 m (the sharpness of
today), repeating, mipmaps, linear filter, anisotropy 8. Layers cannot bleed into each other, and it is one texture
unit. No colour space, like the atlas now, or everything gets darker. Grass, earth and wood are the whole photos,
which already tile; the others are drawn in code so that left meets right and top meets bottom. While a photo is
missing its layer has a drawn stand-in, never black. Slabs are 40 x 20 cm in running bond; bricks keep today's
size, so that their joints meet at the corners of houses. The atlas keeps only the crack stages.

**Place in the picture** comes from the place in the world: from above x and z, on walls the horizontal axis and y.
So a pattern runs on across chunks and storeys.

**Borders.** The strokes are the ones of `paintLanes`, in its order: all pavements, the lanes, then `layout.paint`.
Paint rectangles count as the whole blocks they cover (as `paintCells` rounds them), or picture and block disagree.
For each open ground cell at the surface: the last stroke that covers it wholly is the bottom layer; what lies over
it partly comes on top, neighbouring strokes of one kind merged, at most two. Measured in four worlds, two is always
enough. Per corner goes the depth inside the stroke; the shader mixes over one pixel, plus noise where it frays.
The rule lives in `shared/` and is pure, so that tests reach it.

**Markings** (0.5 m wide, 3 m long) are narrower than a block can tell from its corners; in the trial they were
jagged. A cell near one carries the distance across and along its middle line instead, which are linear and hence exact.

**Which faces:** borders only on top faces of the surface row under the open sky, and over buried buildings. In a
footprint, on side faces and in holes it is simply the block's material. Grass as today: also one row below the surface.

**Build view, cutaway, roofless** work as before. Wood keeps a material of its own because build view fades it.

## Calls made by Claude, not by Alex

- Slab size, coarser gravel and few long cracks are as in the trial, which Alex approved as a whole.
- Edges with a block's own height step are left alone, no kerb stones are added.
- `variantOf` stays, `voxel.js` uses it for hanging rock. `variants` in `BLOCK_MATERIALS` goes if nothing reads it.

## How to tell it works

- **Tests, headless**, in several seeds of Survival, `/longsim` and the horde hill: the material the picture shows at
  the middle of a block is the block's own in at least 99.5 % of border cells (99.8 % measured without markings); never
  more than two layers over the bottom one; neighbouring cells and chunks give the same depth at shared corners.
- **Pictures** before and after: the four places of the trial (seed 31802, the live world), a corner of a brick house,
  a wall of two storeys, the bunker's rock and concrete, a damaged block, build view, night with a lamp, `/longsim`
  and `/pathdebug` from above. Look at each.
- **Cost**: chunk building time per chunk before and after, within 25 %. Frame time on a real graphics card where one is
  available, at most 1 ms more at 1920 x 1080; if it is more, drop the second sample beyond 30 m first. If only
  software rendering is available, say so on the issue so that Alex checks it in the review.
- `npm test`, then deploy, then mark report `5sjkn` solved with a description.
