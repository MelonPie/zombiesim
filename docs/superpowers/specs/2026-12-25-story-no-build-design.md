# Story: no build mode (#64)

## Why
Alex: "story mode should have no build mode", "it doesn't fit the story, remove the useless materials too".
Only `/story`. Every other mode stays exactly as it is.

## What there is today (read in the code)
- `B` opens build mode everywhere, the server takes `C2S.PLACE` in every mode.
- The story has no workbench of its own. Crafting there needs one that was built, so it goes with build mode.
- What the player builds is not saved: `StoryRunner.restore()` clears the structures after a death and on loading.
- The pilot of `test/story.play.test.js` never builds and reaches all three endings.
- Hunger is off in the story, so food does nothing. Raw meat needs a campfire, which can only be built.

## What changes
1. **No build mode.** `B` does nothing. Banner, build menu, tower popup and "B build" go from `client/story.html`.
   The server refuses `PLACE` and `CRAFT` in a story room. Planting a torch from the hand (`PLACE_TORCH`) still works,
   though without crafting the player will hardly ever own one.
2. **No materials.** "Useless" is one rule: every item of the category `material` in `shared/items.js` (wood, metal, cloth,
   plastic, electronics, nails, food, raw meat, glass, hide). In the story:
   - a new game starts without wood and nails;
   - the dead drop nothing (their list holds nothing else);
   - a carcass cannot be cut up: no prompt, and the server refuses. Deer and rabbits stay as scenery;
   - saves from before lose their materials from belt, bag and stash on loading. Everything else is kept.
3. **Containers.** Each is rolled once when the story is loaded, with the same tables and odds as today, and the materials
   are thrown away. With nothing left it is plain furniture: shut, solid, no prompt, and the server refuses a
   search. The others open as today and always hold something.
   - The dice come from a number kept in the save, so the same containers open after a reload. An old save gets one.
   - What is in them must not reach the browser before they are open. That a container is empty may.
4. **Miriam** (`hatch1`) no longer gives wood. She still gives 80 rounds and 2 medkits, and says:
   "Twenty, maybe more. Tilo has the north, Ada the east, I am at the gate. Here is ammunition, and something for the
   wounds. You have your noise boxes, if you trust them. And the lift stays up until this is over: nobody rides down."
   Recorded again with `scripts/voice-lines.mjs`, with `--prune` for the old one.

## Approaches
- A: roll as today and drop the materials. Same balance, but most searches find nothing.
- **B, picked by Alex: the same, but what comes up empty cannot be opened.** Same balance, no wasted search. Fewer
  things can be opened, and which ones differs from one playthrough to the next.
- C: a loot table for the story with something everywhere. More supplies than today, the siege and flight need new balancing.

## Not part of it
- The bag panel with its two sides stays; weapons and ammunition can still be put into either.
- Containers are full again after leaving and coming back, as today.
- No change to siege, flight, ammunition or medkits. The cheat for starting gear may still hand out materials.

## How to tell it works
- `B` does nothing in `/story`, and works in Survival and on the horde hill.
- Tests: `PLACE`, `CRAFT` and cutting up are refused in a story room; no container, drop or loaded old save holds a material;
  an empty container refuses a search and says `empty`; the same save opens the same containers.
- `test/story.play.test.js` still reaches all three endings, `test/voice.test.js` passes.

## Left to the builder
How the world is told (one option of `World` for all of it is the obvious way), and names.
