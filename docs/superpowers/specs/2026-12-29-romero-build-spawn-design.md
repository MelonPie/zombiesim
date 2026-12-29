# Romero menu: free building and a survivor at the press of a button (#88)

Approved by Alex on 2026-12-29. From bug report `8wl4d`: "in romero menu there should be the options 'spawn survivor' and
'build without using ressources' so i can test build everything".

**Why:** trying out everything that can be built without collecting material first, with people at hand for what needs them
(towers, gardens, bases). A test tool, not a part of the game.

**Where:** Survival and Waves. Not in the story: it has no building (#64) and a fixed cast. Both entries are missing there.

## Free building

- A switch, "Free building: off / ON". While it is on, everything in the build menu shows as affordable and placing takes
  nothing, the glass pane included. The prices stay readable.
- Where something may stand is still checked.
- It belongs to the player who switched it on (the connection), like "Whole map": it survives a death and is off after a reload.
  Nobody else builds for free because of it.
- Crafting, cooking and everything else that costs material still does. "Get starting gear" is there for that.
- No material can be made of it: nothing built gives anything back when it is destroyed (checked: only torches drop
  themselves, and those are planted from the belt, not built).

## Spawn a survivor

- A button. Each press puts one person on free floor in front of the player, on the same floor of the house, not in water, not
  behind a wall, closed door or pane, and not inside anybody. Without such a place: "No room for a survivor here."
- They are crew at once, with full health and empty hands, and follow the player. Orders, bag, posts and bases work as with
  any other. They count as recruited by that player (`by`) and are saved in Survival like all crew.
- No limit. Each one costs server time.
- Accepted: whoever dies or joins in Survival takes over crew that belongs to no base, so also a spawned one.

## Approaches

- *Free building as a parameter of placing* (picked): only `handlePlace` and `placeGlass` know of it.
- In `canAffordCombined` / `payCostCombined`: one place, but bench and campfire use them, and crafting would be free too.
- Filling the inventory up at every placing: leaves material behind.
- On the body, like flying: gone with every death, in the middle of testing.

## Left to the builder

Order of the buttons (proposal: both after "Whole map"), and how far around the player a place is looked for.
