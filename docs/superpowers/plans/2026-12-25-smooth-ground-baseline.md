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
