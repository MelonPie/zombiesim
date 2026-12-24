# Everything in the world is solid: before and after

Before: f7e44f5. After: the last commit of #24. Same seeds, same machine, side by side.

## Time per tick

Old and new at once, a core each, dice seeded, sixteen (Survival, somebody walking the streets of the town, 6000 ticks) and
eight (settlement, 1.2 days) pairs of world and dice. One pair says nothing: the dead walk differently as soon as
anything changes, single pairs were between -30% and +30% apart.

| | before | after | ratio |
|---|---|---|---|
| Survival | 2.13 ms | 2.18 ms | 1.026 ± 0.032 |
| Settlement | 2.09 ms | 2.11 ms | 1.011 ± 0.068 |

## Orders (`scripts/battle.mjs 24 --squad 4 --zombies 18`, three times)

Obeyed before 92, 93, 91%, after 91, 89, 95%. Mistakes 0% in all six.

## Beds in the house

Before 21 of one square metre, overlapping in the picture; after 19 of their real size. 14 are ever needed.

## Settlements

`node scripts/longsim.mjs 12 --seed 1..6`: before, five of six alive after 12 days, after, six of six (one of them with two people left).

The first four days, seeds 21 to 36: nobody wiped out in either, dead a run 0.75 before, 0.38 after.

"There is no way to get there" (it is mostly two people in each other's way in front of the first chest, before and after):

| | before | after |
|---|---|---|
| 12 days, seeds 1 to 6 | 170 in 6578 jobs (2.6%) | 224 in 7380 (3.0%) |
| 4 days, seeds 21 to 36, a run | 8.0 | 13.9 |
| 4 days, six of those seeds once more, a run | 11.5 | 8.0 |

One seed gives anything from 1 to 21 when it is repeated. A small rise cannot be ruled out, no place at a
container, a bed or a thing of the story was among those of the nine runs looked at.

Settlements saved on day 5 by the old code (seeds 5, 6, 7) go on for three days: no bed had to be moved, everybody
slept in one, nobody was ever inside a box or stuck.

A first version lost two of six: beds and the cupboard stood on two of the four window posts in the north, and the
windows are all the defence of the first days. `Plans._behind` moves the post.
