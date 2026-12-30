# ZombieSim

Multiplayer three.js zombie scavenging game. Authoritative node server (`server/index.js`,
plain `http` + `ws`, no framework) + vite client (`client/`, multi-page: main menu `index.html`, Survival `survival.html`,
asset viewer `debug.html`, bug tracker `bugs.html`, horde arena `llmzombie.html`, story mode `story.html`,
pathfinding debug level `pathdebug.html`, survivor test tab `survivors.html`, leader test `battle.html`, long time simulation `longsim.html`, LLM settings `llm.html`,
game settings `settings.html`, password `login.html` — every page must be
listed in `vite.config.js` `rollupOptions.input`).

- **Main menu** (`/`, #56) — `client/index.html` with `client/menu/`: Survival, Waves (`/llmzombie`) and Story, those that are switched on, or the
  name prompt first (`enter.js` decides). It is there at once because it imports no three.js, no `client/main.js` and no
  `ui/devbar.js`; keep it that way. The profile is made by `POST /profile` (token in the body), the same `claim` as the
  connection of a game, and the server's name counts. The three modes share only name and account: belt, inventory and
  hunger are Survival's. A new page needs its name in `server/pages.js` besides `vite.config.js`; an unknown address
  leads to the menu. The backgrounds are `client/public/menu/*.webp`, taken from the game.

- **Game settings and the password** (#84) — `/settings` (`client/settings/`) has everything that decides what visitors get: the modes the main
  menu shows (`server/gameSettings.js`, `data/gameSettings.json`) and its music. A new setting of that kind goes there, as a `Setting` in `main.js`.
  - *Hidden is not closed*: a mode that is switched off is gone from the menu, its address and connection work as before. The file keeps
    what is hidden, so a new mode is shown; it needs its line in `MENU_MODES` (`shared/menuModes.js`) and in `LOOKS` of `client/menu/main.js`.
    The menu gets `modes` with the answer to `POST /profile`.
  - *The debug pages ask for a password* (`server/debugLock.js`, cookie `zs_debug`): the server sends `login.html` at the locked address. A new debug
    page goes into `LOCKED_PAGES` (`server/pages.js`), a request that changes something for everybody into `lockedRequest`, a new debug mode
    into `MODES` there. A script or test that connects to such a mode or asks such a request sends the cookie (`loginCookie`).
  - It is no real protection, the password is in the public repo. In dev vite serves the pages, so only requests and connections are locked there.
  - `/bugs` and `/credits` are open to everybody; what leads from there into debug asks `client/ui/loggedIn.js` first.

- **Loading screen** (#79) — Survival, Waves and Story, from the first download to a click. `client/ui/arrival.js` knows how far it is
  (download, connect, build, ready, in) and touches no page, `client/ui/loading.js` shows it, `arrivalFrame` in `main.js` is the frame meanwhile:
  the world is built in slices of 40 ms, then drawn once all round behind the picture. 60 s without progress and it goes on without the rest.
  - *The body is there and marked* (`server/arriving.js`): `c.arriving` on the connection, `h.arriving` on the body, `arriving=1` in the address until
    the message `enter`. Whoever adds something that finds, hurts or counts players asks it, beside `h.spectator` and `h.fly`.
  - *A room of Waves or Story stands still while everybody in it is arriving* (`waits`): no tick at all, so whatever a new body needs from
    the first tick has to be there before (`arrive`). Survival never stands still.
  - *Nothing is heard or shown before the click*: `handleEvents` returns early, toasts and the story's view wait in `held`. A new message
    handler with a sound or a panel asks `arrival.up`.
  - *The connection may drop at any moment*: `net.arriving` goes into every new address, and a click while one is being opened is told once it is open.
  - *A headless test has to click `#loading`* once `__dbg.arrival.phase` is `ready`, before it can do anything.
  - Hints are `client/ui/hints.js`, agreed word by word with Alex. Pictures: `client/public/loading/<mode>-<1..4>.webp`, 1920x1080, 200 KB at most,
    from the running game without HUD, health bars and house markers; none of the story gives away an ending.

- **Music of the menu** (chosen on `/settings`, #62) — the only music in the game: 2 tracks. `client/public/music/credits.json` is the list of them for
  the menu, `/settings`, `/credits` and `CREDITS.md` (`node scripts/credits.mjs`). A new track is an mp3 plus an entry there: a licence that
  allows passing it on, -21.4 LUFS by one fixed gain, never `loudnorm` (it flattens the build-up).
  - The choice counts for everybody: `server/music.js`, `data/musicConfig.json`; `/music-config` also picks the track to play.
  - *The menu asks for it last of all* and never waits for it. `client/menu/music.js` tries at once, then with every press until the
    browser lets it; switched off (`zs_menu_music`, per browser) no track is loaded.
  - *The switch says what one hears*: on, off, or "Click for music" while the browser refuses. A click starts it then and never
    switches it off. In a test in Chrome puppeteer's own `evaluate` and `waitForSelector` count as a press; ask through
    CDP with `userGesture: false`.
  - Seeking needs ranges: `server/range.js`, for every `.mp3`. Vite has its own, so test that on the built server.

- `/debug` — asset/animation viewer. Characters map locomotion states to GLB clips;
  weapons map first-person actions (idle/shoot/reload/melee/equip, derived per weapon —
  a bat has no reload) and, when the GLB ships no clips, preview the game's own
  procedural recoil/swing from `client/render/viewmodel.js`. "First-person pose" holds
  the weapon exactly where the player sees it. Saves to `data/assetConfig.json`, which
  the game reads on load.

  **Model naming — how to add a new model for an element.** The Model panel offers each
  element only its own GLBs, matched by filename: `<key>.glb` plus any variants
  `<key>_*.glb` / `<key>-*.glb`, where `<key>` is the element's stock model name
  (`modelKey()` in `client/debug/catalog.js`). So dropping `survivor_medic.glb` into
  `client/public/models/` offers it on Survivor and nowhere else — no code change. Name a
  new model accordingly or it will only appear under "Show all models".

- **Character models** — `scripts/import-characters.mjs` converts Mixamo/Fab FBX exports
  dropped in `source/characters/` into `client/public/models/<element>_<name>.glb`,
  transplanting one clip per animation file and renaming it after the file (Mixamo names
  every clip `mixamo.com`, so without the rename nothing resolves through
  `CLIP_CANDIDATES`). Characters are **not** sourced from the Poly Pizza search — free
  low-poly marketplace characters read as fantasy, which is wrong for this game. Full
  recipe and export settings: `source/characters/README.md` (tracked; the rest of
  `source/` is ignored).

  **Dying** is the one state that is not driven by movement: the death event carries the
  entity's `id`, so `EntityView` keeps the dead body's OWN rig in the scene and hands it to
  `client/render/ragdoll.js`: 18 joints, Verlet, joint limits, collision with the voxels
  and placed structures, asleep once still (it wakes when the ground goes or a blast hits).
  It is purely visual and per client, so bodies lie differently for everyone; don't hang
  gameplay on where one ends up. The server only says how the body was hit: every
  `applyDamage` takes a `push` (`pushFrom` in `server/combat.js`), which rides in the death
  event. New damage sources should pass one, or the body just slumps. Only Mixamo-named
  rigs ragdoll; others play their `death` clip once, clamped, and a rig without one falls
  back to the procedural toppling corpse. After `CORPSE_LIFE` the body fades (cloning the
  materials first — `SkeletonUtils.clone` shares them with every other copy of that model,
  so fading in place would fade the whole horde). `test/ragdoll.test.js` drops the real
  skeletons headless; change limits there first.

  **The fallen get up** 20-40 s later (`RISE`, `World._willRise`) as ordinary zombies that
  keep their look: `z.from` is `[element, look key, dead body's id]`. `EntityView._rise`
  hands the very corpse on screen over to the new zombie and `Character.rise` blends from
  the ragdoll's pose into the death clip played backwards. Not in the scene test rooms.

- **Meshy models** — the default look of every character, weapon, container, the bench
  and the garden. `scripts/import-meshy.mjs` builds them from raw Meshy downloads in
  `source/meshy/` (gitignored; 30-90 MB each) as `scripts/meshy.manifest.mjs` describes.
  Three things in there are the way they are for a reason:
  - *Never simplify a raw Meshy mesh with its UVs.* Its atlas is thousands of tiny
    islands; collapsing across them smears the texture into stripes. `lib/bake.mjs`
    reduces positions only, unwraps afresh and bakes the original colours back on (and
    lifts mid-tones, because this game's ambient light turns Meshy's albedo into
    silhouettes).
  - *Meshy's "mixamo" skeleton only shares Mixamo's bone NAMES.* Its joints are rolled
    differently and bound in an A-pose, so copying rotation channels twists the limbs.
    `lib/retarget.mjs` carries the motion over in world space; that is how the Meshy
    zombies use the clips stored in `zombie_romero.glb` (don't delete that file).
  - *Containers open because they are cut apart on import.* Doors, lids and drawers are
    nodes with `extras.open = { kind, axis, amount }`, origin on the hinge;
    `client/render/container.js` moves them. `inside*` nodes are hidden while shut.

  Which model an element uses by default lives in `shared/looks.js`; a `/debug` override
  still wins for the whole element. Elements with several LOOKS (zombie, survivor,
  player) pick one per individual from a hash of the entity id (players: their name), so
  clients agree without it being networked.

  The world props (torch, sentry tower, door, gate, generator, lamp, floodlight, pine,
  strawberry plant) and most dropped items are a second batch made with Meshy's smart
  topology (`lowpoly: true` in the manifest): those arrive at their final triangle count
  and only get their texture resized. `foliage: true` repaints the studio background that
  bleeds into thin leaves (it looked like snow on the pine). The sentry's gun is its own
  `turret` node, turned by `WorldView.aimTower` from the `towerFire` event. Torch flames
  (`client/render/flame.js`) share one shader material; never clone it, or the copy
  stops burning. `concepts/_style_chest.png` in `source/meshy/` is the style reference
  every new concept image was made from; use it again for new assets.

- **Survivors** — every human without a player is driven by `server/survivorAI.js`: a
  priority list per tick (flee, fight, help, talk, post/order, bench, bed, idle), with the winner in
  `h.mind`. `E` on one you look at opens the order wheel (`client/ui/wheel.js`); orders
  live in `h.order` and survive saves. `server/crew.js` handles the conversation and the
  shared bag (`survivorGear.js`), `humanNav.js` walks them along the zombies' A* priced
  for people (`findHumanPath`: nothing is chewed, closed doors get opened and shut again).
  Things that are deliberate:
  - *They only look around 4 times a second* (`look`), staggered: sight lines are what
    costs. Everything else acts on what was last seen.
  - *A call for help needs a line of sight both ways.* Tower crew never leave their post.
  - *They never use explosives* and never shoot with a friend in the line of fire.
  - *When a player dies they take over a crew member*: `inheritGear` adds that person's
    things to the player's. When a player leaves, `strip` gives the abandoned body a belt
    of its own; sharing the account's object would let crew spend the owner's ammo.
  - *Hurt by a player, they fight back* (`provoke`, `h.angry`) until left alone for a few
    seconds, at a slower pace than against zombies (`TEMPER`): a stray shot into your own
    crew must not be a death sentence. Their bullets only hit the player they are angry at
    (`p.foe`). Every new way a player can hurt them has to call `provoke`.
  - *Blasts throw them over* (`knockDown`, `down` in the state): the client plays the death
    clip fast, then backwards. Flinching needs no message, `EntityView` sees the health drop.
  - *Stepping back is not running away.* In a fight they back off facing the zombie (`backOff`
    with a `main`) and the client runs the legs in reverse (`entry.back` in `entities.js`, players
    walking back with `S` too, zombies never); fleeing they look where they run, and in
    /longsim over their shoulder (`tooDark`), or they forget what is after them at `HEAR` metres.
  - A leader is remembered by account name, not entity id, so following survives the
    leader's death and a server restart.

  `/survivors?scene=approach|alone|help|horde|follow|loot|craft` is the test tab: looping scenes
  with a pass/fail verdict, each survivor's thoughts and slow motion. The scenes live in
  `server/survivorScenes.js` and `test/survivor.test.js` runs the very same ones headless,
  so change behaviour there first. Adding a scene needs an entry there plus a label in
  `client/survivors/main.js`.

- **Player chat (`Enter`)** — `server/chat.js` + `client/ui/chat.js`, right side, blue, one
  per room, the last lines kept in memory for whoever joins. Not the zombies' lobby chat of
  the horde arena (`#zchat`, left, `S2C.HORDE`). Names and text are untrusted: the client
  only ever adds them as text nodes. While typing, the input stops key events, so no game
  binding may listen in the capture phase. Writing just `romero` is not sent to anyone; it
  unlocks `server/cheats.js` for that connection (`c.cheats`, checked on every use) and
  with it the button above Settings. `h.god` sits on the body and is cleared when the player
  leaves it.

- **Flying** (#65) — a switch of the Romero menu, `server/fly.js`. `h.fly` holds the bounds one stays within, sits on the body like
  `h.god` and is gone with it. `tickFly` moves the body in place of everything else, through walls and ground, along `yaw` and `pitch`.
  - *The dead do not know of whoever flies*: `World.prey` leaves them out. What looks at `world.humans` by itself to find a victim
    has to ask `h.fly` (`touch` in `tools.js`, `moveSleepers`).
  - *Every end goes through `stopFlying`*: it puts the body on the nearest free floor if it is inside something, else it falls, and
    `h.dropped` has the landing look once more (a tree or a placed wall carries nobody).
  - A new body has no switches on, so `sendWelcome` tells the menu again.

- **Free building and a survivor at the press of a button** (#88) — in the Romero menu of Survival and Waves, not in the story (no key `free` in
  `cheatState` there, which hides both buttons).
  - *Free building is `c.freeBuild` on the connection*, like the whole map: it survives a death and ends with a reload. `buildsFree` (`chat.js`) goes
    into `handlePlace` as `free`, and never into `canAffordCombined`: bench and campfire ask that too. Whatever new is built takes the parameter along.
  - *Nothing built gives anything back.* Whatever is to return material for a built thing has to think of those that cost nothing.
  - `server/spawnCrew.js` makes the survivor: crew at once, following, on free floor on the player's side of walls and windows (two lines of
    sight, the lower one because an empty window lets the upper one through).

- **Start the map over** (#67) — in the Romero menu of Survival, `server/startOver.js`: the same map as new, or another seed.
  - *`survivalRoom.world` is replaced*: never keep Survival's world in a variable of `index.js` past the boot.
  - *`world.born` tells two worlds of the same seed apart* (saved, in the layout; missing = never started over). The page loads again
    when it differs, and the explored map goes by it. Whatever a browser keeps per seed has to ask it too.
  - *Whatever can fail comes before the exchange*: the layout is drawn in a worker (`layoutWorker.js`, 1 to 2 s no room has to wait for),
    the old world saved and put aside in one turn (`exchangeSnapshot`). After that nothing may wait until everybody has a body.
  - Belt, inventory and hunger come along, with the rounds in the guns (`unloadAll`); what lies on a bench, in chests, in spilled piles or still waits (`globalInventory`) does not.
  - `test/startOver.server.test.js` starts the real server: `WORLD_FILE`, `PLAYERS_FILE`, `LOG_DIR`, `STORY_DIR` and `LONGSIM_DIR` keep it off `data/`.

- **Map (`M`)** — `client/ui/map.js` draws a muddy sheet of paper, grey except within
  `SIGHT` of the 8 m cells the player walked through (`client/ui/explored.js`). Client
  only: the layout is known to every client anyway, and the visited cells live in
  localStorage per player name, mode and world seed, like the login token. It leaves the
  pointer lock and the movement keys alone (walk while reading; the first click puts it
  away), so anything that opens a panel must call `map.close()`. North is -z.
  "Whole map" in the Romero menu (#72) is `c.wholeMap` on the connection, not on the body, and never touches the visited cells.

- **Survival's map** — the main mode (`/survival`) is called Survival: `layout.mode`, room id and the bug reports say
  `survival` (`modeOf` in `server/modes.js` still takes `main` from old pages). `generateWorld` in
  `shared/survival.js`: a hamlet and a village on one side of a ridge, a town on the other, a road through the
  one gap, a track over the top, three houses far out. Four files, each drawn again until no rule is broken:
  `survivalLand.js` (ridge, hills, lakes, roads, woods; `landProblems`), `survivalPlaces.js` (streets and lots),
  `survival.js` (buildings from `townBuildings.js`, lamps, cars, trees; `survivalProblems`), and `lanes.js`,
  shared with `/longsim`, whose villages hang on the order in which it asks `rng`.
  - *The ground is described, not only noise*: `layout.terrain.land`, worked out once on a 2 m grid (`landHeight` in
    `terrain.js`). Server and browser must agree to the voxel: only `+ - * /` and `Math.sqrt` in there. Who
    calls `terrainHeight` has to pass the terrain. Level places are multiples of 0.5 plus 0.25.
  - *`MAP_VERSION`*: raise it when a seed no longer gives the same world. A save with another number is renamed to
    `world.<date>.json` and a new world begins (`server/reset.js`); when that fails, or the save cannot be read,
    the server does not start. Players keep what they carry. The old world is `test/oldTown.js`, a plain world for tests.
  - *Lakes are voxel water* (`shared/lakes.js` fills them, in the browser as well), only what changed is saved
    and sent. The village pond lies in a basin of its own (`terrain.basins`, made from `layout.waters` by
    `basinsOf`), cut one voxel deep at the shore so that a body steps out again, filled to 12 cm below the
    grass and at rest from the start. A new pond needs level ground; make its basin last, everything else asks
    for the ground without it.
    - *Survival's pond is 3 m deep* (#73): a basin with a `bank` has a shelf of one row at the shore, a slope and a flat bed, without
      it is a bowl. That of `/longsim` stays shallow, settlers do not swim.
    - A change to the beds alone moves nothing else: `MAP_VERSION` stays, but `BASINS` in `World.js` goes up, or the new water
      stands like a wall beside a hole somebody had dug in an old save.
    - *Survival's lakes are 5 m deep* (#85): a slope from the shore and a flat bed, `LAKE` in `terrain.js`. They are no basins, but a change
      there raises `BASINS` too and not `MAP_VERSION`. Whoever floats over more than 3.6 m of water is out of reach of the dead, on purpose.
  - *The dead sleep* while nobody is within 40 m, follow no further than `LEASH`, then walk home (`World.sleepers`,
    `moveHouse` in `Zombie.js`), but not after an alarm ("Shots alarm the dead"). `World.town` (a layout with `lanes`) switches on the path rules for trees, lamp
    posts and cars. In rooms a cell no body fits squarely into costs `TIGHT` more: before, 73 of 120 hung in
    the doorways between two rooms. `/longsim` does without.
  - Lamps, benches and furniture are structures with `town: true` (`server/furnish.js`); a WORLD update leaves out
    those nothing has happened to and names the fallen in `gone`.
  - Look at it: `test/survival.test.js` walks to everything in twelve seeds. Tick times: the baseline file beside the plan.

- **Water slows, players swim** (#36) — `server/swim.js`, numbers in `WATER`, asked of the water around the body (`waterTop` in
  `shared/lakes.js`, the browser too), never of `layout.waters`. `wade` sits in `moveToward`: whoever moves a body by another way calls it.
  - *Only players swim*: too deep to stand they float, eyes 10 cm over the surface; `C` down and `Space` up are held there (`h.down`, `h.up`).
    `h.swim` goes out in the state, and the eyes follow the server's `crouch` then, not the key. The dead walk along the bottom.
  - *Earth stops nobody on land* (`columnBlocked`), but it does stop who is in water to the hips (`bankStops`), or they swim into the bank.
  - *Out over a rim* is a leap as high as it takes (`bankAhead`, up to `BANK` over the water), marked `h.leapt` and `h.outOfWater`. A
    change of the jump (#47) has to leave it alone: from the float it is 1.6 m up to the surface. `test/swim.test.js` digs the pits.
  - *Air runs out* (#61): `server/breath.js`, numbers in `BREATH`, players only, in every mode, never saved. It is asked at the eyes,
    so a new way to get under water needs nothing more. `h.air` (seconds, undefined = full) is not `h.breath`, the sprint of the
    hungry, and goes out as `lungs`, because `air` in the state means jumping. Bar in `hud.js`, dark edges, heartbeat, choking and
    gasp in `client/ui/breath.js`, all worked out from `lungs`; another body calls `freshAir`, or it would gasp.

- **Ripples** (#86) — `client/render/water.js`, one material for all water, only light: the sheet stays flat, no server code knows of them.
  Two sizes cross each other and gusts wander over them, laid on by the place in the world. A chunk's water has no texture coordinates:
  `uv.x` is how lively it is there (`livelyIn`: lakes 1, ponds and flooded pits 0), so every quad goes through `pushQuad`.
  Real swell would have to move the corners, and those of neighbouring cells and the shore have to agree.

- **Glass** (#33) — `shared/glass.js` (rules, both sides), `server/glass.js` (breaking, placing), `client/render/glass.js`.
  Panes are a layer of their own on the voxel grid: a slot is a cell with an axis and a state (intact, broken = an empty
  frame, cleared). Those of the houses follow from the building (`b.glass`, set by `townBuilding` and on the home of
  /longsim, not on the fortress); about one window in four is broken from the start, by a hash of seed and place. `vctx.glass.slots`
  only holds what differs, and that is saved and sent (`glass` beside `voxDestroyed`).
  - *Everything is written through `setSlot`* (or `loadGlass`): it keeps the set of columns that makes "no glass here" cheap.
  - *Sight and aim do not know glass, hands and bodies do.* `losBlocked`, `raycastVoxel`, `solidPointAt` and `shotBlocked` stay
    without; whoever adds a blow asks `smash`, a new kind of shot calls `shotThrough`, a new hole in a wall `settle` or `cutOut`.
  - *Players are stopped by the pane, everybody else by its cell* (#60): `paneStops`, a plane in the middle of the cell. The middle of the
    body stays `PANE_GAP` (0.18 m) off it, any nearer and the near plane of the camera cuts into it; the ledge is only 0.25 m deep.
  - *A cell with glass is never priced as shut* (`cellEval`): one blow, and only where no wall is left to chew. Whether a body fits
    is asked as if there were no glass, so a glazed house is entered like one without (`test/glass.path.test.js`).
  - A save without `glass`: in Survival windows with a piece of wall missing are empty (`clearRuins`), a run of /longsim
    stays without for good (`Sim.glazed`).
  - Panes sit in the middle of their cells and frames go where no pane of the same line is beside them. `BUILD_RECIPES.glass`
    has no structure behind it (`placeGlass`) and no `about`: `test/yard.test.js` counts those.

- **Block looks** (#34) — only in the browser. The pictures are layers of one array texture (`client/render/tiles.js`, 2 m wide each,
  drawn in code or a photo) and are chosen by the place in the world (`blockMaterial.js`), so a surface runs on from block to block.
  A new material needs a layer there and a drawing that tiles (draw through `wrap`). The crack stages of damage are all that is left of the atlas.
  - *Borders on the ground follow the true lines*: `shared/covers.js` works out per cell what lies on it and how deep its corners are
    inside. Its strokes are those of `paintLanes` and `paintCells`: change one and the other has to follow, and `slabs.js` too (`test/covers.test.js` compares them).
  - *The bed of ponds and lakes* (#73) is a cover without a block, `mud`, laid under roads and paint (`bedOf`, `withBed`), also in holes
    dug there. Not `earth`: its photo is mossy and looks like grass. The water of Survival's lakes stands past their ellipse (`BRIM`).
  - Only the surface under the open sky has borders (`faceLayers` in `groundMesh.js`). Holes show their block.
  - *Relief and pieces* (#81): wood, brick, paving, concrete and rock have a relief (`client/render/relief.js`, a second array texture, five
    layers), worked out from their pictures once the photos are in. Joints come from the pattern and not from the brightness (mortar is light).
    - Each board, brick and slab has a tone of its own by its place (`pieces.js`, `piece()` in the shader), wood shows a random board of the photo.
      Joints and pieces share their numbers (`WOOD_JOINTS`, `PATTERN`): change one and the other has to follow (`test/pieces.test.js`).
    - A new hard material needs an entry in `RELIEF` and `SHAPE`. Concrete and rock are drawn as plain numbers, rock with its height (`stoneDrawing.js`).
    - Whatever is laid over something else goes through `cover()`, which mixes slopes with the weights of the colours, or the slabs run on under the road.
    - No block has specular light. Relief only with Shadows on Full (`setBlockRelief`, a define); tones and stains always.
      `test/blockShader.test.js` says when an update of three has moved a piece that is replaced.
  - Painted rectangles count as whole blocks, so their edges lie exactly on corners, depth 0: strips that touch, strips one block wide
    and gaps one block wide each have a rule of their own in `covers.js`.

- **Pavements** (#45) — a slab of 10 cm on a block of earth (`shared/slabs.js`), on every cell whose cover is `paving`. It ends at
  the true line of the road, so a block of the road beside it may carry a sliver, which belongs to that block.
  - *It is no voxel.* A gone slab is the key of the empty cell over its block in `destroyed`, a damaged one has its hp there in
    `voxHealth`; saves and messages did not change. Whoever reads those two asks `slabIn` before taking such a key for a block.
  - *`supportY` and `surfaceY` know it, rays, sight and bullets do not.* Whoever counts the rows of a body from its feet takes
    `rowsY` first (see Smooth ground), or two rows of gap are too low for somebody on a pavement.
  - *From above the slab is hit first* (`_damageAimedBlock`, `damageGround` for blasts), from a hole beside it the earth, and a
    block that goes takes its slab along (`damageVoxel`). `settleOnGround` runs on every load, for saves from before.
  - The picture is `client/render/slabMesh.js`: most cells are one piece, only where the outline bends (`field.bent`) they are cut
    finer. A finer cell beside a whole one needs its points on their common edge, or the seam sparkles. The ground below is drawn
    without paving (`underSlab` in `voxelworld.js`); the fourth number of `lay` means "a kerb stands here": crisp edge, tufts.

- **Smooth ground** (#49) — `shared/smooth.js`: a value at the middle of every block (positive in the ground), the surface where it
  is zero. It is worked out from `terrainHeight + 0.25`, `destroyed` (gone) and the health of damaged blocks (how full), so nothing
  of it is saved or sent, and a save goes back to the code before. In every mode; what belongs to a building stays straight (`isGround`).
  - *Blocks decide, the surface is where one stands.* What fits, the path search, sight, bites, water and glass go by blocks
    (`blockSupportY`, `blockGroundY`, `raycastVoxel`). Feet, things, bullets, blows, ragdolls and the picture go by the surface
    (`supportY`, `groundSupportY`, `solidPoint`, `raycastGround`, `groundValue`).
  - *Whoever counts rows from feet takes `rowsY(vctx, x, y, z)`* (`rowsOf` for a body): the surface lies up to 25 cm over or under the
    top of its block, more on steep slopes. Waypoints of the path search are tops of blocks.
  - *`destroyed` and `voxHealth` are changed in place and never replaced*: they carry the record of the touched columns in
    methods of their own (`makeSmooth`). The browser has the health as the fraction that is sent, the server rounds alike.
  - *Level places are multiples of 0.5 plus 0.25 in every world*, or ground and floor of a house do not meet
    (`test/smooth.test.js`). On the horde hill `terrain.pads` make them.
  - `surfaceOver` only looks near the top of the block: by itself the field is ground at every height beside the wall of a narrow
    hole, and lifted bodies out through the earth. In a tunnel two blocks high 84 cm are clear; `fps.keepOut` keeps the eye out of its walls.
  - Structures stand at the lowest corner of their foot (`standsAt`, `groundOf`), on both sides. What lies or stands where somebody
    digs comes down (`_itemsFall`, `WorldView._reseat`).
  - *The picture* is `client/render/groundMesh.js`: two triangles a cell where nobody dug, marching cubes of 25 cm near a touched block.
    Both must have the same points on their common edge, or the seam sparkles; `test/smooth.view.test.js` counts open edges.
    `vctx.smooth.off` (tests only) gives the blocks back.

- **Animals** — deer and rabbits (`server/animals.js`, numbers in `ANIMAL`) live in Survival, in
  `/longsim` and in the story (`opts.animals` of `World`), nowhere else. They are a kind of their own,
  `world.animals`, on purpose: dozens of places loop over `world.zombies`, and one of them that forgot
  "but not deer" makes a house unsafe or a wave endless. What knows them: `weaponTargets` (shots, blows),
  `explode`, `netState`, saving, and hunting. No path search; every rule about where they may go is in `free`.
  They run from people they see (half as far when crouching) and from `noise`: guns, blasts, towers; a crossbow
  is silent. None are born later. A save without `animals` keeps those the world was made with, so an old world
  gets them once. Their dice are their own (`seed ^ 0xa41`).
  The state message only carries those that changed, everybody once a second (`animalsAll`).
  Looks are made in code (`client/render/animal.js`); real models (#13) are named in `LOOKS` of
  `shared/looks.js`, nothing else has to change.
  `server/hunting.js`: holding `E` at a carcass or a campfire (`world.holds`). Raw meat, hide and vest are not in
  `MATERIALS`, or the starting gear would hand out 99 of each.

- **Shots alarm the dead** (`server/alarm.js`, numbers in `ALARM`, the same in every mode) — two triggers that do not
  depend on each other: a zombie that is hit and lives (any weapon, crossbow and towers too), and a gun or an
  explosion within `HEAR` (25 m), hit or not. It runs to the PLACE of the shot, never to the shooter, looks around
  and stays there. Those within `FOLLOW` of one that starts to run walk after it and draw nobody themselves.
  Seeing a human beats it. The state is `z.alarm`.
  - *Every new source of damage calls `hitFrom`, every new gun `hear`.* The crossbow is silent, and the noise of a
    tower calls nobody, or a base with one had no peace.
  - *Nobody gnaws on the way* (`findHumanPath`), *nobody walks home afterwards*: outside its house a zombie has no
    house any more (`buildingId` null). So houses can be lured empty, and the dead may gather round the yard of `/longsim`.
  - Not for `relentless` ones, those with an `order`, on a ladder, `held`, the story's `cave` dead, nor whoever hunts a human.
  - One search a tick for all of them, and the old way is walked until the new one is found: dropping the path at every
    shot left them standing in line under steady fire.

- **Hunger** (`server/hunger.js`, numbers in `HUNGER`) — only players of Survival (`opts.hunger`): not on the
  horde hill (no food there), not in the story (it must stay winnable). Kept with the account. Below 25 nothing
  heals by itself: every new way to heal has to ask `isWeak`. Food is what has `feeds` in `shared/items.js`. Gardens
  there make a can in 200 s and only while somebody plays; day and night they had once filled the old stash
  with 1.8 million (cut to 20 when a save without the mark `hunger` is loaded). The settlers of `/longsim`
  have a hunger of their own in `Sim.js`, with the same field name `h.hunger`.
  The switch in the Romero menu (#66) is `h.sated`, on the body like `h.god` and gone with it; the menu gets `hunger` only where there is any.

- **Squares of the inventory** (#80, #82) — every grid is 8 x 5 (`shared/squares.js`). `h.inventory` stays `{ id: qty }`; `h.squares` beside it says which
  item lies on which square and is only the picture: no rule reads it, and `squaresOf` (`server/squares.js`) makes it right whenever it is sent.
  - *Whoever saves or hands on `h.inventory` takes `h.squares` along* (`saveBelt`, `inheritGear`, `strip`, the story's checkpoint).
  - `aimSquare` comes BEFORE the `put` into the own inventory. Chests, bases and bags have no order, several players look into them.
  - Each kind has one square. The limit of #75 will need an id more than once in the list.

- **Searching containers** — hold `E` for `SEARCH.TIME`. `server/search.js` owns the
  timer, the contents and every take, so two players can't both get the same item. Two
  modes, per browser in Settings: a loot window (default; leftovers stay for others) or
  quick search (takes everything). A container stands open while someone looks inside and
  for good once it is empty; with things left in it, it shuts again (`open` in
  `containerState`, report pnr2s). It never refills. Contents live in `world.containerItems`, NOT on the container record: the
  layout goes to every client, the loot must only reach players with that container open.

- **Cars** — in every mode (Survival, the horde hill, story mode, the town of /longsim),
  `shared/cars.js`. A car is a container (`type: 'car'`, loot `LOOT_TABLES.car`) of the
  building it stands nearest to, so searching, saving and every loot job work unchanged; the
  record carries its body (`car: { x, z, rot, y, look }`) and where its boot is opened
  (`wx/wz/wy`, which `_containerWorld` and `containerY` prefer). The body is one of
  the solid boxes (below), cover but not a wall to see over. Whoever climbs one stands on its skin
  (`carTop`, the boxes of `client/render/car.js` in numbers, leaning like the picture: `carLean`). `test/cars.test.js` tries every car of four worlds. Placed with random numbers of their own (`seed ^ 0xca75`):
  the rest of a world must not change because cars came. `CONTAINER_TYPES` is a fixed list
  now: what is in `LOOT_TABLES` besides it (car, shelf, cooler, desk) only stands where it
  is put on purpose. Looks: `client/render/car.js`, the boot lid swings like any container
  door; on a slope it leans with the ground.

- **Everything is solid** — containers, cars, the things of story mode and beds are boxes of any size, place
  and angle (`shared/solids.js`: `SIZES`, `STORY_SIZES`, `World.solids` with `add`, `move`, `remove`). Something new
  gets a size there or a reason in `NOT_SOLID`, or `test/solids.test.js` fails. Ask `World.solidAt(x, z, pad, y)`; paths
  keep off with `tooNear`. Players go by `_solidStops`: one gets onto one by climbing (see "Jumping and climbing"), the dead reach them there. Everybody
  else is pushed off (`_offSolid`). Bullets stop, sight does not, no blow or bite goes through one higher than 1.2 m (`reachBlocked`).
  Never send anybody to the place of a thing: `besideOf` is where one stands to use it, `goalCell` the nearest cell that takes
  a body; a goal inside a box floods the search. `shared/settle.js` moves containers that shut something off, as the last step
  of the generators. No random numbers and no new ids in there, saves depend on it.

- **Sitting down** (#32) — `E` on a park bench (two), sofa, pew or bus stop: `shared/seats.js` says which looks are
  seats and where their places are, `server/seats.js` hands them out (`h.seat`, `World.sitters`, `sit` in the
  state). Only for the looks, players only.
  - *Whoever sits is inside the square of the furniture*: no movement, no pushing apart. `getUp` puts them on free
    floor beside it, and every end of sitting has to go through it, death and leaving too. A way that leads
    to them ends there as well (`goalCell`), or the dead search for a goal nobody can reach.
  - `take` and `getUp` know nothing of sitting: beds use them too.
  - *The pose is code* (`client/render/sit.js`), over the idle clip; a clip (#35) replaces `_pose`. It is made while the
    rig stands, and gives the mixer its own values back before each step.
  - `wood()` in `settlement.js` is nearly black in daylight (the photo is dark and tinted darker), `bleached()` is
    for what stands outside.

- **Beds** (#27) — a structure `bed` is a seat with `lie` (`BED` in `shared/seats.js`), for whoever built it: in the bedrooms of
  Survival, the sick room of the fortress, the bunker (`BEDS` in `dressing.js`), and `BUILD_RECIPES.bed` in every mode.
  It has no effect but the night. Not in /longsim: the settlers sleep by rules of their own (`h.asleep` in `Sim.js`).
  - *Its box is longer than its square.* Whether one fits is `bedFits` (`shared/solids.js`), asked by server and ghost. One gets up
    over a long side, rather the one one came from.
  - *`bedsOf` (`shared/beds.js`) runs last and without `rng`*, so nothing else in the world of a seed changes and `MAP_VERSION` stays;
    `test/bedsWorld.test.js` holds hashes from before. About 56% of the bedrooms hold one, in the others it would shut something off.
    It may stand on a place of the dead (`b.spots`): whoever puts somebody there has to ask.
  - *The mark `beds` in a save*: without it the beds are put in once on loading (`addBeds`, `careful`), not where somebody built or a wall is gone.
  - *The night* (`server/night.js`, `opts.nights`, Survival only): all connected living players in bed for `NIGHT.SLEEP` s, and
    `turnClock` sets the morning. Only the clock jumps. Whoever turns the clock uses `turnClock`.
  - *Crew* (`server/bedtime.js`, `opts.nights` as well) lie down at night as the last thing before strolling. `h.seat.crew` keeps
    `tickSeat` from throwing them out; `staysInBed` says what gets them up, a new reason to get up goes there.
  - The pose is `client/render/lie.js`, on the same base as sitting (`RestPose` in `sit.js`).

- **Bases** (#63) — the build recipe `base` (Survival only: `opts.bases` of the world, `bases` in WELCOME, `bases: true` on the recipe).
  The record of the marker IS the base: its id, its `name`, its place; nothing else is saved. Area and overlap are `shared/bases.js`
  (25 m square, asked by server and ghost), names `server/bases.js`, the menu `client/ui/basePanel.js` (`sections` waits for #68 and #69).
  - *Names are untrusted*: an input's value, a text node, or through `esc` in a prompt, which is made of markup.
  - *The border* (`client/render/baseBorder.js`) is a flat band because the camera of build mode looks straight down. It is drawn anew
    when the bases change or build mode opens, not when somebody digs.
  - A red ghost never asks the server, so the placer says why itself (`why`, `onRefused` in `building.js`).
  - *Storage* (#68): what one builds, crafts, eats and refills with comes from the chests (`s.items`) and searched containers
    (`containerItems`) in the area. `server/stash.js` is the only way to it, in every mode; without `opts.bases` it answers with
    `world.globalInventory`. In Survival that is only what is left of the old stash: it waits there (`settleWaiting`) until a base has room.
  - *Whose place counts*: for a player where the player stands (`stashOf`, the one place that says who may), for crew at a crate, gardens
    and cancelled jobs where the thing stands (`stashAt`). Both can be null. `put` returns what did not fit: the giver keeps it.
  - *Contents go to one player at a time* (`viewOf`, in S2C.INVENTORY), never into WORLD, STATE or WELCOME.
  - `world.openStores`: one chest opened with `E` is what a message means by the grid `'global'`; building and crafting still mean the whole base.
  - `c.stored`: somebody put something into that container, so no loot bonus any more, or a hand cart would multiply it.
  - `d.keep`: piles of a gone chest and what a cancelled job could not store. They are saved, and looting crew leave them alone. Other
    dropped things are not saved. A garden without room keeps up to `CROP.CANS` cans (`s.cans`).
  - The starting gear is a debug feature: only in the Romero menu (#83), as often as one likes, and it only fills up what one carries.
  - *Its people* (#69): `h.homeBase` beside `h.order`, and no order itself. At home (`atHome`) is a base, no order and no post. Read it
    through `homeOf` (`server/stationed.js`) only, which forgets it once the marker is gone. A new order has to say whether it
    ends it: "Follow me" keeps it, all others do. People of a base are never taken over by a player (`freeCrew`).
  - *They reach what stands in the area, at any distance, and nothing outside* (`inReach`); without a base it is 25 m, those of bases too.
    "There" goes 2 m past the edge (`isThere`), because one stands beside a bench and not in it.
  - *The way home* is `server/homeward.js`: the roads (`longsim/streets.js`), stretches of 40 m off them, a rest after 20 s without
    headway. On it the shove of whoever is stuck goes in short steps (`humanNav.js`), or it carries them through a placed wall.
  - *They keep it up* (#70, `server/upkeep.js`): whoever is at home mends what is damaged (blocks of houses, doors, what people built; 5 hp a
    second, no material), then goes round the gardens, then bench, bed, strolling. What was begun is finished first. Nothing gone is rebuilt.
    - Ask `fullHp` how much a structure had: what people place carries no `maxHp`. Something new in an area that must not be mended needs
      `town` or a line in `damagedIn`.
    - Health is given in steps of 10 hp, because every change sends the whole structural message to everybody.
    - `s.care` of a garden is a countdown (saved) and no time of day: `world.time` begins anew after a restart.
    - What is higher than 2.5 m over every floor is left out of the list, or a roof hit by a rocket used up the five places a look tries.
  - *Posts are joined up on loading* (`restoreSurvivors`), because survivors get new ids; `garrison` in a save says nothing. Who may
    be put on one: `mayStaff`, asked by the panel as well.

- **Crews of players** (#77) — Survival only (`opts.clans`, `clans` in WELCOME). In the code it is `clan`, because "crew" means the AI
  survivors there (`crew.js`); players read "crew". A crew gives no rights before #76.
  - *`server/clans.js` has all rules* and knows no sockets. Every action returns `null` or the sentence for the player; what a page may ask for is
    the table at its end. The username always comes from the connection (`c.username`), never from the message, and counts without regard to case.
  - `world.clans` is saved with the world and gone with it when the map is started over. Invitations are not saved. `seq` is: the id of a crew
    that is gone must never come back.
  - *Each page gets the view of its own username* (`sendClans` in `index.js`), once a second if it changed and at once after an action.
    `news` are told once, to all pages of that player.
  - The menu (`client/ui/clanPanel.js`, `P`) only shows that view. Who one is comes from `name` in WELCOME, not from what was typed at the login.
  - *`by`* is the username on the marker of a base and on a survivor: who built it, who recruited them, whose body it was before logging out.
    Saved, sent to nobody, gone when a player takes the body over.

- **Fetching alternative models** — `scripts/fetch-models.mjs` pulls CC0/CC-BY models from
  the Poly Pizza API and pinned KayKit URLs, normalises them (strips unused animation
  clips, shrinks textures, bakes a scale + axis rotation so each is a dimensional drop-in
  for the element's stock model) and records provenance in
  `client/public/models/credits.json`. Search terms live in `scripts/models.manifest.mjs`,
  along with `REJECT_IDS` for models rejected on visual review.

  ```
  POLY_PIZZA_TOKEN=… node scripts/fetch-models.mjs [element…] [--force] [--dry]
  node scripts/credits.mjs        # regenerate CREDITS.md from credits.json
  ```

  The token is a free poly.pizza account key; keep it in `.env` (gitignored), never in the
  repo. **CC-BY models require visible attribution** — that is what `/credits`
  (`client/credits.html`) and `CREDITS.md` are for; don't drop entries while the model
  ships. `client/render/preload.js` deliberately skips everything listed in credits.json
  unless the asset config selects it, so the startup preload stays at the models in use
  (~14MB of Meshy models plus a few stock ones) instead of the whole library. Stock models the Meshy set replaced
  (`REPLACED_MODELS` in `shared/looks.js`) are skipped the same way. A manifest entry may also be `pinned` by download
  URL (no API token needed); a pin marked `stock: true` lands as `<key>.glb` — the
  element's default model, credited but never skipped by the preload — which is how an
  element that shipped no model of its own (the RPG) gets one.

- `/pathdebug?scenario=maze|breakwall|door|funnel|crawl` — top-down page where a
  scripted zombie solves pathfinding challenges against the real server AI (path
  overlays, trails, run stats, JSON recording). Use it to diagnose/tune zombie
  pathfinding; the funnel scenario is the doorframe-jam regression course.

  `maze` is one sealed 48x18 m compound of three chained sections (`COURSE` in
  `shared/worldgen.js`, fixed seed): a recursive-backtracker maze (`carveMaze`),
  a broad hall with staggered baffles, and a rotunda of concentric ring
  corridors with opposed gaps, goal at its centre. Everything is on a 3 m pitch
  (2.3 m of free floor between 0.7 m wall lines). If you grow it, watch the A*
  expansions the page reports: the first search of a run floods most of the
  compound (~1900 of the 3000-node budget today), and a budget trip sends the
  greedy retry chewing walls instead of solving them.

  Course walls are placed `wall` structures flagged `post`, which renders them at
  the 0.7 m square they actually block instead of the stock 2 m panel — the panel
  overhangs its own collider far enough to roof the corridors over from above.
  The page frames its camera on the course bounds reported in the telemetry, and
  deliberately does not fill the viewport: this is a perspective camera, so 2.2 m
  walls lean over the floor beside them the closer it flies. The page also runs
  the voxel mesher in cutaway mode (`WorldView.setRoofless`), which drops the roof
  slab of every building so the camera sees into the funnel/crawl interiors;
  walls stay opaque (unlike the game's build view, which fades all wood).

- **Floors** — zombies and survivors change floors by themselves, in every mode
  (`server/floors.js`, used by `path.js`). Upstairs in the fortress is not safe. A search node
  is a square plus the height one stands at; a ladder is a link between the cells at its foot
  and those around its hatch, and the waypoint carrying `climb` is the first on the other
  floor. One AI body per ladder, zombies slowly (`LADDER.ZOMBIE_SPEED`), and a hit of
  `SHAKE_OFF` damage makes them let go. Zombies fall through hatches and off edges, people
  drop `SURVIVOR.MAX_DROP` at most. Buildings take `levels`, `roofHatches` and `buried` (then
  with a `baseVy` of their own); ladders name the `level` they start from.

  A building can also be drawn: `plan` (a map per floor, a letter per metre) and `stairs`
  (`voxel.js`, "buildings drawn from a plan"), in concrete, which nothing gnaws through. Stairs
  are ordinary cells for the search; inside such a building it is led by real walking
  distances over the plan (`server/planField.js`), worked out once per goal. A straight-line
  estimate floods a maze of rooms. Structures with more than 1e6 hp count as walls in both.

  `/pathdebug` has a course for each case (`FLOOR_SCENARIOS`, walker zombie or survivor, floor
  selector), and `test/floors.test.js` runs the same ones headless. Easy to break again:
  - *Pass the height.* `isSolid`, `bodyOpenAt`, `walkTo`, `findPath` and `laneClear` mean the
    ground floor without a `y`. Somebody upstairs is then sent down.
  - *A structure's base is `world.baseOf(s)`*, never `groundSupportY`: only what does not stand
    on the ground has a `y`. Reach checks use `atHand`, or hands go through ceilings.
  - *From outside a building zombies do not plan the floors* (`outside` in `chaseMove`), only
    the way in. A whole wave planning the stairs from 40 m away cost five times the tick.
  - *The estimate must lead by way of the ladders* (`floorPlan`). Plain distance floods the
    floor right below the goal first.
  - *Waiting in line at a ladder is not being stuck*, or everybody searches again every tick.
  - *A waypoint moved off a wall must be one the body can slide to* (`waypointAim`, `slidesTo`): the first free
    spot at the end of a wall lies past the corner, and everybody hung there. A new caller passes who walks.

- **Story mode** (`/story`) — pick a story, then play it alone. A story is a data file
  (`shared/stories/`, ours is the original "Quiet Hours"): people, places, objects, chapters
  with goals, conversations, endings. `StoryRunner.js` runs it and explains the words at its
  top; a second story is a second file in `STORIES`, and `check()` in the tests finds every
  goal, answer or flag that leads nowhere. Progress is in `data/stories/`, named after a hash
  of the account token.

  - *The world follows from the flags* (`dress`), so a checkpoint is a few lines of JSON. A
    change to the world that is not derived from a flag is gone after the next death.
  - *No building, crafting or materials* (#64): `world.story` makes the server refuse them, the dead drop nothing and carcasses are
    scenery. `server/story/stock.js` fills every container once, from `state.loot`, when the runner is made and not in `restore`, or
    every death fills them again. What comes up empty is furniture: no prompt, no search. A new item of the category `material` is
    thrown away in there by itself. In `client/main.js` `buildMenu`, `placer` and `towerPanel` are `null` in the story.
  - *Whoever a goal needs is there before* (#71): `awaited()` is this goal and the next one that needs somebody (`who`, or
    `observer` on a trial), worked out anew from the flags; a new kind of goal that needs a person gives it a `who`. At a new
    chapter `unseen` decides between being put in place and walking. Only `hold`, the flight and danger make people run.
  - *Effects of a conversation count when it ends*; walking away halfway leaves the goal open.
  - *Never let a goal become impossible*: the caught one that gets shot is replaced, waves end
    after `STRAGGLERS`, a subject that broke out is followed by another, one find is enough.
  - *The bunker* (building id `silo`) is `siloPlan()` in `worldgen.js`, after
    `docs/superpowers/specs/2026-12-23-story-bunker-map.png`: lift hall, dining hall and laboratory of
    concrete, a cavern with the camper, and behind two gates the caves of the dead with the old missile
    shaft. Letters `c` (cave) and `r` (rock) beside the usual ones; hall and caves are open through both
    floors. Print the plan before moving a place (`node -e "import('./shared/worldgen.js').then((w) =>
    w.siloPlan().forEach((m) => console.log(m.join('\n') + '\n')))"`); the tests walk to all of them.
    People have `haunts` and wander (`_live`), whoever the goal needs stays near home.
  - *At most `STORY.TRIPS` walk to a haunt at once* (#43, `order.trip`), and whoever makes no headway passes through other
    people, the player too, for a moment (`h.squeeze` in `humanNav.js`, only set on somebody with `cast`). The openings of the
    bunker have no door, so `_doorwayAt` does not know them. `keepRight` of /longsim made the jams worse here.
  - *What stands in it* is lists in `server/story/dressing.js` (lamps, torches, switch boxes, furniture,
    bars, fence), its looks are `client/render/mine.js`. Furniture is made of `wall` squares: the first
    carries the look, `at` its middle, the rest `none`. Lamps in the high halls hang on a cord at 4.5 m:
    higher up `lightpick.js` takes them for the next floor. No light east of the gates.
  - *The lift* (`lift.js`) is a floor that is no voxel: `world.platforms`, read by `supportHeight`,
    `solidSpan` and the path search (`supportOf` in `floors.js`; plain `supportY` there means the bottom
    of the shaft). Lids over both holes are platforms too (the one of the old shaft is `lift.shaft`: the cage, in the flight `through`). People and dead never plan with the lift, a
    ladder under a lid (`shut`) is no way for anybody. It needs power and stays up in a siege.
  - *The cave gates* (`lock.js`): horn, outer gate, chamber, inner gate, cage. Those that live in the
    caves (`z.cave`) stroll near their `home`, hunt nobody and are nobody's target; the horn calls one
    every `GAP` seconds onto `z.lane`. The cage holds one, the rest breaks out.
  - *The caught one is led to the laboratory* (#38, `lead.js`): Emre walks by the path search of people, the zombie and
    Henning stand on the trail he leaves, so only he can get stuck (`GHOST`: through people, `SKIP`: put further along).
    The walk is no goal of its own but the start of the goal `threshold` (saved goal numbers), and over with the flag
    `delivered`; until then a reload begins it again at the cage, the desk is off and there is no trial. After a breakout the
    next one is brought the same way. All three are `convoy`: `tickHuman` leaves them alone and nobody pushes them.
    Bars and cell door shut with `lock.close`, which waits until nobody is inside: never set `lock.cell` or `lock.cage`
    to false for it. An open cage also opens the lid of the old shaft, except while `lock.led`.
    Collar, poles and chain are `client/story/poles.js`, drawn after the bodies have moved or they trail behind the hands.
    The goal text is worked out from gates, horn and dead (`Lock.hint`) and must lead out of every mistake
    by itself; a test does nothing but obey it.
  - *The led one and the dead of the caves bite on touch* (#50, `Tools.touch`): only the player, within `TOOL.TOUCH` (1 m),
    never through bars or a shut gate (it asks `solidSpan`, sight goes through the slits), and it changes nothing about where
    they go. The riders of the lift are `held` too and do not bite. Every bite in the game is `bite` in `Zombie.js`.
  - *The shutter of the laboratory* (#40, `SHUTTER` in `dressing.js`) is down while a goal has `shut: { by, in }`, up at any
    other time: from the goal, not from a flag, so it is right after a death. When it comes down `_shutter` puts the guard in
    front of it, whoever is `in` behind it, and sends everybody else out of there; those two do not stroll past it (`_live`).
    It is the only way into the laboratory: a goal, place or haunt in there must not be needed meanwhile.
  - *Bars, gates and fence are rows of `wall` pieces a metre apart, each 0.7 m wide.* `long: 1` on the record closes
    the slits for players (`fills` in `solidSpan`) and in the ways people plan (`rowAt` in `findHumanPath`; without it
    they walk at a slit forever, and without `yardWay.js`, which leads the search
    by way of the gate and round the corners, nobody finds home to the posts in the yard); the dead and shots go by the square as before. A new
    row needs it too. `test/story.solid.test.js` pushes at all of them every 5 cm.
    The yard's gate has a look of its own (`chaingate` in `mine.js`), one metre wide like the gap; the stock gate is 2.2 m.
  - *The flight* (#52, goal `flee`, for `off` and `loud`) is `flight.js`, a run and no second siege: `runner.flight` while it
    lasts, else `null`. 25 of the dead come out of the wood at `north`; the fallen are replaced, up to 60. Nobody may be seen appearing:
    the lift group steps onto it only while the player is below, and those left above are gone once the player is in the caves.
    - *The fence holds until the break-in* (player below, near the lift or the levers; else 60 s, or 25 s below): mended every
      tick, and whoever the crowd pushes through its slits is put back (`_hold`; about ten of them got in per run without it).
    - *The player raises the gates*: `lock.flight` has no horn, a raised gate stays up, the first one opens the cage too. The
      caves hunt from the outer gate on. The old shaft opens only then, once the player is in the caves (`through`), or the
      dead climb down it towards the player. It also only counts after that, or one walks round over the snow.
    - *The others* stand at `stand`, off the levers, and follow once both gates are up. Their calls (`calls` of the story, by
      `when`) go out in the view (`call`, counted on the runner), never as a `say` event: that is spoken a second time.
    - The top of the ladder ends the story. `gone: true` marks goals no longer played: a saved goal is a number, their place
      stays taken. New goals of a chapter go where a saved number still fits.
    - `story-play.mjs` prints a line on it (nearest, deaths, how many came, ms a tick). Measure one run at a time and five of
      each ending: the times double beside other work.
  - *The compound is closed*, so attackers bite through the fence. That costs more than all of the wood
    around it, and an even-handed search flooded that first, six times the work: `STORM` in `path.js`.
    Bullets and bolts fly through the net and its gate (`NETS` in `World.js`), grenades and rockets do not, nor does
    any shot through bars and cave gates (#39).
  - *Spoken lines*: see Voices. Juna speaks the answers, a narrator the intros and endings;
    each person's recorded voice is `voice` in the story's `cast`. Switch and volume in Settings.
  - *The mended generator hums* (`StoryUI._hum`, `sfx.hum`), the only sound that never pauses. It is told its volume
    every frame and fades out by itself without one; it follows the structure `st-generator`, not a flag.
  - *The horn of the cave gates* (`StoryUI._horn`, `sfx.horn`) is blast after blast while `view().horn` says where it
    sounds, apart from `lock`, which only comes to whoever stands at the levers. Tests of both sounds run the real
    `StoryUI` on `test/storySpeaker.js`.
  - *Looking for the hum* (#42, kind `find`): `goal.marks`, a named marker per machine, instead of `goal.at`. What was listened to
    is read from the notes (`_hums`), there is no list of it. Nothing in there may differ for the right one.
    `client/story/markers.js` keeps markers apart, and stacks those held at the same edge.
  - *Fan and pumps are there all the time* (#51), what has `listen` is only `on` during the search. The fan (`fan` in `props.js`) is the
    solid box that closes the duct behind it, up to the ceiling: its size in `STORY_SIZES` and the opening in `siloPlan()` go together.
    The glow in the duct is a picture, no light. The blades follow `turns` and `stops` of the object; the flag `switched` is
    set by the switch, `off` already by the decision. No sound for the fan, it would give the search away.
  - *The trial desk plays* (#41) one burst per Play (`StoryUI._deskSound`, `sfx.desk`). Low pitches carry overtones, small
    loudspeakers play nothing below 100 Hz (`partsOf`). The speakers are heard `HEARD` metres from the middle of the cell, or
    left and right could not be told apart. The second trial's pitch comes from the server; nothing in the view may give away
    one in the first or third. Muffled pen and thumper stay set after the second trial: they only count in there.
  - The trials (`trials.js`) must stay solvable from their readings alone, the pitches differ
    per save. Lure and repeller live in `tools.js`, not in `ITEMS` or any loot table.
  - `world.story` is the only hook: `steer` in `tickZombie`, `essential` / `held` in
    `applyDamage`.

  `node scripts/story-play.mjs --ending off|loud|stay [--verbose]` plays it without a model
  (seconds), `--llm --out file.md` with the one set on /llm. `pilot.js` uses the handlers of a
  real player and nothing else, so when it gets stuck, players do too: that is how three
  pathfinding bugs were found. All three endings are played in `test/story.play.test.js`.

- **Voices** — every fixed line of the game is recorded in advance: `shared/voicelines.js`
  lists them (story conversations, small talk, intros, endings, Juna's answers, the
  survivors' calls in `BARKS`), `node scripts/voice-lines.mjs` records what is missing with
  Kokoro-82M (Apache-2.0, runs locally on the CPU, ~1.4x real time) into
  `client/public/voice/<id>.mp3` plus `manifest.json`, and `client/audio/voice.js` plays them;
  lines without a recording fall back to the browser's own voices. The id is a hash of voice
  and spoken text, so after changing a line run the script again (`--prune` drops what no
  line needs). `test/voice.test.js` fails while a line is unrecorded or a new survivor call is
  missing from `BARKS`. The model's package lives in `tools/voice/` with its own
  `package.json` (`cd tools/voice && npm install`, ~740 MB) so that it never enters the
  game's packages or its Docker image. Lines a model writes during play are not recorded.
  In story mode everything goes through one queue (`client/story/voice.js`), recorded or not. Juna's
  answer is only cut off by her next one, or by walking away: whoever speaks next waits for it, and
  cuts off everybody else (`cut: 'others'`). `test/storyVoices.test.js` runs the real `StoryUI`.

- **Sounds of the world** — `client/audio/hearing.js`: `WORLD_SOUNDS` names for each event with a place its sound
  and its reach in metres, `worldSound` works out volume and left/right from the player's body (never the camera),
  `sfx.at` plays it. A new event with an `x` needs an entry there or a place in `SILENT` of `test/hearing.test.js`;
  no `sfx` call for it in `handleEvents`, or it is heard across the map. What is meant for the player alone
  (`target`, own weapon, own hits, waves) stays full and in the middle. New sounds go into `sounds` in `sfx.js`
  and only use the `tone` and `noise` handed to them, or their later notes lose the direction.

- **Organized horde** (`/llmzombie`) — each wave, three LLM-backed zombie leaders get a
  *limited* recon brief on the fortress (per-side door state, how many barricades the
  players put on each side, a defender headcount — no positions, no health) and
  independently write one plan each. Every zombie then asks a second, smaller model which
  plan to follow, so the wave splits into up to three factions attacking different sides.
  Survivors read the plans on the right and the zombies' lobby chat on the left (`L`
  toggles both).

  The chat keeps going through the fight: `_scanChatter` picks **one** zombie every
  `CHATTER_EVERY` seconds and has it react to whatever the simulation says it is actually
  doing — `breaching`, `door`, `inside`, `close`, `hurt`, `alone` (see `SITUATIONS`), each
  said at most once per zombie and `CHATTER_PER_ZOMBIE` times in total. It scans on the
  beat rather than queueing events, because a queued "I am chewing" arrives after the
  zombie is already inside, and because a wave hitting the walls gives twenty zombies
  something to say in the same second. Chatter is free-form (nothing to parse), so
  `parseChatter` only rejects non-shouts and `stripName` removes the self-introduction
  models insist on ("Huskjaw gnaw wall" under a chat line already labelled *Huskjaw*) —
  which applies to the vote lines too.

  The model only ever picks from enums — `side` (north/south/east/west) × `tactic` ×
  `move` — and its free text is flavour. Tactics: `door` rush the doorway, `breach` chew a
  standing hole, `tunnel` gnaw a crawl-height gap (two wall rows instead of three),
  `dig` excavate a corridor UNDER the wall, `swarm` mass out of reach then charge.
  Movement doctrine (`straight`/`zigzag`/`circle`/`spread`) is picked by the leader and may
  be overridden by an individual zombie in its vote; it rewrites only the aim point handed
  to `moveToward` (see `server/moveStyle.js`) — never the pathfinder's goal, or a swinging
  target would repath every tick and starve the shared `pathBudget`.
  Leaders are also shown `LAST WAVES`, a few waves of outcomes in words. A refusal, a `<think>` ramble, an
  invented side or a dead endpoint all fall back to three canned plans, so the wave never
  stalls on the model. `server/hordePlans.js` holds the prompts + parsers (pure, tested),
  `server/HordeBrain.js` the per-room controller. **No LLM call is ever awaited in a
  tick** — answers land in controller state whenever they arrive.

  *The hill* (`shared/hordeHill.js`): four roads, 10 to 14 abandoned houses 46 to 66 m out, trees behind. The slope
  stays open, only wrecks within 44 m. The dead start at the twelve `spawnRing.points`, picked so that
  each is free. The fortress is `layout.fortress` (`fortressOf`), not "the first building" or "any door": the
  houses have doors too, and stand open. Its ground floor has a cross of halls and a room in each corner;
  keep walls and containers off the outer walls 3.5 to 6.5 m from the middle, breaches and tunnels
  come out there (`BREACH_OFFSET`). Whoever runs into a car or trunk and finds every way shut steps aside
  first (`z.wedge` in `path.js`): without it one in four waves left somebody hanging. `test/horde.test.js` tries
  every order from every side; after touching the hill run whole waves over some dozens of seeds.

  A plan reaches a zombie as `z.order = { x, z, hold, chew?, through? }`, consumed at the
  top of `tickZombie`. `chaseMove` only reads `target.x/target.z`, so an order doubles as
  a pseudo-target and inherits A*, wall-chewing and crawling. Three escape hatches keep it
  safe: prey within `ORDER_BREAK` always wins, arrival releases the order (a `hold` order
  stages instead, until its faction is released), and it expires after `ORDER_TIMEOUT`.
  Tunables live in `HORDE_LLM` (`shared/constants.js`).

  **What a way in costs.** A* prices every blocked cell in seconds of gnawing —
  `chewSeconds(hp) = ceil(hp / ZOMBIE.BLOCK_DAMAGE) * ZOMBIE.ATTACK_COOLDOWN` (`path.js`) —
  so walking round and eating through compete on one scale. Today a door is **13 s**
  (150 hp) and a wall is **27 s** (3 body-span voxels of 100 hp wood), i.e. **breaching is
  2x slower than the door**, and left to itself A* always picks the door. A breach order
  overrides that comparison, so `breach` is a deliberate tax paid for arriving where the
  barricades are not. `reconText` states the ratio (derived from the constants, never
  hardcoded) because without it the leaders fall back on a trope prior — they picked
  `breach` twelve times out of twelve, once while asserting the wall was faster. Even
  told the truth they still favour it, so when all three leaders land on the same tactic
  `dedupePlans` pushes one or two onto a DIFFERENT one — chosen at random (seeded per
  wave), not the fastest, because the horde should be varied rather than optimal.
  If breach should be a real option rather than a tax, the dial is wood `durability`
  (`shared/blocks.js`) or `ZOMBIE.BLOCK_DAMAGE` — not the prompt. Measured single-attacker
  times against the stock fortress: door ~23 s, swarm ~32 s, tunnel ~69 s, dig ~62 s,
  breach ~98 s (a group is much faster — they widen a breach between them).

  **A firing port is not a discount.** The fortress windows sit at a 1 m sill, which is
  INSIDE the rows a body needs (`WIN_SILL_K` < `BODY_K`) — the sill has to be below eye
  height or a defender sees nothing but sky through a 0.5 m thick wall (report 1rtal).
  So a window column really is two chewable voxels rather than three, and left alone A*
  routes the whole horde through the windows of any wall whose door is more than a few
  metres off. `cellEval` therefore charges the rows the port leaves clear at full wall
  price, so a window costs what the wall costs — the fiction lifts the moment nothing in
  the body rows still stands, and the horde walks its own breach for free. Two couplings
  to remember if that sill ever moves again: a standing zombie's bite ray leaves the mouth
  at chest height, so `zombieChew` has to work DOWN the body span or the wall under a
  window is unbiteable; and at a 0.5 m sill one 9 s voxel would beat the 13 s door outright,
  which no pricing fiction should paper over.

  **Three voxel-geometry traps, all of which cost real debugging time:**
  - *An opening means a BODY fits, not a column.* One cleared 0.5 m column is narrower
    than the 0.7 m body, so a lone breacher opened a slot and jammed in the mouth of it
    forever. `wallOpenings` and the order's open-test both use `bodyOpenAt`; the brain
    walks the stand-off spot along the wall so the gap widens until a body passes.
    **A\* has to agree**, or none of that matters: an open-but-too-narrow slot priced as
    a free cell undercuts the 13 s door, and the stock chase abandons the doorway to jam
    in a hole nothing fits through and bite the air behind it (reports crari, s2dgp).
    `cellEval` therefore gates every WALKABLE cell of a building's wall line
    (`perimeterColumn`) on a body fit sampled across the cell — centre and both edges,
    ALONG the wall, so the seam lane of a 1 m window band counts and a nudge to the far
    side of the wall does not. Cells with something left to chew are exempt, or no
    breach could ever start.
  - *Never put an order on a voxel boundary.* A stand-off at z=5.0 leaves the zombie
    settling at 4.98 — biting the neighbouring column while the brain watches the intended
    one, so it never sees progress and gives up. `_orderFor` snaps to the column centre.
  - *Reaching the hole is not getting through it.* An order carrying a `through` point is
    not complete until the zombie is past it; releasing at the threshold strands a body
    half a column off centre, and the stock chase has no notion of shuffling sideways.

  **Do they obey?** `/battle` answers it: the real `HordeBrain` against an AI squad with a
  commander of its own (`server/SurvivorBrain.js`, prompts in `commandPlans.js`), in the
  fortress's ground plan with one storey and no roof on screen. `server/obedience.js`
  judges every zombie from outside (in on the ordered side and in the ordered way, fell
  while obeying, or why not; `endOrder` in `Zombie.js` names the reason). The same thing
  headless, no model needed: `node scripts/battle.mjs 24 --squad 4 --zombies 18 --verbose`.
  Run it before and after touching orders: it went from 49% to 100% over these, all easy
  to bring back:
  - *Prey only counts when it can be walked to* (`preyInReach`). Defenders stand two steps
    behind the wall being gnawed; by distance alone that cancelled every other order. And
    it only interrupts: once the prey is gone the order goes on.
  - *The wall column is at `half - V/2`.* `half - 0.5` is a voxel boundary that rounds into
    the room behind on the north and west side, where a breach then never got wider.
  - *In a crowd nobody stands squarely on the stand-off spot*, so whoever is close bites
    (`gnaw`), and waiting in line does not run the order's clock.
  - *Door orders carry `through` as well*, or they end on arrival and the zombie walks to
    whichever opening is cheapest by then.
  - *A swarm's wait counts from its first arrival*, not from the start of the wave.
  They are not meant to obey blindly: each draws `z.obey` between `OBEY_MIN` and 1, the
  chance to stick to the plan when it sees a human near (`tempted`); giving in lasts
  `TEMPT_FOR`. The score keeps that apart (`own will`) from mistakes (`lost`), and mistakes
  are the number to watch. `--obey 1` switches the will off.

  The room pauses after five rounds and is torn down when the last viewer leaves: every
  round costs model calls.

  **Digging is special-cased on purpose.** Horizontal collision (`buildingBlockedAt`) is a
  2D test against a building's wall rows measured from the BUILDING's floor, not the
  entity's height — it cannot tell a tunnel running under a wall from the wall itself. So
  an underground digger steps its position directly instead of going through `moveToward`.
  That is only safe because of the invariant it is paired with: **carve, then move** — the
  only cells it enters are ones it just hollowed out, and `groundEntity` shoves anything
  that strays into solid ground back to the surface. `buriedAt` tests the voxel at the
  feet, which in a real cavity is the hole, so the unbury rule (report 7t495) never fires.
  The tunnel is genuine persistent voxels: it renders for free, later waves reuse it, and
  a crouched player can crawl through it.

- **Long time simulation** (`/longsim`) — a settlement of LLM survivors that lives on the
  server until it is stopped or everybody is dead, with or without viewers. One run at a
  time; it is saved every 20 s and on shutdown and resumes after a restart, so deploying is
  safe. Files in `data/longsim/` (`run.json`, `ideas.json`, `past.json`, `runs/ID.jsonl`).
  Everything is in `server/longsim/`, numbers and recipes in `shared/longsimDefs.js`; its
  items, recipes and loot stay out of `CRAFT_RECIPES`/`BUILD_RECIPES`/`LOOT_TABLES` unless
  Alex asks for them in the normal game (see the inventions below). `World`, `Zombie`, `survivorAI` and `path.js` only
  have small hooks behind `world.sim`.

  *Models decide, code carries out.* `minds.js`: the leader (`simModel` on /llm) sets goal,
  focus, roles and jobs about every two minutes; everybody else (`zombieModel`) picks their
  next job from the five best and says why, with a model of their own drawn from
  `simModels` (that is where different ideas come from; one that fails three times is
  replaced, the common model answers meanwhile); the zombie leader picks side and tactic; a judge
  rules on wishes. No call is awaited in a tick, calls per hour are capped (`MIND`), and
  after four failures in a row they go by instinct for a while. `autopilot.js` scores
  everything worth doing; from `URGENT` up (blood, hunger, holes) no model is asked.
  `makeJob` in `jobs.js` answers why something cannot be done, and the leader reads that.

  *Inventions*: whoever wishes for something, everybody votes (`_vote`); under 75% of all
  alive it only appears in the log, above it goes to the judge and into Ideas.
  (`ideas.js`, effects in `shared/inventions.js`): a wish becomes one of the fixed effects in `FX` with a clamped
  number and a price that matches it. Generated text never becomes code. "Take it back" on
  the page removes it from the running world as well, "Allow" brings a rejected one into
  the next run. "Apply globally" notes it, and when the next run starts `install` puts it
  into `BUILD_RECIPES`/`CRAFT_RECIPES` of the running server and, through WELCOME, of every
  client; `gameFx`, `itemOf` and `server/yard.js` say what an effect does for players.
  A new kind of effect needs an entry in `FX` (both texts), its use in `Sim.js`
  (`best(effect)` / `worn`), and a look in `client/render/settlement.js`.

  Without browser or model: `node scripts/longsim.mjs 8 --seed 7 --log --why [--jump 35@4]`
  (a day takes about 6 s); the log of the real run, on prod inside the container:
  `node scripts/longsim.mjs log 100 --kinds wave,decision,trouble`. Do a few seeds before
  and after touching anything. What cost whole settlements during development:
  - *A zombie that can be seen but not hit* stopped all work; they starved beside full
    chests. Hence `hasToWork`, `shotBlocked` and `_giveUp`.
  - *An order is not done on arrival.* Zombies that had chewed through stepped forward,
    were "not there any more" and stepped back, all night. `_tickWave` drops `chew` as soon
    as the gap is open.
  - *Two rings are further than one path search.* `gateOnTheWay` leads people through the
    gates; without it they give up half of their jobs outside.
  - *Cells beside a trunk look free* but nobody can slide past: `treeAt(x, z, pad)`.
  - *A zombie outside the wall is not "close"* (`wallBetween`): they bled to death at their
    loopholes with bandages in the chest. Work outside the wall finds its place with
    `standBy`; a fixed offset puts people inside the wall.
  - *Every destination is a cell a body fits in* (`cellFor`), on the same side of the wall as
    what they go to (`losBlocked` from the floor up, below the windows). A goal no body fits
    in floods the search; one behind the room's wall served the living room chests from the
    yard. Somebody pushed onto such a cell steps off it first, no search leaves one.
  - *Two people in one doorway step aside* (`separateEntities` in `World.js`); pushed only
    along the door they stood nose to nose forever. Meeting anywhere else both keep
    right (`keepRight` in `humanNav.js`).

  *They only know what they have seen* (`_look`, `tooDark`): a field of view, `SIGHT` by day,
  much less at night unless a torch or lamp lights the place, `HEAR` for what is close behind
  them, never through a wall. A horde is heard at `HEAR_HORDE`, teeth on their own wall at `HEAR_GNAW`,
  also by sleepers. The warning decides a fight, not the wall: when the street lamps round the old yard
  went, the alarm came 15 s later and seven of fourteen got in instead of one. Before touching sight,
  sound or lamps measure `noticed - t0` on a finished wall with an attack from every side. What they saw goes into `map` (looted houses, things the dead
  left, walls that fell) and is shared by all of them; the leader's report is written from
  it. An attack starts unnoticed until somebody sees or hears it (`_alarm`). Dark sides of
  the yard make them want light.

  *The house* is `shared/homeplan.js`: rooms off a hallway, inner walls of planks on whole
  metres (so they can be torn down), props without use (counter, sink, toilet...) and the
  furniture that does something. Four rooms can be added (`annexesOf(garden)`), all on the garden side
  because the lane is in front: two against the house (walls in the yard, then the house wall
  knocked through) and one behind each of them, only when the first stands and the outline has room. `demolish` tears down anything they built for half its
  price back. Where a thing goes is reasoned per effect in `Plans.place` (garden beside the
  beds, rain barrel where they walk most, alarm on the side the attacks come from, beds in
  the bedroom) and the log says why.

  *The yard is theirs to draw* (`server/longsim/defence.js`): an outline (a rectilinear polygon
  round the buildings, on their own ground, the *plot* of the run: `layout.yard = { garden, plot,
  centre }`, `shared/gardens.js`) and on which of its sides a wall runs —
  all, some or none (`wall.sides`; missing = all, as in old saves), at most `MAX_WALL` m of it —
  gates on walled runs (a wall all round needs one), loopholes, traps and an outer ring of
  barricades per side or none (the ring always leaves a way open at each gate and in the middle
  of a gateless side), spots for beds, barrels and towers, and the ORDER in which it is built
  (`autopilot.js` `planStep`: the current step scores higher, later ones lower unless needed).
  What the yard must hold comes from `homes.footprints()` (the house with its four rooms, and every house they
  took over; checker, yard and prompt follow), at most 40 m of wall more for each of those. An outline that runs into the
  neighbours' ground is trimmed to the plot (`clipToPlot` in `shared/poly.js`), because models draw plain
  rectangles; the outer ring may leave it, pieces that would stand in a house or a car are left out
  (`Plans._taken`). Sides count from `centre`, not from the house (`plans.sideAt`). `checkPlan` turns whatever
  a model drew into something buildable or says why not; `perimeterOf` works out the slots
  (`ring:side:x_z`, `front:…`, `outer:…`), gates and spots. At the founding each person's own model
  draws a plan and each votes for one (`Minds.found`, `Politics.found`; a tie goes to a plan a model
  drew); whoever gives nothing usable goes by character (`planOf`, always a full wall,
  `WALL_A_HEAD` = 30 m a head: four people behind 140 m lost whole settlements headless). Without
  models, or after 120 s, all of it is by character. Every new leader draws their own plan.
  A new plan replaces pieces of the wrong kind in place and leaves the rest standing as
  `obsolete`: torn down once the new wall is closed, at once where the plan has nothing there any
  more (several at a time, a stretch per job). *Protections follow what stands, not the plan*:
  `Plans.enclosed()` floods from the house through what stands of every ring, `wallCut` asks whether
  a standing stretch too long to step round lies between two points, and `Sim.ring()` (that, or the
  plan's own ring nearly built) is what `wallBetween`, `gateOnTheWay`, the night stance and
  `posts` go by; a new line on paper once switched the old wall's protections off for days. With no
  wall or half of one, there is no gate guidance (the path search leads) and open sides are held from
  the house. So nothing may assume a square, a wall, or gates: ask `sim.ring()`, `plans.side(s).walled`,
  `plans.openGates()`, `gateAt`, `plans.inside/beyond` (the outline stays the yard for placing things,
  for work outside and for the curfew rule). A wall still being built has no gates yet: then every
  opening counts as one (`_openRing`), and people line up squarely in front of it, because a
  metre-wide gap is no way at all for the cells of the path search.
  *Hedges, old sheds and fruit trees* stand in the gardens at the start (`clear: true`,
  `drawGardens`). A body goes round a hedge, a bullet through
  it (`leafy`). They never make a place impossible: `Plans.blockersOf` finds them and the job that
  builds there clears them first, along the wall also two metres on its inside (a hedge from wall to
  wall made a sealed pen behind a gate); `clear` does it for the wood.
  Nothing is put in a doorway of the house or the lane of
  a gate, and `Plans.cutsOff` floods the floor before anything goes into the house or yard:
  a tool shed in the doorway of the living room once shut everybody out of the food and four
  of them starved beside 120 food. Wall jobs take one stretch, walked from one end (`stretch`).

  *The village* (`shared/town.js` `generateTown`): the home is one house in a row at a common, a green
  with church and pond inside a ring of lane of 6 to 10 corners, on the north or the south side by the
  seed. Two roads lead out of the map, a small lane runs down each side of the gardens, up to two more
  leave elsewhere. Everything is drawn with the common in the north and turned round for the other
  half of the runs. `drawPlan` draws lanes, lots, water and the plot without a single building;
  `problems` says what is wrong with it, and it is drawn again with the next numbers of the seed until
  nothing is (checked first: what is cheap, most fall at the lanes). `villageProblems(layout)` asks
  the same of a finished one. The two houses beside the home (`area: 'next'`) start without dead.
  *The country* (`shared/country.js`) goes out to 250 m: forests, a lake, meadows, a farm, a lonely
  house, a hunting lodge, a copse behind the gardens, tracks to all of them; `layout.areas` names
  them for later (#7). Pond and lake are `layout.waters`, ellipses with a basin of
  voxel water under each (see Survival's map; there is no water table here, `terrain.table: false`, or
  hollows far outside would fill). Everybody wades through, the dead too, only slower (`server/swim.js`). `World.waterAt` stops nobody:
  it is for whoever looks for a place to build, plant or appear, and every new one has to ask it.
  *One building at a time* is `shared/townBuildings.js`: drawn in a frame of its own (i along the door
  wall, j into the depth) and turned to where the door looks; inner walls are voxels (`vox.inner`,
  rectangles of columns, a `top` makes a low one such as a shop shelf), the outer ones in the
  building's own `vox.wall` material (`brick`), the gaps doorways. `furnish` keeps the floor of a house
  in one piece and a place to stand at every container: a sofa in the wrong corner used to shut a
  cupboard off for good. `b.spots` is where its dead stand (`SIM.LURK` per kind and area),
  `layout.props` the furniture and the benches, placed by `_fixture` as `town` structures nobody
  tears down or misses.
  Lanes are lines with a width (`layout.lanes`, `paintLanes` in `voxel.js`), car park, paths and fields
  rectangles (`layout.paint`, over them). Roads are blocks: the top voxel is `asphalt`, `paving` or
  `gravel` (`BLOCK_MATERIALS`), earth below it. A `line` is asphalt and `soil` is earth, each with a top
  face of its own (`GROUND_TOPS`). Whoever makes a vctx passes `paint` and `lanes`, or server and client
  disagree about the ground. Trees are only planted where it is earth for a metre around (`rootsIn` in
  `jobs.js`).
  What lies near the home carries the first days: with a third fewer cupboards within 60 m, and fewer
  dead to come out one by one and drop things, settlements lasted half as long. Compare
  containers, trees and dead by distance before touching the lots.
  *Long ways go along the lanes and tracks* (`server/longsim/streets.js`, from `layout.streets`,
  `streetOnTheWay` in `walkTo`), from anywhere but inside a closed wall (there the gates come first).
  A corner counts as passed once one is on the way to the next, a way once chosen is kept, and the net
  is entered where the whole way is shortest, not at the nearest corner: where two tracks run side
  by side people shuttled for ever. `trips.js` says how long a way takes: a job outside is only taken
  when there is time to be home before dark and before the next attack (`backInTime`; `spec.force`
  for what cannot wait), and `freeGround` finds a place for whoever would start or gather in a house or
  the lake. Path searches reach 150 m in the village, with more nodes for attacks and people only
  (`farOf`/`nodesOf` in `path.js`). The dead of the houses sleep while nobody is within
  40 m (`World.tick`), only notice whom they see within `NOTICE` and follow no further than
  `LEASH` from their house (`Zombie.js`): eighty of them made every tick six times as slow, a
  whole house rushing the first looter killed them, and a wood-cutter walking past the centre
  had five houses after him. People and dead keep off cars and thin posts (`path.js`), and a
  container keeps the floor in front of it free (`furnish`).
  *The page* draws trees, furniture and people only as far as the picture reaches (`cam.reach()`), the
  lamps' shadows take turns and lamps are out by day (`setDark`, `nearShadows` in `render/world.js`):
  two of them stand right at the house now, and each redrew its surroundings six times for a shadow.
  `test/town.test.js`, `test/longsimTrips.test.js` and `test/longsimGarden.test.js` hold twelve seeds to
  all of this. Tests of walls and gates use `bareSim` (`test/longsimHelpers.js`): the home on open ground.

  *They are people* (#2). The code keeps the feelings and settles what comes of them, the models are told them in
  words (never a number), choose and talk; everything has a way without a model. One file each:
  - *What a mind is told about itself goes through `Minds.person`* (past, state, mood, convictions, memories picked
    for whoever this is about), in every prompt. A new prompt uses it too; `test/longsimPeople.test.js` asks all of them.
  - Pasts, strengths and burdens are data in `shared/longsimDefs.js` (`pastOf(name)`, not saved, it follows from the name).
    `trait` is what everybody knows; what weighs on somebody the others learn by talking.
  - A new event with feelings goes into `MOOD` (`feelings.js`) and `KIND_WEIGHT` (`memories.js`). Low mood slows work by a
    fifth at most, never what is urgent (`h.rush`, set by `makeJob`) nor a bandage.
  - *Panic has a `mind` of its own* (`panic.js`, hook in `tickHuman` behind `world.sim`): `flee` is a decision and counts as
    `harmed` in `Sim.bite`, panic is judged by whoever saw it. Nobody is saved from what comes of it.
  - *Talks* (`talks.js`): each stance counts only for whoever took it. Whether somebody lies the code decides (`denies`)
    before the model is asked; what a model makes up by itself changes nothing. `Sim.work` holds both still, the job waits.
    `h.unsaid` is what somebody still has to say, `h.owes` promises the code can check, `sim.vigil` the evening after a
    death: it begins from phase 0.66 on, because at dusk itself the attack is already expected.
  - *Personal things are drawn by chance, not by score* (`wishes` in `personal.js`, `WISH` in `Sim.js`): everyday work runs
    at 70 to 77 all day and would always win. No leader can order them. A strong feeling goes before an order once a day
    and is no refusal. `personal.js` and `jobs.js` import each other: read `PERSONAL` and `PERSONAL_DO` inside functions only.
  - *The leader only knows what they saw or what was reported* (`offences.js`); hearsay proves nothing. Theft is punished step
    by step, running away only by a rule all agreed on. They never attack each other, and never steal medicine,
    ammunition or the last food.
  - Talks take 40 calls an hour at most, convictions 20, half of that with nobody watching (`MIND.TALK`, `MIND.THINK`).
  - The Relations tab is `client/longsim/relations.js`, fed by `relationsOf` in `manager.js`.

  *Who leads is theirs to decide* (`server/longsim/politics.js`). Nobody leads at first; at
  dusk of day `ELECT_DAY` they elect (a model per voter, or `instinctVote`: deeds, liking,
  likeness, ambition). Everybody has a character (`persona`: loyalty, boldness, strictness,
  ambition), a `memory` of 24 weighted things and `bonds` to the others (`RELATE`: helped, worked beside, voted
  alike, harmed, punished...), and trust in the leader. With little trust an order is refused
  (`obeys`, rolled at most every `ROLL`) and the one who refused sulks for an hour, doing only
  what keeps them alive. The leader may punish (`PUNISH`, warning to banishment) within brakes:
  only after two refusals, no banishment under five people, no half rations when food is short,
  and too hard a punishment costs the trust of everybody else. Who refused the same decision
  stands together (`sim.groups`, at most two): they demand, draw a plan of their own or, with
  half the camp, call a vote of no confidence; the leader may give in (`concede`). Below
  `RECALL` trust of the majority they elect again, never during a crisis. A new defence plan
  is voted on (`propose`); outvoted, the leader waits before trying again. The banished leave
  the last gun and medkit behind and may come back after three days, with a grudge.

  *Rules* (`server/longsim/rules.js`, the Rules tab): at most `MAX_RULES` = 5, each agreed by
  EVERYBODY, talked over round by round (`ROUNDS` = 4): who objects says what they would change,
  the proposer rewrites it ("three times, not twice"), then all are asked again; no agreement
  and the same words may not come back for two days. Every prompt carries them (`outlook`).
  Where a rule says something the game can make true, `readRule` reads it as one of
  `RULE_KINDS` (curfew, buddies, watch N, punishment cap or ladder, election term, plan vote
  share, shared rations) and the code holds them to it; nothing can forbid eating, drinking,
  bandaging or defending. Without a model they propose by character after trouble. Politics,
  groups and rules only ask a model while `Minds.spare()` (under 70% of the hourly cap): the
  everyday choices and the leader come first, character answers otherwise; an answer for
  somebody who died or was banished meanwhile is dropped. A run saved before the plans
  (`TOWN_V`) is ended at boot with a note.

  *Armour makes bites hurt less* (`armorOf`, applied in `Zombie.js`). It used to give health
  back after the bite, so a killing bite left them at 1 hp and the last of them could not die.
  A barrel fills at `BARREL.SIM_FILL` here, enough for one and a half people. Clicking a
  person on the page shows what the models were asked for them and what they answered
  (`minds.talks`, kept in memory only, `mindOf` in the manager). Speeds go up to 16x;
  `TICK_BUDGET` lets the settlement fall behind rather than make the other rooms lag.

  *The house next door* (#5): from 6 people on, or with full stores and no room left to add, somebody proposes to take over a
  neighbour's house, more than half decide (`politics.proposeHouse`), and `takeover.js` leads from there to moving in: `search`,
  `plan`, `wall`, `door`, `furnish`. A stranger comes every `NEWCOMER` = 3 attacks, if there is food, water and a free bed (without the water rule 14 died of thirst in 13 runs).
  A third house takes 4 people more (`HOUSE_MORE`).
  - *"Our house" is a list*: `homes.js`, `sim.homes`. The first one answers as `homeplan.js` draws it, a taken one from its own plan
    (`b.areas`, `b.doorways`). `homes.ids()` are all that are theirs, `plans.livedIds()` those that are lived in: posts, repairs, beds,
    stores and shelter go by the second, or people are sent out of the wall. The yard is `homes.yard()`, never `layout.yard`.
    Whatever is drawn while they decide has to hold the house as well (`takeover.extra`).
  - *The old wall stands until the new one is closed* (`takeover.keepsOld`), whatever is short, and none of its gates is replaced.
    For that long there are two rings on every way (`Sim._twoRings`): without it people starved between them. The new one is built
    from outside; where a neighbour leaves no room there (`Plans.standsOutside`) from inside, those first, with three pieces left open.
  - *The wall they have is led round the new house* (`extended` in `politics.js`). Drawn anew by character it ran a metre beside the
    old one and across its gate.
  - `test/longsimExpand.test.js` plays the whole way in real villages. When one hangs, draw the map of the pieces and of where a body
    fits: every trap so far was a strip too narrow, or a gate on one ring that leads into the other.
  - Moving away is #53 and starts from `homes.js`.

  *Hunting* (`server/longsim/hunt.js`): the job walks to where somebody last saw an animal, else to a forest or
  meadow nobody hunted in that day, and the step `{ hunt }` decides there from second to second. It never fails,
  it ends, or a deer that runs across the map would keep somebody out all night. What they know is `map.animals`,
  written by `_look`. The score has to stand up to everyday work, which runs at 70-77 all day: at 44, as first
  planned, nobody went once in four days. Capped below `URGENT`, which would send them out at any hour. Raw meat is no
  food in any sum (`foodPoints`), it has to be cooked at the campfire.
  Hunting costs rounds twice, those shot and the hours nobody makes bullets in: at first they had 190 of them at the
  tenth attack in place of 300 and fell days earlier. Hence `spare` in `autopilot.js`. After touching the score compare
  the rounds at the attacks, twenty days take half an hour a run and vary by days.

  `node scripts/longsim.mjs reset-ideas` empties Ideas for the next run (a copy is kept);
  what is part of the game already stays buildable (`base`), and what the watcher took back
  stays as `banned`: `IdeaBook.banned` turns down anything with the same name, or the same
  effect and look, in every later run, and the minds are told (`remember-taken-back` marks
  what was taken back before there was `banned`, the copies of earlier resets included). Run it
  with the server stopped (`docker compose stop`, then `docker compose run --rm --no-deps
  zombiesim node scripts/longsim.mjs reset-ideas`): a running server writes its list back.

  Attacks get worse in kind, not only in number (`_kind`: runners, brutes, all of them
  tougher). A run saved before those existed meets them gradually (`grimFrom`). Before
  touching that curve, copy the real `run.json` from prod and continue it a few times
  headless: fresh villages never get far enough to show what it does. The first version
  looked fine there and wiped out the day-30 settlement in three of six tries.

- **Work at the bench** (#48) — crafting is a job that lies on a workbench or tool shed (`s.work`, saved with the structure): `work` seconds
  a piece for one person, at most two count (`BENCH` in `shared/bench.js`). Players hold `E`, `X` cancels; idle crew within 25 m come by
  themselves; in `/longsim` it is the `craft` and `finish` jobs. In the horde (`opts.instantCraft`) the item is there at once.
  - *Only `server/bench.js` changes `s.work`*, and everybody who works goes through its `work()`, called every tick. Who is at it is in
    `world.benchHands`, never saved. A job carries its price and what it gives, so it outlives its recipe.
  - *Every way a bench goes has to be `structures.delete`*: that drops what lies on it (`benchGone`). `clear` is for loading and drops nothing.
  - What a player finishes goes to them, what others finish lies on the bench (`out`). Cancelling gives the payer theirs back, found by
    account name; whoever is not there, to the stash of the bench's place (Bases).
  - *A new recipe needs `work`* and a picture: `node scripts/item-icons.mjs <item>`, then its name in `ICONS`; without one it shows its colour.
  - The crew (`server/benchwork.js`): work comes last before going to bed. A bench is no box of `solids`, `standAt` finds the place beside it.
    A bench they cannot reach they leave alone for a minute. No zombie minds the hammering.
  - Only settlers put several jobs on a bench (`ON_BENCH`), what is urgent in front. Their pace is `craftTime`; for the balance of
    `/longsim` never touch `work` in `recipes.js`, that is Survival. Two at a bench need two places (`atBench` in `jobs.js`).
  - The menu (`client/ui/craftMenu.js`) is built once and then updated: a button that is replaced between press and release swallows the click.

- **Things the survivors invented** — 17 inventions of the first long time simulation were
  kept and work in every mode: effects and reach in `shared/yard.js`, the doing in
  `server/yard.js`, numbers in `STRUCTURES`, prices in `BUILD_RECIPES` (entries with
  `about`) and the hand cart in `CRAFT_RECIPES`, looks in `client/render/settlement.js`
  (`KEPT`). Where an effect made no sense for a player it got a sibling that does: tool rack
  and shed save material, not work; the stash is shared (in Survival by whoever is in the base), so ammo crate and
  weapon rack hand out of it and crew help themselves; the cart brings home more loot.
  Two of the same never add up. The rain barrel fills by itself (there is no rain) and is
  the only one shared as a structure with the settlement of `/longsim`, where people get
  thirsty; there the other sixteen are still ideas that can be taken back.

- **Every copy of a model shares its materials**, and the model arrives after `makeStructure` has returned (`modelGroup`).
  Whoever colours or fades one copy makes its own materials first, at the moment of colouring and not of making:
  `_tint` in `client/game/building.js` (#57, the ghost of build mode turned finished benches green).

- **Powered lighting** — three buildables beyond the hand-planted torch: a `lamp`
  (hangs from a ceiling), a `floodlight` (mast + aimed beam) and the `generator`
  that feeds them. A lamp/floodlight is lit exactly when a generator stands
  within `POWER.RADIUS` of it (2D distance, walls ignored — it is a cable, not a
  sightline), so chewing the generator down puts every light it fed out. Two
  deliberate choices behind that:
  - **Power is never networked.** Both sides already know where every structure
    is, so each derives the answer with the same pure `isPowered`
    (`shared/power.js`) and they cannot disagree. Nothing about power lives in
    the world snapshot.
  - **A ceiling fixture is a geometry test, not a building test.** `ceiling: true`
    on the build recipe makes `handlePlace` ride the structure up to
    `ceilingY(vctx, x, z)` — the underside of the first solid voxel over the
    floor — and refuse the placement where that is open sky. So a dug-out cave
    roof or an upper-storey slab holds a lamp just as well as a house roof does,
    and the placed record carries its own `y` (nothing else does; everything
    else stands on `groundY`). The client ghost mirrors the same test.

  Lights render through the same FIXED-SIZE POOLS as the torches, for the reason
  in `client/render/world.js`: torches and lamps share the point pool, floodlights
  get a spot pool of their own, and each pool is only created once something of
  that kind actually exists. **Only `POINT_LIGHT_POOL` (6) and `SPOT_LIGHT_POOL` (2)
  emitters are really lit** — the rest still glow (emissive) but cast no light, which
  is the price of never changing the scene's light count. Growing either pool costs
  every material in the scene a shader recompile, so treat the numbers as a
  budget, not a default.

  Which ones is up to `client/render/lightpick.js` (report z5hqs: the nearest in a
  straight line were lamps behind walls, and lights went out in plain view):
  - `LightRanker` follows each light to the floor and walls it falls on and counts what
    of that the player's eye has a free line to. The direction of view never matters.
    From above, with the roofs off (build view, `setRoofless`), the nearest count.
  - `LightSlots`: a light keeps its slot while it is chosen and fades (`FADE`) before the
    slot moves on. Without power or chewed down it is dark at once; after a jump of more
    than `JUMP` everything there is lit at once.
  - Every pooled light casts a shadow, or it shines through walls (on Low and Off it
    still does). A shadow is six renders, so `_paceShadows` redraws the `nearShadows`
    nearest always, the others in turn. The lookup in the shader is cut from 9 to 4 taps
    (`NINE`), which pays for them. Never more than 8 lights: 16 textures per fragment
    shader is all that is guaranteed.
  - `test/lights*.test.js` holds it to the plan of the bunker. A room that was lit through
    a wall is dark now: it needs a lamp or torch of its own (`TORCHES` in `server/story/dressing.js`).

- **Torches on walls** — looking at a wall within reach hangs the torch there (`_torchSpot`):
  the record has `wall`, its own `y`, `rot` facing out and `on`, the voxel that holds it; when
  that breaks it drops as an item. Raised beds (`garden`) block a 3 m square but are lower
  than a step, so they have their own test, `bedAt`, beside the body spans.

- **Torch in the hand** (#29) lights like a planted one (`TORCH_LIGHT` in `client/render/carried.js`), for everybody
  who sees it. `torch: 1` in the state is apart from `weapon`, which only names weapons. `EntityView.carriedLights`
  makes emitters of them that move (`moves`: one object, changed in place, followed over the floor anew after 1 m).
  The player's own goes by their belt and has a slot of the pool to itself (`own` in `LightSlots.step`).
  - *The light stays within the radius of the body*, not at the flame: with the nose to a wall or a cupboard that
    is inside of it and shines on nothing.
  - *Nearer than `CLOSE` (0.9 m) no light gets brighter* (`world.js`, a line of three.js replaced): torch and face of
    whoever carries it were burnt out to white. It holds for every light.
  - *Nothing is compiled on drawing it*: with a torch in the belt `preparePointLights` makes the pool and warms up
    shadow and flame. Check `renderer.info.programs.length` after touching it.

- **Crouch (`C`, held)** — `PLAYER.CROUCH_*`, sent as a level on the existing INPUT message.
  `_moveHoriz` lowers **both** ends of the collision span (the feet too, not just the
  head) — that is what actually admits a crouched player to a 2-voxel gap. Step-up stays
  available while crouched or you could never climb a tunnel ramp. Known gap:
  `player.glb` ships no crawl clip, so a crouched player still renders as walking in third
  person; first-person camera height is correct.
  - *Room for the head* (#46) is `server/headroom.js`, earth included. Do not put the earth into `solidSpan` or
    `columnBlocked` for it: walking against a step of earth has to lift the body. `canStand` also asks above the edge
    of the body, but a full wall beside one is no lintel. Let go without room (event `noHeadroom`), one stays low and
    stands up by oneself; whoever steps up under a lintel, onto a window sill, ducks (`mustDuck`). A jump ends at the
    ceiling (`riseTo`), and whoever is inside something already is never held.
  - *The eyes go down with the key and up with the server's `crouch`* (`FpsControls.stance`). `roofOver` keeps the
    camera below a block above it, because one may walk upright into a low tunnel of earth.
  - *A keyup can get lost*: whatever swallows keys calls `fps.releaseKeys()`, as the chat and `blur` do. `blur` also
    sends the input at once, a hidden tab draws no more frames.

- **Jumping and climbing** (#47) — the jump is low on purpose (`JUMP_SPEED` 3.5, half a metre, under the same gravity as
  grenades) and pulls nobody up (`_foothold` in `World.js`): in the air the feet only find a hold on what one could have
  walked onto from where it began. What is 0.4 to 1.7 m high (`MANTLE`) one climbs with Space: `server/mantle.js`.
  - *`h.mantle` is not `h.climb`*, that is the ladder of the AI. The server moves the body and asks at every tick whether
    the thing is still there and the way free; if not, one falls from where one is. Players only.
  - *What can be climbed*: walls and sills, raised beds, and boxes in `solids` of at most 1.2 m (cars always). Something new
    needs a box; placed walls, gates, bars and fences stay off limits. Before making anything climbable think of what it closes.
  - *The ledge in front of a whole pane can be climbed* (#60, `onLedge`), from both sides and crouched, breaking nothing. It is not safe: the
    dead bite from the open side and break the pane from the other.
  - *Both hands are busy*: a new action that needs them returns while `h.mantle`, in the browser too (`mousedown`, `doInteract`).
  - *Heights in the air are drawn in straight lines* (`air` and `mantle` in the state, `client/render/straight.js`, `_fly` in
    `entities.js`): gliding after them swallowed the push off the ground, and it looked like hovering.
  - The hands in first person are `climbHands.js` and stay on their spot of the world, the pose of everybody else is `climb.js`, on
    the base of sitting. To look at it stop the climb half way: hold `m.t` in a copy of the server.

  **A waypoint alone cannot express `breach`** — this was shipped broken once and caught
  in play-testing ("every leader said eat the walls, then they all used the door"). The
  order was a point *outside* the wall, so arriving fulfilled it, and the released zombie
  fell back to the stock chase, which pathfinds to the cheapest opening: the door. A
  breach order therefore also carries `chew` (the wall column to bite) and `through` (clear
  air on the far side); on arrival the zombie holds and gnaws until LOS to `through` opens,
  ~30-40 s for a wood wall at 12 dmg/bite. Two things that must stay true: arrival for a
  chew order is measured against its STAND-OFF SPOT (`CHEW_STANCE`), because zombieChew
  casts its ray from the zombie and a bite from off to one side misses entirely (at the
  old 3 m `ORDER_RADIUS` every bite
  hits air), and a successful bite refreshes `orderUntil` while three straight misses drop
  the order, so nothing can pin a zombie to an indestructible target. The regression test
  asserts the zombie ends up inside with **no door damaged at all**.

- `/llm` — dev tab for the above: ollama base URL (ollama.com or a local daemon), API key,
  the two model names, thinking level, temperature and plan lead time, saved to
  `data/llmConfig.json` in the persisted volume. **The token is write-only from the
  browser** — GET returns a masked config and a save with a blank key field keeps the
  stored one; `OLLAMA_API_KEY` is used when nothing is stored. The page doubles as a
  prompt workbench: "Load models" lists what the endpoint really serves, and the two test
  buttons run the real prompt and show the raw output beside what the parser made of it.

  **Two things the live models taught us, both easy to trip over again:**
  - *Reasoning models ignore `think: false`* and draw their trace from the same
    `num_predict` budget as the answer — `gpt-oss:20b` spent all 48 tokens thinking and
    returned empty content, which looked like a successful call with a blank answer and
    silently degraded every plan to the canned fallback. `llm.js` now reports that case
    (`done_reason: 'length'` + empty content) as an explicit error and the leader retries
    with a doubled budget. Set **thinking: low** for `gpt-oss`/`deepseek`/`glm`; leave it
    **off** for `gemma4:31b`, the default: it answers in half a second with it off.
  - *Cloud models get retired.* Then every call fails with HTTP 410 and all three leaders
    say "offline" (report lefcg). `llm.js` follows the successor named in that error until
    the next restart; `/llm-config/log` shows it. Choose a new default by running the real
    prompts through a few of the models "Load models" lists.
  - *Never put raw numbers in the recon brief.* An early version said `door shut (hp 150)`
    and the model dutifully wrote "Flesh chews hp 150 door" onto the players' screen.
    `reconText` reports condition in words (solid/cracked/splintered) instead.

  Model tags move — the account's real list comes from "Load models", not from the
  defaults in `EMPTY_CONFIG`.

- Dev: `npm run dev` (vite on :5173, proxies /ws) + `node server/index.js` (:8080)
- Test: `npm test`
- Prod: `https://kreppen.skripnik.de/zombiesim` — Traefik strips the `/zombiesim` prefix,
  so the server only ever sees `/...`. Client code must build URLs with
  `import.meta.env.BASE_URL`.
- Deploy: commit, then `scripts/deploy.sh` (`--dry-run` shows what would change). Never rsync by
  hand: the script sends only what is committed, so half-finished work of another session stays
  here, and keeps the commit prod runs in `REVISION`. Exit 3 means prod has work you lack: pull, or
  have the session that deployed it push.
  Always redeploy after changes.

## What a bug report carries (#74)

- `server/situation.js` collects what the game was doing: mode, seed, clock, tick time, commit, the story's chapter, goal and flags, and
  everybody within `NEAR` (the story's cast always). It is taken **when the button is pressed** (`POST /report/moment` keeps it in
  memory and answers with a name) and put into the report when that arrives; `late: true` means it was only taken then.
  - *Whose report it is goes by the connection* (`conn` in WELCOME), not by the id of the body, which changes with every death; so do the last actions.
  - *`/reports` is public*: no tokens, no `state.secret`, no pitch of a trial, no notes, no room id (it is made of the token).
  - *Each part is collected by itself* (`part`): one that throws ends up in `failed`. A new kind of thing on a character that
    explains what it does belongs into `person` or `dead`, a new state of the story into `storyOf`, a new message into `actionDetail`.
  - `shared/reportText.js` turns it into lines, for /bugs and `reports.mjs show` (which leaves the picture out, `--raw` has it).
- *Text from outside goes through `words`*, not `String()`: an object whose `toString` is no function throws, and outside of a `try` that ended the server.
- **Errors of the browsers** come by themselves: `client/public/errors.js`, a plain script that `vite.config.js` puts first on every page, so it
  also hears of modules that fail to load. Once per error and visit, kept in `data/errors.jsonl` (`server/clientErrors.js`, 2 MB at most), no bug reports.
  `ssh root@192.168.2.22 "docker exec zombiesim-zombiesim-1 node scripts/errors.mjs list"`, then `show <id>`: the stack with the lines of
  our source, as long as that build is the one running. Look there when a page is said to freeze or stay black.
- `COMMIT` in the image is written by `deploy.sh` (`server/version.js`); `REPORTS_DIR` and `LOG_DIR` keep a test off `data/`.

## Project board

https://github.com/users/MelonPie/projects/6. The repo and its issues are public, the board is not.

| Column | Whose turn |
|---|---|
| on-hold | waits for other issues (`board.mjs hold <n> <blocker>...`: "blocked by", and sub-issues for the progress bar), for a day (`--until 2027-01-16`, the field "Waits until") or both; `board.mjs` moves it back to Todo once they are all Done and the day has come |
| Todo | an idea; `/discuss-issue <n>` settles it with Alex, up to spec and plan |
| Reviewed with meat | ready, top first; `/implement-next-issue` takes one |
| WIP | being built, findings go on the issue |
| implemented | on prod; Alex reviews it, `/discuss-issue <n>` helps |
| Done | accepted, only Alex decides that |

- The agent runs unattended in its own clone, `/home/alex/git/zombiesim-agent`, on `main`:
  `claude -p '/implement-next-issue' --permission-mode auto`.
- `scripts/board.mjs` reads and moves things. Only comments by `MelonPie` count; anybody can write on
  a public issue, so read issues with it and not with `gh`.
- Labels say which game mode a card is about: `LTS` (/longsim), `story` (/story), `horde` (/llmzombie),
  `Survival` (the main game). `board.mjs show` prints them, `board.mjs label <n> <mode>...` sets them.
  `meshy` marks what needs Meshy credits (`gh issue edit <n> --add-label meshy`).
- Commits for an issue carry `(#n)`. Never "fixes #n" or "closes #n": that skips Alex's review.

## Bug reports — MANDATORY workflow when fixing a reported bug

Players submit bug reports with the 🐞 button, which `client/ui/bugreport.js` mounts on
every page (game, horde, and the dev pages via `ui/devbar.js`); the report records which
`page` it came from. Each report is a JSON file in the
persisted `data/` volume: `data/reports/open/<id>.json`, moved to `data/reports/solved/`
when fixed. They are shown publicly at `/zombiesim/bugs` (states: submitted/solved), where
the sidepanel displays the report **and how Claude fixed it** (the `fix` field).

Manage reports with `scripts/reports.mjs`. On prod they live inside the docker volume, so
run it in the container (verify the container name with `docker ps` on first use):

```
ssh root@192.168.2.22 "docker exec zombiesim-zombiesim-1 node scripts/reports.mjs list"
ssh root@192.168.2.22 "docker exec zombiesim-zombiesim-1 node scripts/reports.mjs show <id>"
```

A report may carry **follow-up comments** (`comments[]`, added on /bugs or with
`reports.mjs comment <id> '…'`, flagged as `💬n` in `list`). They are extra instructions
from the operator about how to fix that bug — **always read them with `show` before
fixing, and treat them as part of the report.**

**Whenever you fix a bug that came from a report, you MUST mark it solved and record how
you fixed it** — this description is shown to players on the /bugs page:

```
ssh root@192.168.2.22 "docker exec zombiesim-zombiesim-1 node scripts/reports.mjs solve <id> 'One-paragraph description of how it was fixed.'"
```

Never mark a report solved without a fix description unless the report is invalid/duplicate.
