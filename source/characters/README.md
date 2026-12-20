# Character models — how to add one

Drop FBX (or glTF/GLB) character exports in this directory, then run:

```bash
node scripts/import-characters.mjs          # add new ones
node scripts/import-characters.mjs --force  # rebuild everything
node scripts/credits.mjs                    # refresh CREDITS.md
```

Everything here except this file is gitignored — the raw exports stay out of the
repo; only the converted `.glb` in `client/public/models/` is committed.

## Why this exists instead of a search API

`scripts/fetch-models.mjs` pulls props, weapons and containers from Poly Pizza,
but it is deliberately **not** used for characters. Free low-poly marketplace
characters read as fantasy — knights, mages, skeletons — which is wrong for a
post-apocalyptic game, and a character also has to carry the idle/walk/run/attack
clips the animation state machine needs. Sketchfab was checked and rejected: most
CC-BY animated rigs there ship a *single* clip, and the pool is full of fan
uploads of other people's IP that the uploader cannot license.

## Layout

Shared animation set (what you normally want — 5 animation downloads total,
then one file per character):

```
source/characters/
  _animations/
    idle.fbx  walk.fbx  run.fbx  attack.fbx  crawl.fbx
  zombie_hazmat.fbx
  player_soldier.fbx
  survivor_medic.fbx
```

Animation sets cascade, narrowest wins:

```
source/characters/
  _animations/            # fallback for everything
  _animations_zombie/     # every zombie — a shamble walk, a lunge attack
  zombie_crawler/         # this one character only
    character.fbx  idle.fbx  walk.fbx  run.fbx  attack.fbx  crawl.fbx
```

So a zombie-specific walk goes in `_animations_zombie/` once rather than being
copied into each zombie, and a single awkward rig can still override just the
clip that looks wrong.

**You do not need to download animations per character.** Verified: two
different Mixamo characters share 65 of 67 bones (only the eye bones differ), and
an animation exported against one character drives another correctly — the
imported rig animated at 4.1% pixel change per frame against 5.6% for a
known-good rig. Download the animation set once.

**The filename prefix decides which element the model appears on** and must be
`zombie`, `player` or `survivor` — `player_soldier.fbx` becomes
`client/public/models/player_soldier.glb` and shows up only under Player in the
/debug Model panel (`modelsFor()` in `client/debug/catalog.js`).

The clip file name is what the importer renames the animation to; Mixamo names
every clip `mixamo.com`, so without that rename nothing would resolve through
`CLIP_CANDIDATES` in `client/render/character.js` and the character would stand
in a T-pose.

**Every animation file in the directory is imported**, not only the five the
game resolves by itself:

- `idle` `walk` `run` `attack` `crawl` are the names the game looks for on its
  own, and become the clips `Idle`, `Walk`, `Run`, `Punch`, `Crawl`. `crawl` is
  optional — the game falls back to walking.
- **Anything else** lands as a clip named after its file — `neck-bite.fbx` →
  `NeckBite`, `idle-2.fbx` → `Idle2` — and is assigned to a state from the
  /debug Animation panel, whose dropdowns list every clip in the model. That is
  how you compare three shamble idles, or try a walk that isn't obviously right,
  without another import round.

Extras are not free: each clip costs roughly 60KB, and the /debug list gets
longer to scan. Don't import an animation you have no intention of trying.

## Mixamo (mixamo.com — free Adobe account, royalty-free)

**The character**, once per character:

1. *Characters* tab → pick a realistic one (survivors, soldiers, police, workers;
   zombies for the zombie element).
2. **Download** → Format **FBX Binary (.fbx)**, Pose **T-pose**.
3. Save as `source/characters/<element>_<name>.fbx`.

**The animations**, once in total — they are shared across every character,
because all Mixamo rigs use the same `mixamorig:*` bone names and the importer
rebinds each channel by name:

1. *Animations* tab → search **Idle**, **Walking**, **Running**, **Zombie
   Attack** (or Punching), **Crawling**.
2. For each, **Download** → FBX Binary, Skin **Without Skin**, **30** fps,
   Keyframe Reduction **none**.
3. Save into `_animations/` as `idle.fbx`, `walk.fbx`, `run.fbx`, `attack.fbx`,
   `crawl.fbx` — plus any extras you want to audition, under their own names.

Mixamo also sells packs (the zombie set is one FBX per animation beside the
character). Those are already in the shape this directory wants: unzip the
animations into `_animations_<element>/` and rename the five canonical ones.
Prefer a pack file over the same animation downloaded on its own — a loose
download is exported **with** skin, so it carries a redundant copy of the mesh
and its textures (110MB versus 500KB) for identical animation data.

If a shared animation looks wrong on one character (Mixamo retargets per
character, and proportions differ), give that character its own folder with its
own animation files — those win over the shared set.

## Fab / Epic

The **Fab Standard License is engine-agnostic** — explicitly usable in any engine
or tool, so this web game is fine. Two things are *not*:

- **Paragon and MetaHuman** content, which stays Unreal-only;
- listings sold under a **Personal** rather than Standard licence.

Export what you own to this directory using the same naming. FBX and glTF both
work; glTF skips the conversion step. Note the pack name so it can be credited —
the importer defaults the credit to Mixamo, so edit that entry in
`client/public/models/credits.json` (or tell Claude the pack) for Fab imports.

## Mixamo animation packs

If you download an **animation pack** from Mixamo you get exactly the layout this
script wants already: one big skinned character (`Ch10_nonPBR.fbx` or similar)
plus a small skinless FBX per animation. Unzip it, rename the character to
`<element>_<name>.fbx` and drop the clip files into `_animations_<element>/`.

Don't bother downloading the same animations individually **with** skin — those
are ~110 MB each because every one carries a full copy of the mesh and its 4K
textures, and the importer only needs the mesh once.

## What the importer does

- FBX → glTF via `fbx2gltf` (BSD-3, prebuilt binary, dev dependency).
- Drops whatever animation rode along with the T-pose export, then transplants
  one clip per animation file, renamed after the file, rebinding channels onto
  the target rig by node name. Channels for bones a rig doesn't have are dropped.
- Consolidates buffers (a GLB may only have one) and prunes/dedups.
- **Forces matte materials**: drops the metallic-roughness and AO maps and sets
  `metalness = 0`. FBX exporters routinely feed a *glossiness* map into the
  metallic slot, and a metallic surface with no environment map in the scene
  renders near-black — this is why an imported character can arrive looking like
  a silhouette. `toLit()` in `client/render/models.js` does the same thing for
  unlit source materials.
- **Simplifies geometry above 12k triangles.** The world holds ~90 zombies and
  each is its own skinned draw, so a 50k-triangle scanned character costs 4.5M
  triangles a frame. This is build-time decimation, so plain glTF comes out and
  no runtime decoder is needed.
- Shrinks textures to ≤512², then escalates (JPEG → drop optional maps → 256²)
  only as far as the size budget actually requires.
- **No scaling** — `Character._init()` normalises every rig to 1.8 m at runtime.
- Rejects a character that ends up without an Idle and a Walk clip rather than
  shipping a T-posing statue, and rejects anything over 2.5 MB.
- Appends a `credits.json` entry.

Size note: alternatives are not preloaded (`client/render/preload.js` skips
anything listed in `credits.json` unless the asset config selects it), so they
may be up to 2.5 MB. The **stock** `player.glb` / `survivor.glb` / `zombie.glb`
*are* preloaded by every player — keep those under ~1.5 MB.
