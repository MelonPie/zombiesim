# Rough Walls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Blocks lose their shine; wood, brick, paving, concrete and rock get relief, tones of their own and no visible repeat.

**Architecture:** Two new modules without DOM: `stoneDrawing.js` draws concrete and rock into arrays, `relief.js` turns a picture
into slopes and joints. `tiles.js` puts both into textures once the photos are in. `blockMaterial.js` picks the piece, tones it and
bends the normal; a `define` takes the relief out on Low and Off.

**Tech Stack:** three.js r169 (`MeshStandardMaterial` with `onBeforeCompile`), GLSL ES 3, `node --test`, puppeteer-core with Chrome.

**Spec:** `docs/superpowers/specs/2026-12-28-rough-walls-design.md`. Look at its picture first: that is the goal.
**Trial:** `docs/superpowers/specs/2026-12-28-rough-walls-trial.patch`, `-concrete.py`, `-rock.py`. Take the numbers from there where
this plan names none. Do not apply the patch: its known faults are named in the tasks.

## Global Constraints

- Client only: nothing under `server/` or `shared/`, no change of the mesh, `MAP_VERSION` stays.
- Strength, the same for all five: relief 0.55, tones and stains 0.6. Tone per piece: wood and brick in full, paving 0.6 of it,
  concrete and rock none.
- No lines on concrete, no tone by rows on it. Cracks on concrete rare and faint, none on rock. Asphalt keeps its cracks as they are.
- No specular light on any block. Grass, earth, asphalt, gravel, line and soil change in nothing else.
- Everything goes by the place in the world, never by the block (#34).
- One more texture at most; never more than 16 in the fragment shader with all eight lamps and the sun.
- Relief only with Shadows on Full; pages without that setting have it.
- Commits carry `(#81)`, never "fixes" or "closes".

## Review Focus

- A photo does not load, or late: walls are never black, and wood gets the relief of the picture that is really there (Task 2).
- Pavement beside road, and the tuft at a kerb: the relief of the slabs must not run on over asphalt or grass (Task 3).
- Places with negative coordinates: boards and bricks go on past 0 without a jump, map and `/longsim` lie on both sides (Task 3).
- Shadows changed during play: relief goes and comes without a reload and without another change of the light count (Task 4).
- Build view and cutaway (`/pathdebug`): faded wood shows no holes or flicker (Task 5).

---

### Task 1: Concrete and rock, drawn without a canvas

**Files:**
- Create: `client/render/stoneDrawing.js`
- Test: `test/stoneDrawing.test.js`

**Interfaces:**
- Produces: `drawConcrete(S = 512) -> { rgba: Uint8ClampedArray(S*S*4) }` and
  `drawRock(S = 512) -> { rgba: Uint8ClampedArray(S*S*4), height: Float32Array(S*S) }`, height in px of the picture. Pure, no DOM,
  the same result at every call (seeded, `Math.random` is not used).

- [ ] **Step 1: Write the failing tests.** `at(a, x, y)` reads red at a wrapped place.
  - `they are the same every time`: two calls, `deepEqual` for `rgba` and `height`.
  - `they tile`: for both pictures and `height`, the mean step between column 511 and column 0, and between row 511 and row 0,
    is at most 1.5 times the mean step between neighbours inside.
  - `the grey of before`: mean red of the concrete within 131 ± 4, of the rock within 109 ± 6; alpha 255 everywhere.
  - `no lines across the concrete`: the mean of each row differs from the mean of the 20 rows around it by less than 4.
  - `concrete has holes`: between 0.1% and 3% of the pixels are more than 25 darker than the mean.
  - `rock has edges and no steps`: `max(height) - min(height)` between 25 and 60, and no two neighbours (wrapped) differ by more than 8.
- [ ] **Step 2: Run** `node --test test/stoneDrawing.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement**, after `-concrete.py` and `-rock.py` with their numbers: smooth noise on a wrapping grid; for the rock
  `folded(nx, ny)`, corners at random places and heights with flat triangles between them, drawn wrapped, then read through the warp.
  The random numbers differ from numpy's, so the picture will not be the same: choose seeds that look like the spec's picture (Task 5).
- [ ] **Step 4: Run** the test again. Expected: PASS. Also print the time of both: over 200 ms together on this machine when it is
  otherwise idle, write them with a script (`scripts/stone-pictures.mjs`) to `client/public/textures/` instead (concrete.jpg, rock.jpg,
  rock-height.png), load them like the photos, and keep the tests on the functions.
- [ ] **Step 5: Commit** `Concrete and rock drawn anew (#81)`.

### Task 2: The relief texture

**Files:**
- Create: `client/render/relief.js`
- Modify: `client/render/tiles.js`
- Test: `test/relief.test.js`, `test/blocks.view.test.js`

**Interfaces:**
- Consumes: `drawConcrete`, `drawRock`.
- Produces in `relief.js`: `RELIEF = ['wood', 'brick', 'paving', 'concrete', 'rock']`, the order of its layers;
  `WOOD_JOINTS = [3, 88, 8, 91, 10, 87, 20, 102, 20, 107, 1, 88, 5, 132]`, px of 512, one per row;
  `jointAt(name, x, y, S = 512) -> number`, px to the nearest joint, `Infinity` for concrete and rock;
  `reliefOf(name, rgba, height = null, S = 512) -> Uint8Array(S*S*4)`: red and green the slope along x and y as `128 + slope * 60`,
  clamped, blue 255 on a piece down to 0 in the middle of a joint, alpha 255.
- Produces in `tiles.js`: `reliefTexture() -> THREE.DataArrayTexture` with `RELIEF.length` layers, wrapped, mipmapped and filtered like
  `tileTexture()`. There at once and flat (128, 128, 255, 255), filled when the photos are in or have failed. `tilesReady()`
  resolves after that. Both textures are sent to the graphics card once more, not once per layer.

- [ ] **Step 1: Write the failing tests** in `test/relief.test.js`:
  - `a flat picture has no slope`: `reliefOf('concrete', grey)` is 128, 128, 255 everywhere.
  - `the joints of the bricks`: `jointAt('brick', 0, 5) < 1`, `jointAt('brick', 21.33, 5) > 9`, and in the next row half a brick
    on: `jointAt('brick', 21.33, 26) < 1`. Bricks are 512/12 x 512/24 px, paving 512/5 x 512/10.
  - `the boards of the photo`: for each row r, `jointAt('wood', WOOD_JOINTS[r] + k * 512 / 3, (r + .5) * 512 / 14) < 1` for k = 0, 1, 2.
  - `light mortar lies deep all the same`: a picture with brick 80 and mortar 160 has blue < 60 on the joints, and the slopes on
    both sides of a horizontal joint point down into it (green < 128 above, > 128 below).
  - `wood is shallower than brick`: the largest slope of flat grey wood is less than half of that of flat grey brick.
  - `rock goes by its height`: with a `height` that rises 1 px per px along x inside, red is above 170 there, whatever the picture.
  - `it tiles`: for a picture of noise, the relief of the picture shifted by 100 px (rock, with height) is the shifted relief.
- [ ] **Step 2:** In `test/blocks.view.test.js` add `the relief waits for the photos`: before `tilesReady()` all of
  `reliefTexture()` is flat, afterwards (photos fail there) the brick layer has a value other than 128, `colorSpace` is `NoColorSpace`,
  and depth is 5.
- [ ] **Step 3: Run** `node --test test/relief.test.js test/blocks.view.test.js`. Expected: FAIL.
- [ ] **Step 4: Implement.** Heights as in `reliefTexture` of the trial (`grain`, `depth`, `wide`, the blur of 7 px twice; rock
  `height * 0.8`). The trial works out all twelve layers; only five are needed.
- [ ] **Step 5:** In `DRAW` of `tiles.js`: concrete and rock put the arrays of Task 1 in place, their old drawings and seeds go;
  the stand-in of wood gets 14 rows with joints at `WOOD_JOINTS`, so that relief and pieces fit it.
- [ ] **Step 6: Run** both tests. Expected: PASS. **Commit** `Relief of the blocks, worked out from their pictures (#81)`.

### Task 3: Pieces, stains, relief and no shine in the shader

**Files:**
- Modify: `client/render/blockMaterial.js`
- Create: `client/render/pieces.js`
- Test: `test/pieces.test.js`, `test/blockShader.test.js`

**Interfaces:**
- Consumes: `reliefTexture()`, `RELIEF`, `WOOD_JOINTS`, `layerOf`.
- Produces: `pieces.js`: `pieceAt(name, x, y) -> [column, row]` in metres of the world, the JS twin of `piece()` in the shader, there
  for the tests; the numbers of the pattern are exported once and written into the GLSL from there: `PATTERN = { wood: { rows: 7, wide: 2 / 3 },
  brick: { rows: 12, wide: 1 / 6 }, paving: { rows: 5, wide: 0.4 } }` (rows per metre).
- Produces: `blockMaterial(params)` as before; `mat.defines.RELIEF = ''` from the start; exported `shaderOf(sh)` that does the replacing on
  `{ vertexShader, fragmentShader, uniforms }`, so that tests reach it.

- [ ] **Step 1: Write the failing tests.** `pieces.test.js`:
  - `a brick is one piece, its neighbour another`: `pieceAt('brick', .01, .01)` equals `(.15, .07)`, differs from `(.18, .01)` and `(.01, .09)`.
  - `every other row is shifted by half`: in row 1 the border lies at x = 1/12.
  - `past zero it goes on`: for all three, walking x from -3 to 3 in steps of 1 cm, the column grows by 0 or 1 at each step and each
    piece is as wide as `wide` says (within 1 cm); the same for rows along y.
  - `borders of pieces are the joints of the relief`: wherever `pieceAt` changes, `jointAt(name, x * 256, y * 256) < 3`, taken modulo 512.

  `blockShader.test.js`, on `ShaderLib.standard`:
  - `everything it replaces is still in three`: `#include <...>` of `common`, `map_fragment`, `normal_fragment_maps`,
    `lights_physical_fragment`, `lights_fragment_begin` once each; `ShaderChunk.lights_fragment_begin` has three `RE_Direct( directLight,`.
  - `each light asks the flat face first`: after `shaderOf`, each of the three is preceded by the line that darkens `directLight.color`.
  - `without RELIEF nothing looks it up`: `textureGrad(bumps` and `uniform sampler2DArray bumps` only stand between `#ifdef RELIEF` and `#endif`.
- [ ] **Step 2: Run** `node --test test/pieces.test.js test/blockShader.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement the colour**, as in `layer()` of the trial: wood moves to a random board of the photo; tones, the darker one
  in seven, stains; concrete gets its second look (not turned) and its faint cracks (layer `cracks`, 5 m wide) and leaves the branch of
  asphalt. Hashes and derivatives from before the move. Strengths as in Global Constraints, as constants, not uniforms.
  One fault of the trial: the second look of the rock is mixed in after the stains and covers them; mix first, then stain.
- [ ] **Step 4: Implement the relief**, in `#ifdef RELIEF`:
  - `layer()` hands back the slope with the colour, `look()` adds it up over the sides as in the trial. Not for a layer outside of
    `RELIEF`: slope 0. The joint darkens as in the trial.
  - *Fault of the trial: only the last `look()` counted.* In `COLOUR` the slope is mixed with exactly the weights of the colour
    (`a1`, `a2`, tuft, marking).
  - The turned second look of the rock takes its relief along, turned back (`TURN` in the trial).
  - Fade `1. - smoothstep(.008, .04, px)`, and no lookup where that is 0.
  - `normal_fragment_maps`: slope without its part along the face, taken off the world normal, then `viewMatrix`, as in the trial.
- [ ] **Step 5: No light from behind.** With the unbent normal in view space, `flatNormal`, before each `RE_Direct`:
  `directLight.color *= smoothstep( 0., .08, dot( flatNormal, directLight.direction ) );`, in `#ifdef RELIEF`.
- [ ] **Step 6: No shine.** After `lights_physical_fragment`: `material.specularColor = vec3( 0. ); material.specularF90 = 0.;`, always.
- [ ] **Step 7: Run** the two tests and `node --test test/blocks.view.test.js test/slabs.view.test.js test/smooth.view.test.js test/lightsShader.test.js`. Expected: PASS.
- [ ] **Step 8: Does it compile?** Open Survival in headless Chrome (puppeteer-core, `/usr/bin/google-chrome`, `--no-sandbox --use-gl=swiftshader
  --enable-unsafe-swiftshader`) and collect the console. Expected: no `THREE.WebGLProgram` error. With a torch in the belt count the
  samplers of the block program (`gl.getActiveUniform` over `renderer.info.programs`, arrays by their size): at most 16.
- [ ] **Step 9: Commit** `Boards, bricks and slabs of their own, with relief and without shine (#81)`.

### Task 4: The setting

**Files:**
- Modify: `client/render/blockMaterial.js`, `client/main.js` (`applyShadowQuality`)
- Test: `test/blockShader.test.js`

**Interfaces:**
- Produces: `setBlockRelief(on: boolean)`: sets or deletes `defines.RELIEF` on all materials made by `blockMaterial` and on those
  made later, with `needsUpdate` only where it changed.

- [ ] **Step 1: Write the failing test** `relief goes and comes`: two materials; `setBlockRelief(false)` takes the define off both and raises
  `version` by one; again `false` leaves `version` alone; a third made now has none; `true` brings it back to all three.
- [ ] **Step 2: Run** `node --test test/blockShader.test.js`. Expected: FAIL. **Implement**, and call
  `setBlockRelief(shadowQuality === 'full')` in `applyShadowQuality`. **Run** again. Expected: PASS.
- [ ] **Step 3:** In the browser switch Full, Low, Off, Full: relief goes and comes, no error in the console.
- [ ] **Step 4: Commit** `Relief only with shadows on Full (#81)`.

### Task 5: Look, measure, deliver

**Files:**
- Modify: `CLAUDE.md` ("Block looks"), numbers in the files above where the pictures ask for it

- [ ] **Step 1: Pictures of the real game**, before (commit before Task 1) and after, from the same places: a wooden house at night by
  torch, a brick house by day, pavement at a kerb, concrete in the bunker, a cave of `/story`, `/longsim` from above, build view with faded
  wood, `/pathdebug`. Hold them against the picture of the spec. Not good: a grid of 50 cm, wood that looks like masonry, lines or blobs on
  concrete, spots or cracks on rock, glowing joints on the dark side of a wall, relief on asphalt or grass, the same mark every 2 m.
- [ ] **Step 2: Walk** along a brick wall and over pavement in some twenty small steps, a picture each: nothing flickers in the distance.
- [ ] **Step 3: Measure** at the same place before and after, on Full and on Low: median time of 200 frames with `gl.finish()`, three
  runs each, in turns, with nothing else running. By a real graphics card if Chrome gets one here (`gpu` in the client log says which);
  numbers from swiftshader only as a ratio, and say so. Also the time until `tilesReady()`.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5:** `CLAUDE.md`, under "Block looks": relief and pieces, that joints and pieces share their numbers, that slopes are mixed like
  colours, that a new hard material needs an entry in `RELIEF`, and the setting. Commit, push, `scripts/deploy.sh`.
- [ ] **Step 6:** Mark report `p7a2r` solved with a description. Report on the issue: pictures, frame times (say it plainly if Full takes over
  10% longer), loading time, and that Alex wants to try it on the machine with Intel HD Graphics 400.
