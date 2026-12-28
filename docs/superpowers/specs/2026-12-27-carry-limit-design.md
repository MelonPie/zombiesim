# A limit to what a player can carry (#75)

Survival only. Comes after #68 (chests and stores of a base), whose code it builds on. Calls marked *(mine)* are Claude's
proposals that Alex saw and let stand or that settle a detail; the rest is what Alex picked.

**Why.** At home everything is within reach, away from home one has what one carries, as in Palworld. Without a limit one takes
everything along, and chests are mostly for sharing. With one, a trip ends when the bag is full, and home is where things go.

**Goals.** One sees at a glance what still fits. A trip into town ends after about two or three houses *(mine)*. A long trip is a risk.
**Not in it.** Weight, slower walking, arranging places or splitting stacks by hand, a page to change sizes while the game runs.
Horde, story and `/longsim`: no limit, and dying there stays as it is.
**It would have failed if** things vanish without a cause one saw, or something can be doubled or got past the limit by a detour.

## Approaches

What fills up:

1. **Places, with smaller stacks than a chest and a size per item type. Picked by Alex**, who asked for the size per type.
2. Weight, as in Palworld: no find is refused, one gets slower. One more number to watch, a weight for every item.
3. Places with the stacks of a chest (99): never limits material, all eight kinds fit in 8 places.

How it is built:

1. **Count, don't arrange. Picked by Alex.** `h.inventory` stays `{ id: qty }`; places are worked out from it with the arithmetic
   of `shared/stores.js` (#68). No account is converted, and everything that gives something asks one function.
2. Real slots like the belt: own arrangement and splitting, but every use of the inventory rewritten and accounts converted.

## Sizes

`carry` in `shared/items.js`, beside `stack`: `stack` is a place in a chest, `carry` one place on a player. Without `carry` it is `stack`.

| Item | `carry` | `stack` |
|---|---|---|
| wood, metal, cloth, plastic, glass | 20 | 99 |
| electronics, food | 10 | 99 |
| nails | 50 | 99 |
| raw meat, hide | 10 | 20 |
| everything else | as `stack` | unchanged |

- **16 places** in the inventory, the 8 slots of the belt besides. The belt goes by `carry` as well.
- **A hand cart**, on the belt or in the inventory, adds 8 places and keeps its 25% more material. Two do not add up. It takes a place itself.
- **Crew** have the same 16 places and the same sizes.
- **More than fits** (cart dropped, account from before, Romero menu): all of it stays, nothing more goes in until there is room.
  An over-full belt slot stays as it is too. Taking out, using and dropping always work.

## What does not fit

One function answers how many pieces of an item fit (belt and inventory), and what gives something gives that many. The rest:

| Way | The rest |
|---|---|
| Searching, loot window, quick search | stays in the container; it shuts with things left in it, as today |
| Things on the ground, arrows | stay there |
| Finished at the bench | stays on the bench (`out`) |
| Garden | stays at the garden |
| Carcass, campfire | lies beside it, saved like the piles of #68 |
| Cancelled job, own share | lies beside the bench, likewise |
| Ammo crate, weapon rack, chest, stash of a base | stays there |
| A survivor's bag, in both directions | stays with the giver |

- The player sees a short "No room", at most once every few seconds *(mine)*.
- **Dragging onto a filled belt slot** sends what lay there into the inventory. When that has no room, counted after the dragged
  thing has left it, nothing moves.
- **The bonus of the hand cart** applies to what is really taken; what the bonus adds beyond the room is lost. Taking in parts must
  not give more than taking at once on average.
- **"Loot nearby"**: crew take what fits. When they are full they say so and end the order as they do today when nothing is left.

## Dying

- **The belt comes along**, with the rounds in its guns. **The inventory stays** where the body fell, as one bundle: a backpack on the
  ground, with "Mara's things" when one looks at it. Rounds in guns that were in the inventory are in it as loose ammunition.
  Nothing in the inventory: no bundle. The cart is in the bundle if it was in the inventory.
- **`E` takes what fits**, the rest stays in it; empty, it is gone. Anybody can. Crew told to loot leave it alone.
- It is **saved**, never expires, cannot be destroyed, and comes down when somebody digs under it. In water it lies at the bottom.
- Whoever dies again leaves a second one; the first stays.
- **The map (`M`)** marks one's own bundles, also where one has not been. Whose it is goes by the account, never by the token in a
  message: the server tells each player which are theirs.
- Names are untrusted text: text nodes only.
- **A new life begins with an empty inventory (Alex, 2026-12-28).** Only the belt comes along. A fresh body brings no kit, and what a crew
  member taken over had does not go into the inventory: it lies at the feet as a bundle, saved, so nothing is lost *(mine)*.
- **Joining** is no new life: belt and inventory of the account as before, and what a crew member taken over had joins them, the rest at the feet.
  The kit of `spawnFreshBody` (pistol, 48 bullets, bat, pickaxe, two torches) is only for somebody's very first start *(mine)*; today every
  fresh body brings another one, on dying and on joining.
- Leaving the game drops nothing: belt and inventory stay with the account.
- **Start over** (#67): bundles go with the old world.

## Starting gear

**Changed on 2026-12-28 (Alex):** it is a debug feature. The button "Get starting gear" leaves the inventory, and the gear is only in the
Romero menu, as often as one likes. There it fills up to 99 as today and may go over the limit. With the button go its message
(`STARTER_GEAR`), its event and "once per life" (`geared`, `claimGear`, `clearGeared`); a `geared` in an old account is ignored.

## The page

The own half of the inventory shows a cell per place, 45 wood as 20, 20 and 5, and "11 of 16" in the heading; red when over. Dragging one
cell moves that cell's amount. The other half and other modes look as before. Building and crafting count sums, as before.

**Changed on 2026-12-28 (#80, #82, Alex):** every grid is 8 x 5 squares and one's own things stay where one puts them
(`2026-12-28-inventory-squares-design.md`). With the limit the first two rows are open (16 places), a hand cart opens the third (24), the
rest look locked. So arranging by hand is there, against "Not in it" above; amounts still decide what fits. An amount over several
places has several squares: `h.squares` then holds an id more than once.

**What is over the limit (Alex, 2026-12-28)** lies on the locked squares, marked red. One can use it, drop it or store it, but put nothing
there; if it is more than 40 squares hold, the grid grows by rows. As soon as there is room it moves to the open rows by itself. The same when
a cart is gone and things lay in the third row: first into free open squares, only the rest stays red.

## Checked against the code on 2026-12-28 (#68, #69 are Done, #82 is not built)

The design holds. For the plan, to be written once #82 is Done:

- `addToBelt` and `putInSlot` (`server/Survivor.js`) go by `stack` and know no world, `plainStash` (`server/stash.js`) has no limit. The horde,
  the story and `/longsim` use the same functions and must stay as they are.
- Ways that give something: `addPlayerMaterial`, `giveGear`, and every caller of `addToBelt`: bench, hunting, yard, garden, strawberries, arrows, things on the ground.
- `payCostCombined` and `takeGear` only take. `handleBeltMove` already leaves with the giver what `put` returns.
- Dying: `inheritGear` in `tickRoom` (`server/index.js`) is where the inventory comes along today; `joinWorld` uses it too and must not leave a bundle.
- `moveTo` of #82 finds a square by its item. With an item on several squares the message has to name the square it came from.
- #70 (repairs, gardens) and #77 may be built before this: look at the garden again then.

## Left to the builder

Names, messages, the look of the backpack (made in code, no credits), the order of tests. Sizes and the 16 places are numbers in one place each.

## How to tell it works

- 500 random moves of two players through every way in the table: the sum per item never changes, and nobody gets above the limit.
- The same with a full bag for each way by itself: the rest is where the table says.
- Dying with a full bag, restarting the server, walking back by the map and taking it: everything is there once.
- An account with more than fits joins, loses nothing and can only take out.
- Horde, story and `/longsim`: their tests unchanged and green, stacks of 99 on the belt there.
