# Meshy assets + container search: implementation plan

**Goal:** Ship the 24 Meshy models as the game's default look, animated, with
timed container searching (loot window or quick search).

**Architecture:** A build-time import script turns raw Meshy GLBs into small game
GLBs; containers get named moving nodes the client rotates or slides. The server
owns search timing and contents; the client shows a hold ring and a loot window.

**Tech stack:** node, ws, three.js, vite, gltf-transform, meshoptimizer, sharp.

**Spec:** `docs/superpowers/specs/2026-12-19-meshy-assets-and-container-search-design.md`

**Execution:** native, in one session, approved by the owner on 2026-12-19.
No commits: the tree holds unrelated uncommitted work.

## Global constraints

- Props and weapons at most 512 KB, 2,000-5,000 triangles. Characters about
  10,000 triangles.
- Files are `<key>_<name>.glb`, each with a `credits.json` entry.
- At most 219 further Meshy credits.
- Knife: damage 20, cooldown 0.4, range 1.5, blockDamage 4; 3 metal + 1 cloth.
- Search takes 1.5 s. Containers never fade.

## Review focus

1. Two players take the same item: exactly one gets it.
2. A save with `looted: true` loads as searched and empty.
3. E released, walked away or died mid-search: container stays unsearched.
4. A player disconnects with a container open: no crash, no stale viewer.
5. A search finishes before the GLB loads: the container still shows open.

## Tasks

### 1. Props and weapons import
- Create `scripts/import-meshy.mjs`, `scripts/meshy.manifest.mjs`; raw files in
  `source/meshy/<file>.glb`.
- Moving parts are nodes named `open_<n>` whose glTF `extras.open` is
  `{ axis: 'x'|'y'|'z', kind: 'rotate'|'slide', amount: number }`, origin on the hinge.
- Test (`test/models.test.js`): each container GLB has at least one `open_` node
  with a valid `extras.open`; size and credit checks cover the new files.

### 2. Default looks
- Create `shared/looks.js`: `DEFAULT_MODELS` (element to file name),
  `LOOKS` (`zombie`: 8, `player`/`survivor`: 2) and
  `lookFor(element, key): string`, a stable string hash.
- `modelOverride(el)` still wins; `assetConfig.js` gains `modelFor(el, key)`.
- `preload.js` loads only files in use.
- Tests: same key gives the same look; 200 ids use all 8; every file exists.

### 3. Characters
- Extend the import to take rigged GLBs and the clips from
  `source/characters/_animations_zombie/`. Test one zombie first.
- Test: zombies have Idle, Walk, Run, Crawl, Punch, Death; survivors all but Crawl.

### 4. Knife, garden, weapon poses
- `WEAPONS.knife`, `ITEMS.knife`, `CRAFT_RECIPES.knife`, loot entries,
  `PLACEMENTS.knife`, `/debug` entry; garden planter without vegetables.

### 5. Server searching
- `C2S.SEARCH { buildingId, containerId, quick }`, `SEARCH_STOP`,
  `TAKE { containerId, itemId | all }`, `CLOSE_CONTAINER`;
  `S2C.CONTAINER { containerId, items | null }`.
- Container state `{ searched, items: [[id, qty]] }`; world snapshot sends
  `searched` and `empty` only.
- `World.handleSearch/handleSearchStop/handleTake/handleCloseContainer`,
  `tickSearches(dt)`.
- Tests: every line of Review focus 1-4, plus range, leftovers, quick search.

### 6. Client searching
- `client/ui/loot.js` (window), hold ring in the HUD, Settings switch,
  opening animation in `world.js`, containers turned towards the room centre.

### 7. Verify and ship
- Browser checks of `/debug`, each container, both modes, late join, full-horde
  frame rate against before. Update CLAUDE.md. Back up and edit the live asset
  config, deploy, check the live site.
