# Rough walls: relief and variation for the blocks (#81)

Bug report `p7a2r`, Survival: "the walls look so glossy in light. is there a normal map or something else we can use
to give them roughness. also all the blocks look uniform. is it possible to make them vary a little so it doesnt
look so repetitive."

![Today on the left, the design on the right; concrete twice as designed](2026-12-28-rough-walls-trial.jpg)

The code behind the pictures is `2026-12-28-rough-walls-trial.patch` and, for
concrete and rock, `2026-12-28-rough-walls-concrete.py` and `-rock.py`:
a throwaway to take numbers and shader from, not to be applied. It was seen in a bare test scene only, not in the game.

## Why

By torchlight a wall is a smooth sheet with a bright pool on it, and everywhere the same planks. It should read as
rough boards, bricks and slabs that somebody put there one by one.

## What gets built

- **No shine on blocks**: the specular light of the block material is off, for every material, ground included. At
  roughness 0.95 a sheen is left that one sees along a wall; the trial shows it gone.
- **Relief** on wood, brick, paving, concrete and rock: grain, and joints that lie deeper and darker.
- **Each board, brick and paving slab has a tone of its own**, by its place in the world. About one in seven is darker.
- **Each place in a wooden wall shows some board of the photo**, drawn by the place, so nothing repeats every 2 m.
- **Large soft stains** over all five.
- **New concrete, drawn in code**: grain of many sizes, ragged lighter patches and small air holes in place of the
  blurry blobs, which looked mashed. The lines every metre go, relief and picture; no tone by rows of a metre either, that
  brings them back. A second, larger look at the same picture is mixed in by patches, colour only, so nothing repeats every
  2 m. It is not turned. Cracks on concrete become rare and faint; those of asphalt stay as they are.
- **New rock, drawn in code**: flat broken faces in three sizes that meet at hard edges, with grain, in place of the dark
  round spots. No cracks. Its relief comes from the height it is drawn from, not from its brightness. The second,
  turned look that hides the repeat takes its relief along, turned as well.
- In every mode and on every page that shows blocks.

**What it must not change:** server, saves, `MAP_VERSION`, what a block is, the mesh. Grass, earth, asphalt, gravel,
markings and furrows only lose their shine. The kerb stones (`stoneMaterial`), props and models stay as they are.

**It would be a failure if** the 50 cm grid of blocks showed again (#34), wood looked like masonry, walls flickered while
walking, or it cost a noticeable part of the frame rate on a weak machine.

## Approaches

What varies: Alex chose boards and bricks, plus large stains, over whole blocks, which would show the grid.

How the relief is made:
1. **Chosen by Alex: worked out from our own pictures once, when the page loads.** Fits photo and drawings alike,
   nothing to download. One more texture (some 7 MB for five layers with mipmaps) and a lookup per side.
2. In the shader from the brightness. No memory, but several lookups per pixel, and it shimmers far away.
3. Ready normal maps of ambientCG. Best for wood, but none fit the drawn materials.

How strong: Alex saw today, gentle and strong side by side and chose **gentle for wood, brick
and paving**. Concrete and rock were judged at the same strength.

Which concrete: Alex chose the drawn one over two photos of ambientCG (Concrete034, Concrete042A).

Which rock: Alex chose the evenly hewn one over layers and over larger chunks with notches. The first tries with cracks between
cells looked like dried mud: heights must meet at the edges, without a step.

## How it works

**The relief texture** is a second `DataArrayTexture` beside the pictures: slope in two channels, depth of the joint
in a third (it darkens the joint). Only the five layers that need it. It is made after the photos are in, or wood
gets the relief of its stand-in.

- *Height is not brightness alone.* The mortar of the bricks is lighter than the bricks and would stand out. So joints
  come from the known pattern, and brightness, with a wide blur taken off, only gives the grain in between.
- *Wood needs shallow, thin joints*: at the depth of the bricks it was taken for masonry.
- The photo `planks.jpg` has 14 rows of three boards, each a third of the width. Its joints start, in px of 512, at
  3, 88, 8, 91, 10, 87, 20, 102, 20, 107, 1, 88, 5, 132 (row 0 is the first row of the image data). The drawn stand-in
  has eight planks: draw it with the same joints instead, then both fit.

**Which piece** a pixel belongs to follows from its place: rows and widths of the pattern, counted on through the whole
world and never per picture. Wood moves the lookup to a random board of the photo, colour and relief together. The
derivatives are those from before the move (`textureGrad`, as now), or the joints get a line of wrong mipmap.

**Turning it to the face**: the picture is laid on from up to three sides. The slope along each of the two axes of the
picture is taken off the world normal, weighted like the colours, then the normal goes to view space.

**Far away** the relief fades out before it is finer than the pixels, and then it is not looked up either.

**Setting "Shadows"**: relief only on Full. On Low and Off the lookup is not in the program at all (a `define`),
switched only by the setting, like `setTorchShadows`. Tones, stains and the missing shine stay. Pages without that
setting have the relief.

**Light from behind**: a bent normal can face a light that the wall itself turns its back on; in the trial, at a higher
strength, joints glowed on the dark side of a wall. A face turned away from a light must get nothing from it.

## Numbers from the trial

Strength of the relief 0.55, of tones and stains 0.6, the same for all five materials. Tones per piece: wood and brick in
full, paving 0.6 of that, concrete and rock none.

Tone: ±17%, a little warmer or colder, the dark ones 20% less; stains up to 32%, times the strengths above. The rest is in the patch.

## Calls made by Claude, not by Alex

- The five materials; ground stays without relief, it fills most of the screen outdoors.
- Relief off on Low and Off.
- Cracks on concrete rare and faint, none on rock.
- Concrete and rock are drawn when the page loads, like the rest. If that takes more than some 200 ms together, a script makes
  them once and they ship as files.
- Numbers may be tuned in the game, as long as the look stays that of the picture.

## How to tell it works

- Tests: the relief texture has slopes at joints and none for flat pictures; its joints fit those of the pictures;
  relief tiles at the edges; the pieces of the shader that are replaced still exist in three (as `test/lightsShader.test.js` does).
- Pictures before and after from the real game: a wooden house at night by torch, a brick house by day, concrete in
  the bunker, a cave, pavement, `/longsim` from above, the build view with faded wood.
- No shader error, and never more than 16 textures in the fragment shader with all eight lamps and the sun.
- Frame times before and after at the same place, on Full and on Low, by a real graphics card if there is one, and the
  time the relief takes on loading. The machine of the report (Intel HD Graphics 400) is Alex's to try in the review; the
  agent says so on the issue. If the frame takes more than about 10% longer on Full, the agent reports it.
- The report `p7a2r` is marked solved with a description.
