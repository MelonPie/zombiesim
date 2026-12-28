# Inventory: 8 x 5 squares, and things stay where one puts them (#80, #82)

Survival, horde and story. Built as one piece. Calls marked *(mine)* are Claude's proposals; the rest is what Alex picked.

**Why.** Alex: "players should be able to sort their inventories like they want it from the start even when the inventory looks
empty." Today the squares have no place of their own: things always slide to the front, and a drop inside the grid does nothing.

**Goals.** An item goes to any square, empty ones too, and is still there after closing, loading the page again or dying.
**Not in it.** The limit of #75, splitting stacks, a button that sorts, sorting chests, bases or the bags of survivors *(mine:
several players look into those)*, `/longsim`.
**It would have failed if** an item vanishes, doubles or is hidden because of the order, or things jump about when a find comes in.

## Approaches

1. **The server keeps an order beside the inventory** *(mine)*. `h.inventory` stays `{ id: qty }`; `h.squares` is a list of item ids
   and gaps, for the picture only. No account is converted, and an order that is wrong or missing costs nothing.
2. Real slots like the belt: every use of the inventory rewritten, accounts converted, and against the decision of #75.
3. An order in the browser (localStorage): least work, but gone on another computer.

## What one sees

- Every grid is 8 squares wide and 5 high (490 px), empty ones included; two fit beside each other in about 1050 px. With more than
  40 kinds a grid grows by whole rows. Where columns do not fit they wrap and the panel scrolls, as today.
- One square holds all of one kind, as today.
- **Dropping in one's own grid:** on an empty square the item moves there, on a filled one the two swap.
- **Dropping from the belt, a chest or a survivor's bag onto an empty square of one's own:** it lands there. On a filled one, or
  handed over with a click, it goes to the first free square. A kind one already has joins its square.
- **A find** goes to the first free square, nothing else moves. What is used up frees its square.
- Accounts from before begin with the order they see today.

## How it works

- `shared/squares.js` (pure): the size, `arrange(squares, inventory)` (drops what is gone, puts what is new in the first gap, each kind
  exactly once) and `moveTo(squares, id, index)` (swap; nothing for an unknown id or a bad index).
- The server arranges just before it sends the own inventory (WELCOME and INVENTORY, field `squares`), so what leaves and returns
  within a tick keeps its square. Nothing in the rules of the game reads `h.squares`.
- The order lives exactly as long as the inventory it belongs to: in Survival with the account (`saveBelt`, `joinWorld`, `inheritGear`), in the
  story with the checkpoint, in the horde with the body, whose things are gone on loading the page again as well. `strip` clears it.
- The existing message BELT_MOVE carries it. `to.index` comes from a browser: only whole numbers inside the grid count.

## Later, with #75

Alex picked **locked rows**: until then all 40 squares are open. With the limit, in Survival the first two rows are open (16), a hand
cart opens the third (24), the others look locked. One sorts within the open rows. An amount that takes several places then has several
squares, so the order will hold an id more than once. `2026-12-27-carry-limit-design.md` gets a note about this.

## How to tell it works

- Tests: 500 random moves, finds and losses: every kind has exactly one square, and no amount changes by sorting.
- Leaving and joining, dying, a story checkpoint, and an account without `squares`.
- In the real client, all three modes: move to the last square, swap, close, open, load again. Pictures at 1366 x 768 and 1920 x 1080, with a
  chest and with a survivor's bag open.
- Reports `glcna` and `wq4h0` are marked solved.
