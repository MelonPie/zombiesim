# Survival without hunger

**Why.** Alex: in Survival tiredness and hunger shall not exist. Hunger came with #7 and is live.

**Not wanted.** Any change to the settlers of /longsim (hunger, thirst, rest stay) or to hunting. No dead code left behind.

## Approaches
1. **Delete it (chosen).** 2. Set `opts.hunger` to false: one line, but the rules stay as code nobody runs.

## What goes
The bar (`hud.js`, `index.html`, its style), `tickHunger`, starving and its cause of death, short breath (`maySprint`),
`isWeak` and every place that asks it (so health comes back by itself and medkits, rain barrel and yard always work), the
messages, `HUNGER.EMPTY_IN`/`WEAK`/`STARVE_IN` and the like, `hunger` in the state message and in accounts (an old number
is ignored), the line in `cheats.js`, the tests of all this, and the section in CLAUDE.md.

## What stays, in Survival only
- **A can heals 10.** It is eaten from the hand or out of the inventory and the stash, like today, and not at full
  health. Cooked meat heals 15 and a strawberry 12, as before; the smokehouse adds its share. `feeds` on items goes.
- Elsewhere a can stays plain material: gardens there make one every 8 s, which would be endless healing.
- **Gardens stay slow** (200 s, tended 100 s, only while somebody plays), and the starting gear has no cans.
- `opts.hunger` gets a name that says what is left of it (for example `opts.meals`).
- **The mark `hunger` in the save must still be read and written.** Without it the next load takes the stash for one from
  before and cuts it to 20 cans.

## How to tell it works
Tests: health comes back after hours without food; a can heals 10 in Survival and does nothing in the horde; gardens as
slow as before; a save from today loads with its stash untouched and an account with `hunger` in it. In the client: no
bar, eating works from hand and inventory.
