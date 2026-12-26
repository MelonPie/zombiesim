# Before the smooth ground (#49)

The code of ab269a0. One process, `Math.random` seeded; ms per tick, mean / 99th percentile, three runs.
Survival with one body walking an eight through the biggest town, `craters` the same with 40 blasts round it, the horde hill
with 40 of the dead against six people.

| | run 1 | run 2 | run 3 |
|---|---|---|---|
| Survival 31802 | 2.99 / 37 | 3.18 / 38 | 3.25 / 38 |
| Survival 7 | 2.99 / 43 | 2.90 / 42 | 2.93 / 43 |
| craters 31802 | 3.03 / 47 | 3.05 / 44 | 3.19 / 50 |
| horde 7331 | 5.36 / 77 | 5.63 / 77 | 5.58 / 79 |
| ms a chunk, 60 round (24, -139) | 1.83 | 1.89 | 1.84 |
| the same with 40 blasts there | 4.25 | 4.51 | 4.40 |

`node scripts/battle.mjs 24 --squad 4 --zombies 18`, three times: 90, 92, 88 % obeyed, the rest own will, 0 % mistakes.

# After it

Old and new code at the same time, each on a core of its own, the cores swapped every round, so only the ratio counts.

| | new / old |
|---|---|
| tick, Survival 31802 and 7 | 0.95 and 0.90, later 1.05 and 1.05 (4 rounds each, before the last saving) |
| tick, horde hill in a wave | 1.01, 0.97 |
| tick, Survival with 40 craters, three seeds | 1.04 |
| a chunk | 1.04 |
| a chunk with 40 craters around | 1.17 |

- `battle.mjs`, three times: 89, 93, 91 % obeyed, the old code beside it 93, 91, 91 %.
- `longsim.mjs 6`, seeds 21 to 32: 2 of 12 settlements lost and 13 people dead, the old code 3 of 12 and 32. Chance plays a large part in that.
- Digging straight down from anywhere on a block: 7.9 blows for the first metre (5.0 before, the bottom of a hole is round), then 10.9 for
  two more (10.2 before).
- The world of prod (2281 blocks gone, 3165 worn, 38 people) loads, nobody is in the ground or over it.
