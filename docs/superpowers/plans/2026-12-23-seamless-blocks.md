# Seamless blocks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Block textures run on across neighbouring blocks, and materials on the ground meet along their true line (#34).

**Architecture:** A pure module in `shared/` works out, per ground cell, which covers lie on it and how deep its corners
are inside them. The mesher writes that into vertex attributes. One array texture, sampled by place in the world, and a
patch of `MeshStandardMaterial` draw it.

**Tech Stack:** three.js 0.169 (WebGL2, `DataArrayTexture`, `onBeforeCompile`), vite, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-23-seamless-blocks-design.md`. Read it first, and look at its picture. Beside
it, `...-trial.js` is the code that made the picture: drawings, numbers and shader come from there.

## Global Constraints

- Only looks: nothing in `server/`, saves, `MAP_VERSION` or what a block is made of changes. No new random numbers in world generation.
- One texture unit for all materials: 512 px for 2 m, repeat, mipmaps, linear, anisotropy 8, `NoColorSpace`.
- Fraying (10-15 cm) only where `grass`, `earth`, `gravel` or `soil` is on either side; otherwise one pixel wide.
- Slabs 40 x 20 cm in running bond. Bricks 1/6 m wide, 1/12 m high.
- `shared/covers.js` imports no three.js. Chunk building within 25 % of before, frame at most 1 ms more at 1920 x 1080.
- Work on `main`. Commits carry `(#34)`, never "fixes" or "closes".
- #30 (water) and #33 (glass) also change `voxelworld.js` and may be in already: keep what they added.

## Review Focus

- A layout without lanes or paint (`/battle`, `/pathdebug`, `/survivors`): grass everywhere, no error (Task 1).
- A photo that does not load: a drawn stand-in, never black (Task 2).
- Digging in a border cell and in its neighbour: the borders around stay where they were, the row below shows its own material (Task 3).
- Negative coordinates and chunk edges: no jump in pattern or border (Tasks 1, 3).
- A road over a buried building (story): covers are drawn there too (Task 3).

## Files

| File | What for |
|---|---|
| `shared/covers.js` (new) | strokes, and what covers a cell how deep |
| `shared/voxel.js` | `makeVoxContext` keeps the raw lists |
| `client/render/tiles.js` (new) | the pictures and the array texture |
| `client/render/blockMaterial.js` (new) | the shader patch |
| `client/render/voxelworld.js` | attributes instead of atlas rectangles |
| `client/render/textures.js`, `preload.js` | atlas shrinks to crack stages; preload waits for the photos |
| `test/covers.test.js`, `test/blocks.view.test.js` (new) | tests |

---

### Task 1: What covers a cell

**Files:** Create `shared/covers.js`, `test/covers.test.js`. Modify `makeVoxContext` in `shared/voxel.js`.

**Interfaces:**
- Produces: `coverIndex(paint, lanes) -> index` (strokes bucketed by 8 m; both arguments may be undefined).
- `coverField(index, gx0, gz0, n) -> (dx, dz) => cell`, for the n x n cells from there.
- `cell = { base: kind, over: [{ kind, d: [d00, d10, d01, d11] }], mark }`. Kinds are `'grass'` and those of lanes and
  paint. `d` in metres, positive inside, corners in the order (x0,z0) (x1,z0) (x0,z1) (x1,z1). `over` has 0 to 2 entries, topmost last.
- `mark` is null or `{ across: [4], along: [4], halfW, halfLen }`, distances of the corners from the middle of the nearest `line` lane, signed.
- `vctx.paintList`, `vctx.lanes`: the lists as handed to `makeVoxContext`.

- [ ] **Step 1: Failing tests** in `test/covers.test.js`:
  - `no lanes, no paint`: every cell is `{ base: 'grass', over: [], mark: null }`.
  - `a straight road`: lane `{ kind: 'asphalt', w: 6, walk: 2, p: [[-20, 0], [20, 0]] }`: the cell at z 0 has base `asphalt` and nothing over it; with the lane moved to z 0.25, the cell at z 3..3.5 has base `paving`, one `asphalt` over it, `d` = +0.25 at the inner corners and -0.25 at the outer ones, within 1e-6.
  - `picture and block agree`: for `generateWorld(31802)`, `generateWorld(7)`, `generateVillageWorld(5)`, `generateHordeWorld(7331)`: over all cells with an `over`, the topmost kind whose mean `d` is > 0 (else `base`) equals `paintLanes(paintCells(paint), lanes without 'line')` or `'grass'` in at least 99.5 %.
  - `never more than two`: in the same worlds, before cutting to two, no cell has more. Export `cellStrokes` for it if needed.
  - `corners agree`: neighbouring cells, also across two fields side by side and at negative coordinates, give equal `d` for the same stroke kind at shared corners when both list it.
  - `a mark is exact`: lane `line`, w 0.5, from [0, 0] to [3, 3]: at every corner of the cells it touches, `across` and `along` equal the analytic values within 1e-6.
- [ ] **Step 2:** `node --test test/covers.test.js`, expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Strokes in painter's order: every lane with `walk` as `paving` of radius `w / 2 + walk`, every lane except `line` with radius `w / 2`, then every paint rectangle rounded outward to whole cells like `paintCells`. Depth in a lane is `radius - distance to its nearest stretch`, in a rectangle the smallest distance to a side. Per cell, in order: skip a stroke whose deepest corner is < -0.2; one whose shallowest corner is > 0.2 becomes the base and clears `over`; one of the same kind as the entry below it is merged into it (larger `d` per corner; into a base: dropped); anything else is pushed. Keep the last two. No mark where a paint rectangle is the base or over it. The per-chunk work is only done for strokes of the buckets it touches.
- [ ] **Step 4:** the test file passes. Run it in parallel with `node --test test/core.test.js test/town.test.js test/survival.test.js`.
- [ ] **Step 5: Commit** `What covers the ground, from the true lines (#34)`.

### Task 2: The pictures

**Files:** Create `client/render/tiles.js`. Modify `client/render/textures.js`, `client/render/preload.js`. Test `test/blocks.view.test.js`.

**Interfaces:**
- Produces: `LAYERS` (names in order: grass, earth, asphalt, paving, gravel, line, soil, brick, concrete, rock, wood, cracks), `layerOf(name) -> number`, `tileTexture() -> THREE.DataArrayTexture`, `tilesReady() -> Promise` (resolves also when a photo fails).
- `getAtlas()` keeps its shape but holds only `crack:1..CRACK_STAGES`; `preloadTextures()` awaits `tilesReady()`.

- [ ] **Step 1: Failing test** `every material has a layer`: each key of `BLOCK_MATERIALS` and `GROUND_TOPS`, plus `grass` and `cracks`, gives a `layerOf` >= 0. (Load client modules as `test/worldView.test.js` does; no `document` at import time.)
- [ ] **Step 2:** run it, expected: FAIL.
- [ ] **Step 3: Implement.** Take the drawings from the trial file. Every picture is drawn nine times shifted by its size, so it tiles. Grass, earth and wood get a stand-in made of `drawDirt`/`drawWood` in that same way, replaced by the photo when it loads. URLs with `import.meta.env.BASE_URL`, as in `textures.js` now. Remove from `textures.js` what nobody draws any more, and `variants` from `BLOCK_MATERIALS` if nothing reads it after Task 3; `variantOf` stays.
- [ ] **Step 4:** the test passes.
- [ ] **Step 5: Commit** together with Task 3; until then the old atlas is still in use.

### Task 3: Mesher and shader

**Files:** Create `client/render/blockMaterial.js`. Modify `client/render/voxelworld.js` (`materials`, `rects`, `pushFace`, `makeGeo`, `_buildChunk`). Test `test/blocks.view.test.js`.

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: `blockMaterial(params) -> THREE.MeshStandardMaterial`, used for `earthMat` (roughness 1) and `woodMat` (0.95).
- `faceLayers(ci, m, gy, normalY, cell) -> { lay: [base, over1, over2], over, mark }`, exported from `voxelworld.js`, layers as numbers, -1 for none.
- Attributes per vertex: `lay` (3), `edge` (2, -9 where unused), `mark` (4: across, along, halfW, halfLen; halfW 0 for none). `lay` and `normal` as small integers. No `uv` on these two meshes; the crack mesh keeps its own.

- [ ] **Step 1: Failing tests** for `faceLayers`: top face of the surface row with cell `paving` under `asphalt` gives `[paving, asphalt, -1]`; its side face gives the block's material alone; the top of the row below, uncovered by digging, gives `earth` under a road and `grass` on open ground (as today); inside a footprint the block's material; over a building with `vox.buried` the covers again.
  And `digging moves no border`: build a chunk twice with a stubbed scene, once with one border block in `destroyed`; the `lay` and `edge` values of every other top face are the same.
- [ ] **Step 2:** run, expected: FAIL.
- [ ] **Step 3: Implement the mesher.** `ChunkedVoxelWorld` makes one `coverIndex(vctx.paintList, vctx.lanes)` and a `coverField` per chunk. Corners of a top face in the order of `FACES` (a, b, c, a, c, d) are entries 0, 2, 3, 0, 3, 1 of `d`.
- [ ] **Step 4: Implement the shader** after `patch` in the trial file, with `highp` floats: place from the world position by the face's normal; `textureGrad` everywhere, because the branches have no derivatives of their own; marks as `min(halfW - abs(across), halfLen - abs(along))`, mixed over one pixel, on top of both layers. Give the material a `customProgramCacheKey`.
- [ ] **Step 5:** `node --test test/blocks.view.test.js test/covers.test.js test/worldView.test.js test/lights*.test.js` passes; `npx vite build` succeeds.
- [ ] **Step 6: Commit** `Block textures run on, borders follow the true line (#34)`.

### Task 4: Look at it and measure

**Files:** nothing stays; a page and a script for pictures live in the scratch folder or are deleted before the commit.

- [ ] **Step 1: Pictures**, before (`git stash` or an export of the commit before) and after, on a free port. A page builds `WorldView.buildLayout(generateWorld(31802))`, waits for `tilesReady()`, streams all chunks and renders once. Camera as `x, height over ground, z, yaw, pitch`:
  street `-117.48,1.7,229.83,11.36,-0.5`; junction `-128.4,2.2,239.8,2.33,-0.35`; track `112.1,2.2,11.9,0.13,-0.35`; the street again with the blocks round `-114.8, 228.4` dug out.
  Then in the real pages: corner of a brick house, a wall of two storeys, the bunker's cave and hall, a damaged block, build view, night beside a lamp, `/longsim` and `/pathdebug` from above.
- [ ] **Step 2: Look at every picture** against the one in the spec. Look for: thin lines, repeats seen from above, jagged markings, blur at one's feet, brightness unlike before, black surfaces. Walk some metres and compare two frames for flicker.
- [ ] **Step 3: Measure** `_chunkMs` over all chunks of the first load, before and after, three runs each, and the frame time at 1920 x 1080 on a real graphics card if Chrome gets one (`chrome://gpu`, not swiftshader). Over the limit: first drop the second sample beyond 30 m, then look at the attributes. Numbers go on the issue; if there was no graphics card, say so there, Alex then checks it in the review.
- [ ] **Step 4:** fix what was found, with a test where one is possible, and commit.

### Task 5: Notes, deploy, report

- [ ] **Step 1:** `CLAUDE.md`, a short entry "Block looks": pictures are layers of one array texture chosen by place in the world; borders come from `shared/covers.js`, which has to follow `paintLanes`; a new material needs a layer and a drawing that tiles; the crack stages are all that is left of the atlas.
- [ ] **Step 2:** `npm test`, everything passes.
- [ ] **Step 3: Commit, push**, `scripts/deploy.sh`, look at the reported street on prod.
- [ ] **Step 4:** mark report `5sjkn` solved with a description for players (`scripts/reports.mjs solve`, inside the container).
