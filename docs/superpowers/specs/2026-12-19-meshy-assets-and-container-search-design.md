# Meshy asset set + container searching: design

Status: approved, built and deployed on 2026-12-19.

## Intent

Make ZombieSim look and feel like a semi-realistic survival game in the vein of
7 Days to Die, using the matching asset set generated in Meshy: 2 survivors,
8 zombies, 5 containers, workbench, garden planter, 6 weapons, plus a toolbox
made in the same style. Searching a container should be a real action with a
visible result, not an instant pickup followed by a see-through prop.

## Goals

- All 24 models are what players see by default.
- A horde is a visible mix of all 8 zombies.
- Every character idles, walks, runs, attacks and dies. Zombies also crawl.
- Doors, lids and drawers move when a container is searched, and stay open.
- Two ways to search, chosen in Settings: loot window (default) or quick search.

## Non-goals

- Detailed container interiors, or loot shown as objects inside them.
- Refilling containers, or putting items into them.
- Equippable vest and backpack (planned for later by the owner).
- Moving containers against walls. They keep today's positions.
- A character picker for players.

## What must not go wrong

- No see-through containers anywhere.
- No noticeably slower start or lower frame rate with a full horde (~90).
- No duplicated loot when two players open the same container.
- Existing saves still load; containers already looted stay empty.

## Approaches

### Animating the characters

1. **Rig in Meshy on the Mixamo skeleton, reuse the game's existing Mixamo
   zombie clips (picked).** The project already has shamble, lunge, bite, crawl
   and death clips. Meshy's own library has one zombie clip and no plain forward
   crawl. Risk: the rest poses may differ, so the first zombie is a test before
   the other nine are paid for.
2. Meshy's animation library for everything. Simple, but the zombies would move
   like people and could not crawl properly. Used for survivors, who need human
   clips, and as the zombie fallback if the test fails.
3. Rig by hand through Mixamo's website. Free, but manual work per character.

### Opening the containers

1. **Cut the finished models along the door, lid or drawer line with a script
   (picked).** The models are hollow boxes with flat fronts, so this works, costs
   no credits and keeps the textures. Cut edges are capped and a plain dark
   interior is added.
2. Meshy's part splitter. 10 credits each, meant for 3D printing, and it does
   not guarantee that the split follows the door.
3. Separate "open" models. They would not line up with the closed ones.

### Where the loot lives

1. **On the server (picked).** It rolls the contents once, when a search
   finishes, and decides every take.
2. On the client. Less code, but players could cheat or duplicate loot.

## Design

### Models

- A repeatable script, `scripts/import-meshy.mjs`, reads raw downloads from
  `source/meshy/` (ignored by git) and writes the game files. It turns each model
  to face the right way, scales it to real size, cuts the triangle count and
  shrinks the textures.
- Targets: characters about 10,000 triangles, props and weapons 2,000 to 5,000;
  each prop under 512 KB. The raw files are 31 to 71 MB.
- Files follow the existing `<key>_<name>.glb` rule, so `/debug` still lists
  them and the old models remain selectable there. Credits get a Meshy entry.
- The built-in default for each element becomes the new model. Only models in
  use are downloaded at startup, so the replaced ones stop costing load time.
- The chest is the game's `crate`; the AR15 is its `rifle`; the rocket launcher
  is its `rpg`.

### Characters

- Zombies choose one of 8 looks from their entity id, so every player sees the
  same zombie. NPC survivors choose male or female the same way; players choose
  by player name, so a player keeps their look after respawning.
- A `/debug` model override still wins and applies to the whole element. The live
  server has saved overrides for the zombie, pistol, rifle, bat, locker and crate
  that would hide the new models. They are backed up, then cleared at deploy,
  along with the animation choices tied to the old characters. The saved
  movement speeds and the pickaxe choice stay.
- Deaths keep using the body's own rig, as today.

### Weapons

- The five existing weapons swap models, with new hand positions. They keep the
  existing recoil, swing and reload motion. The grenade model has its own pin,
  so the added one is dropped for it.
- New **combat knife**: faster but weaker than the bat. Damage 20, cooldown
  0.4 s, range 1.5 m, block damage 4. Crafted from 3 metal and 1 cloth, and a
  rare find in drawers and lockers.

### Garden

The planter replaces the brown box, scaled to fill the 3 x 3 m plot (several
side by side if one would stretch). Its modelled vegetables are removed, so the
strawberry growth stages stay readable.

### Searching

| Step | Loot window | Quick search |
|---|---|---|
| Hold E for 1.5 s | progress ring | progress ring |
| Finished | container opens, window lists contents | container opens, everything goes to you |
| Take | click an item, or "Take all" (E) | not needed |
| Leftovers | stay for anyone | none |

- The server times the search. Letting go of E, walking out of range or dying
  cancels it.
- A container already opened with items left opens its window at once, with no
  second search. An empty one shows no prompt and stays open.
- Two players can look at once. Both windows update live, and the first take
  wins. Walking away or pressing Escape closes the window.
- Items go to your own inventory, as now.
- The search mode is stored per browser, like the other settings.

### Opening animation

| Container | Motion |
|---|---|
| Fridge, locker | one door swings |
| Cupboard | two doors swing |
| Drawer | two drawers slide out, at different lengths |
| Chest, toolbox | lid tips back |

Each takes about half a second. Someone who joins later sees it already open.
Containers turn to face the middle of the room, so doors do not open into walls.

### Saves and network

Each container stores `searched` and its remaining `items`. An old `looted: true`
loads as searched and empty. Everyone receives only searched and empty flags;
the contents go only to players who have that container open.

## Cost

| Item | Credits |
|---|---|
| Toolbox (done) | 39 |
| Shrink 9 characters | 45 |
| Rig check and rig, 10 characters | 60 |
| Survivor idle, attack, death | 18 |
| **Remaining to spend** | **123** |
| If the zombie clip test fails, at most | +96 |

Every other step is free. The worst case from here is 219 credits of the 617
left, inside the 225 already discussed (the toolbox was extra).

## Testing

- Server tests: search timing and cancelling, range, take and take-all, two
  players racing for one item, leftovers, old and new saves, quick search.
- Model tests: size limits, names, credits, required clips on each character,
  and a movable part on each container.
- In a real browser: every model in `/debug`, each container opening, both
  search modes, a full horde's frame rate against today's, and late joining.
- Then deploy as usual and check the live site.

## Order of work

1. Import script, then props and weapons.
2. One zombie from start to finish, as the animation test.
3. The other nine characters, and the mixed horde.
4. Server-side searching, then the window, quick search and animations.
5. Browser checks, then deploy.

## Left to the builder

Window styling (match the existing inventory), exact cut positions, hand
positions, sounds, and the dark interior's look.
