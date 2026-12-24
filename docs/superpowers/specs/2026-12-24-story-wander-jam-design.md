# People in the bunker do not jam in the doorways (#43)

**Why:** report 7xcqo by Alex: "all of them got stuck here maybe they shouldnt wander as much around or at least not
all at the same time". The screenshot shows at least four people in one opening of the bunker.

**Cause, reproduced headless** (ten people, half an hour): four are on the way at once on average, up to nine. Two who
meet push each other back along the line they walk on. The rule for passing in a doorway (`_doorwayAt`) only knows
openings with a door; those of the bunker have none.

## What gets built (story mode only)

- **Limit:** at most two at a time are on the way to one of their `haunts`. Everybody else takes a few steps where they
  are and rests. What the story itself orders (goals, `gather`, following in the flight) does not count and is not held up.
- **Squeezing past:** one of the story's people who makes no headway for 1.5 s is not pushed by other people for the next
  1.5 s and does not push them, the player included. Bodies may overlap for a moment, the player is not moved by it.
  Walls, furniture and the dead stay as solid as they are.

Not part of it: other modes, how the walking looks, new places to go.

## Approaches

Half an hour, four seeds; "stuck" is all people added up, per run.

| | stuck | longest |
|---|---|---|
| as it is | 86-239 s | 53 s |
| stepping to the right as in /longsim (`keepRight`) | 273-1458 s | 125 s |
| only the limit | 15-276 s | 118 s |
| only squeezing past | 10-18 s | 2 s |
| **both** (chosen by Alex) | 7-17 s | 2 s |

Do not switch on `keepRight` here: it makes it worse. The limit alone still jams; squeezing alone leaves as much wandering
as before, which the report complains about. Past the player as well, because a player who stands and watches held
somebody up for 13 s (Alex decided that on 2026-12-24).

## How to tell it works

Half an hour headless with fixed dice: nobody stuck on anybody for more than 5 s, never more than two on such a walk, and
they still get about. Whoever has arrived beside a thing (`goalCell`) is not stuck. All three endings still play through.
