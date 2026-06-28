# Full Voxel World — Implementation Spec (hand-off for a fresh session)

This is a self-contained spec to convert ZombieSim to a **single global cubic voxel world**
(blocky ground, no slopes) and to fix **tool-belt drag-drop reliability**. It assumes no prior
context. Read the "Project orientation" section first.

---

## 0. Project orientation (what already exists)

- **Repo**: `/home/alex/git/zombiesim` (Node + vanilla three.js, ES modules). Not heavily git-tracked.
- **Run locally**: `npm install` then `npm run dev` (server :8080 + Vite :5173). Tests: `npm test`
  (Node built-in runner, `test/core.test.js`). Build client: `npm run build` → `dist/`.
- **Deployed**: host `ssh root@192.168.2.22`, dir `/opt/zombiesim`, served at
  **https://kreppen.skripnik.de/zombiesim** behind Traefik (Docker, external `proxy` network,
  Let's Encrypt, stripprefix `/zombiesim`). Redeploy:
  `rsync -az --delete --exclude node_modules --exclude dist --exclude data --exclude .git --exclude '*.log' ./ root@192.168.2.22:/opt/zombiesim/`
  then `ssh root@192.168.2.22 'cd /opt/zombiesim && docker compose up -d --build'`. Verify
  `curl -sI .../zombiesim/healthz`.
  **World reset** (snapshot schema changes here, so reset): `docker compose stop` →
  `docker run --rm -v zombiesim_zombiesim-data:/d alpine rm -f /d/world.json` → `docker compose up -d`.
- **Architecture**: authoritative Node `ws` server (`server/`) owns the world; clients send intents,
  render broadcast state. `shared/` is imported by both. Sim runs at 15 Hz (`NET.TICK_HZ`).
  - Server entry `server/index.js`: ws conn lifecycle, message switch, WORLD/STATE broadcasts,
    accounts (`server/accounts.js`, per-token username + persistent belt), action log
    (`server/log.js`), bug reports (`POST /report` → `data/reports/open/<id>.json`; manage with
    `node scripts/reports.mjs <list|show|solve|reopen> <id>`).
  - `server/World.js`: all state + `tick(dt)` + intent handlers + `netState`/`netWorld`/`snapshot`.
  - Client `client/main.js` orchestrates; `client/net.js` (ws), `client/render/*`, `client/ui/*`,
    `client/game/*`.
- **Static server cache headers** matter: HTML `no-cache`, hashed assets `immutable` (in
  `server/index.js`) — without this, browsers run stale bundles.
- **Headless client debugging**: `puppeteer-core` is a devDependency; system chromium at
  `/usr/bin/chromium-browser`. Pattern: temporarily add `window.__dbg = {worldView, net, entityView,
  scene, get game(){return game}}` in `main.js`, `npm run build`, run a local server, launch puppeteer
  with `--no-sandbox --use-gl=swiftshader --enable-unsafe-swiftshader --disable-dev-shm-usage`, use
  `waitUntil:'domcontentloaded'` (the WS keeps the network busy so `networkidle` never fires), and
  seed `localStorage` `zs_token`/`zs_name` to auto-login. Inspect `window.__dbg.*`. Remove the hook
  before deploy.

### Current voxel/terrain systems (TO BE REPLACED)
- `shared/voxel.js`: **per-building local** voxel grid. Buildings store `pos/size/rot∈{0,π/2}/floors/
  height/baseY/door`. Local cell `(i,k,j)`; `solidLocal`, `buildingVoxels` (type floor/roof/wall),
  `cellLocalPos`, `worldToLocal`, `isBuildingSolidAt`, `surfaceTopAt`, `spanBlocked`, `raycastVoxel`,
  `voxelCellAt`, `carveBuilding`, `voxelsInSphere`. Per building, sparse `destroyed:Set` + `health:Map`.
- `shared/terrain.js`: `terrainHeight(x,z,seed,digs)` smooth noise minus crater "digs" bowls.
- `shared/blocks.js`: `BLOCK_MATERIALS {wood:{durability:100,variants:3,tint},earth:{durability:60,...}}`,
  `CRACK_STAGES=4`, `materialOf(type)` (floor→earth else wood), `durabilityOf`, `variantOf(i,k,j,n)`,
  `crackStage(frac)`. **Keep this file.**
- Client `client/render/world.js` `buildVoxelMesh` (per-building merged mesh, atlas UVs) + crack
  overlay; `client/render/scene.js` `buildTerrain`/`rebuildTerrain` (heightfield mesh);
  `client/craters.js` (digs holder); `client/render/textures.js` (atlas — KEEP & reuse).
- Server `World.js`: `digs[]` (craters), `damageBlock`, `digGround`, `_damageAimedBlock`,
  `explode` (inner core destroy + falloff), `supportHeight/solidSpan/solidPointAt/isSolid` via
  per-building + terrain heightfield. Trees: `shared/trees.js` solid+destructible objects (KEEP).

### The two bugs this addresses
1. **Opposite-side destruction**: client renders building voxel mesh with `mesh.rotation.y = b.rot`
   (three.js Y-rotation = math −rot) but server `localToWorld` uses math `+rot` (`lx*cos − lz*sin`).
   For rot=π/2 buildings these mirror → destroying a block shows the hole/cracks on the opposite wall.
   The global-grid rewrite removes per-building rotation entirely → fixed implicitly. (Quick standalone
   fix if NOT doing the rewrite: set client `mesh.rotation.y = -b.rot` in `buildVoxelMesh`+`buildCrackMesh`.)
2. **Drag-drop ~2/10**: `updateLocalHud` (every STATE, 15 Hz) calls `inventory.setEquipped` →
   `renderQuickbar()` does `quickbar.innerHTML=''`, rebuilding the DOM; native HTML5 drag aborts when
   its source element is removed. Fix with custom pointer-drag + stop the re-render churn.

---

## 1. Decisions (locked with user)
- **Full cubic voxel world incl. ground** — blocky, **no slopes** (user accepted removing the
  deformable-slope terrain they previously wanted). One **global** voxel grid, `V=0.5`.
- Ship the voxel world AND the drag-drop fix in **one round**, deploy once (with world reset).
- Trees stay object-based (not voxelized). Buildings + ground become voxels on the global grid.

---

## 2. Global voxel model — `shared/voxel.js` (rewrite), `shared/terrain.js`, `shared/worldgen.js`

Grid: `V=0.5`. Cell `g=(gx,gy,gz)=[floor(x/V),floor(y/V),floor(z/V)]`. `vkey(gx,gy,gz)='gx,gy,gz'`.
A voxel is **solid** iff `!world.destroyed.has(vkey)` AND (`buildingMaterialAt` ≠ null OR terrain).

- **Terrain (procedural)**: `surfaceVy(gx,gz,seed)=Math.floor(terrainHeight(cx,cz,seed)/V)` where
  `cx=(gx+0.5)*V`. Earth voxel exists for all `gy ≤ surfaceVy`. `terrainHeight` keeps the noise but
  **drop the craters/digs param** (no smooth deformation now).
- **Buildings → global cells** (axis-aligned; rot only chooses footprint orientation + door side, all
  resolved once at gen): precompute per building a `vox` descriptor:
  `{ gx0, gz0, nx, nz, baseVy, ny, doorSide, doorRange }` where the footprint world half-extents are
  `(ex,ez)=(rot===0 ? [w/2,d/2] : [d/2,w/2])`, `gx0=floor((pos.x-ex)/V)`, etc., `baseVy=floor(baseY/V)`.
  `buildingMaterialAt(b, gx,gy,gz)` → within `[gx0,gx0+nx) × [gz0,gz0+nz) × [baseVy, baseVy+ny)`:
  `k=gy-baseVy`; `k===0`→`'earth'` (floor); `k===ny-1`→`'wood'` (roof); perimeter column
  (`gx∈{gx0,gx0+nx-1}` or `gz∈{gz0,gz0+nz-1}`) → `'wood'` (wall), minus a **door gap**
  (3 wide × ~5 tall) on the door wall; interior non-floor/roof → null (hollow).
- **Shared global helpers** (replace the per-building ones):
  `voxelMaterialAt(world,gx,gy,gz)` (building first, else terrain-earth, else null);
  `solidVoxel(world,gx,gy,gz)` (material≠null && !destroyed);
  `surfaceY(world,x,z)` (top solid voxel top at column — scan from a max gy down; cheap because
  buildings are short and terrain is analytic: start at max(surfaceVy, building roof) and walk down
  past destroyed);
  `raycastVoxel(world,ox,oy,oz,dx,dy,dz,maxDist)` → first solid global cell `{gx,gy,gz,vkey,material,
  hitX,hitY,hitZ}` (DDA or fixed `V*0.5` step march);
  `forEachVoxelInSphere(world,cx,cy,cz,r,cb)` (iterate solid cells in radius, cb(vkey,material,dist)).
- `world` passed to these is the `World` instance (needs `.buildings`, `.seed`, `.destroyed`). Provide
  a small adapter so shared code stays pure (pass `{buildings, seed, destroyed}`), or attach methods on
  World that call shared helpers with `this`.

---

## 3. Server — `server/World.js`

- **State**: `this.destroyed = new Set()` (global vkeys) + `this.voxHealth = new Map()` (vkey→hp).
  REMOVE per-building `b.destroyed`/`b.health`, `this.digs`, heightfield collision.
- `materialDurability(vkey)`: parse cell → `voxelMaterialAt` → `durabilityOf(material)`.
- `damageVoxel(gx,gy,gz, dmg)`: `max=durabilityOf(material)`; `cur=(voxHealth.get(key)??max)-dmg`;
  `≤0`→`destroyed.add(key)`, `voxHealth.delete(key)` (broken); else `voxHealth.set`. `dirty=true`.
- **Collision** (rederive on global grid; reuse existing call sites):
  `isSolid(x,z)` = any solid voxel in the body column (gy from feet..head). `solidPointAt(x,y,z)` =
  `solidVoxel(cell)`. `supportHeight(x,z,maxY)` = `surfaceY` clamped ≤ maxY (for landing/step-up).
  Player controller (`applyControlledInput`), AI grounding (`groundEntity`), projectile march
  (`_projectileImpact`/`solidPointAt`) all use these.
- **Pickaxe** (`_damageAimedBlock`): `raycastVoxel` the aim; `damageVoxel` by weapon `blockDamage`;
  emit `dig` event. (Trees: keep `_treeRayHit`/`_digTree`, nearest-of wins.) **RPG `explode`**:
  `forEachVoxelInSphere(CARVE_RADIUS)` → inner `core=CARVE_RADIUS*0.62` fully `destroyed.add` (clean
  hole), fringe `damageVoxel(BLOCK_DAMAGE*(1-d/CARVE_RADIUS))`. Drop the `digGround` crater path.
- **Net/persist**: `netWorld()` returns `{ destroyed:[...keys], voxHealth:[[key,frac]], structures,
  destroyedTrees }` (frac = hp/durability). `snapshot()`/`applySnapshot()` persist `destroyed` +
  `voxHealth`. Remove `digs`, per-building destroyed/health.
- Buildings/trees/entities still spawn on the surface: `baseY`/spawn use `surfaceY`.

---

## 4. Client — chunked voxel renderer

New `client/render/voxelworld.js`: `ChunkedVoxelWorld` (constructed with scene, seed, buildings,
`getDestroyed()`, `getHealth()` accessors).
- Chunk = 16×16 columns (8 m). Maintain a Map `chunkKey -> {mesh, crackMesh}`.
- Each frame `update(playerPos)`: ensure chunks within render radius (~6 chunks/48 m) are built;
  dispose chunks beyond; budget ~2 (re)builds per frame.
- `buildChunk(cx,cz)`: for columns in the chunk, over `gy ∈ [minSurfaceVy-MARGIN, maxBuildTopVy]`
  (MARGIN≈6, cap dig depth to MARGIN), emit **exposed faces** of solid voxels (neighbor not solid),
  atlas-UV by material+variant (reuse `client/render/textures.js getAtlas()`); separate crack-overlay
  geometry for cells in `voxHealth` (crack tile by `crackStage(frac)`, slight inflate + polygonOffset).
- On WORLD update: diff `destroyed`/`voxHealth`, map changed keys → chunk coords, mark those dirty.
- Wire in `WorldView` (`client/render/world.js`): replace per-building `buildVoxelMesh`/crack/`_remesh`
  with the chunk manager; KEEP container meshes, placed structures, safety markers, trees, pickStructure.
- REMOVE `buildTerrain`/`rebuildTerrain` heightfield from `scene.js`; remove `client/craters.js`;
  `entities.js` `groundY` uses shared `surfaceY` (with destroyed) instead of terrainHeight+craters.
- Entities/camera Y already come from server `y`; keep.

---

## 5. Reliable tool-belt drag-drop — `client/ui/inventory.js`, `client/main.js`, `client/ui/styles.css`

Replace native HTML5 DnD with **custom pointer-drag**:
- Tag draggable cells/quickbar slots with `data-drop-zone` (`global`|`belt`) + `data-drop-index`, and
  store the source descriptor `{zone, index|id, qty}`.
- Constructor adds document `mousemove`/`mouseup` once. `mousedown` on a filled slot (button 0):
  `pending={source,x0,y0,started:false}`, `preventDefault`. `mousemove`: once moved >5 px, `started`,
  create a fixed `pointer-events:none` ghost chip following the cursor. `mouseup`: remove ghost; if
  not started → click (belt slot → `net.equip`+`setEquipped`); else `el=document.elementFromPoint`,
  walk up: `[data-drop-zone]` → `net.beltMove(source,{zone,index},source.qty)`; `#game` canvas →
  `net.dropItem(source)`; else no-op.
- Stop churn: `setEquipped` re-renders only on change; skip `renderQuickbar`/`renderGlobal` while a drag
  is active. Remove the native `canvas` dragover/drop handlers in `main.js`. Reuses server
  `handleBeltMove`/`handleDropItem` (no server change). Add `.drag-ghost` CSS.

---

## 6. Build order (one round, deploy once)
1. `shared/voxel.js` global rewrite + `shared/worldgen.js` building→global-cell descriptor +
   `shared/terrain.js` (drop digs). Unit tests for determinism, `buildingMaterialAt` wall/floor/roof/door.
2. `server/World.js`: global `destroyed`/`voxHealth`, collision, dig/explode, netWorld/snapshot. Tests.
3. `client/render/voxelworld.js` chunk renderer + streaming; rewire `world.js`; remove heightfield/craters.
4. Drag-drop pointer rewrite.
5. Verify (unit + puppeteer headless), then deploy with world reset.

## 7. Verification
- `npm test` + new: voxel/terrain determinism; `buildingMaterialAt` (wood walls/roof, earth floor,
  door gap open); `damageVoxel` breaks at 0, wood needs more hits than earth; `surfaceY`/`solidPointAt`
  reflect dug holes; pickaxe destroys the AIMED cell (no opposite-side); netWorld/snapshot round-trip.
- Puppeteer headless (expose `window.__dbg` temporarily): chunks mesh around player; a dug/blasted
  voxel updates the SAME world cell visually; stats overlay FPS reasonable; drag a belt item to an
  inventory cell 10/10 and onto the world.
- Manual on live after redeploy: blocky voxel ground, dig cube holes; pickaxe a wall cracks→breaks on
  the correct side; RPG punches a hole; jump/walk on blocky terrain; tool-belt drag every time; reset
  world; `healthz=200`. Resolve any related bug reports with `reports.mjs solve <id>`.

## 8. Risks / notes
- Largest change in the project. Chunk-streaming performance is the main risk — tune chunk size /
  render radius vs the on-screen stats overlay; cap dig depth to the mesh MARGIN.
- Removes smooth slopes + crater/dig system (user's explicit choice for blocky ground).
- The opposite-side destruction bug is fixed implicitly (no per-building rotated frames). If you ship
  ONLY a hotfix instead of the rewrite, the minimal fix is client `mesh.rotation.y = -b.rot`.
- Keep `shared/blocks.js`, `client/render/textures.js` (atlas), trees, accounts, logging, bug reports,
  cache headers — all unchanged.

## 9. Also pending (not blocking)
- Open bug report `ckrtj` ("drag-drop only works before clicking into game") is the pointer-lock +
  re-render issue; resolved by §5. Mark solved after deploy.
