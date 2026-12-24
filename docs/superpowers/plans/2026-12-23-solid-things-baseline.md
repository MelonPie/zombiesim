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

LONGSIM
