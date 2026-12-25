# /longsim before and after the house next door (#5)

20 days, no model, `node scripts/longsim.mjs 20 --seed N --json`, one process a seed. Before: commit 8c1a84b.

| seed | days | people on day 10 | deaths |
|---|---|---|---|
| 1 | 17.51 | 4 | 6 |
| 2 | 9.23 | 3 | 5 |
| 3 | 20 (alive) | 4 | 3 |
| 4 | 17.35 | 4 | 6 |
| 5 | 8.37 | 0 | 5 |
| 6 | 3.69 | 0 | 4 |
| 7 | 12.41 | 3 | 6 |
| 8 | 20 (alive) | 4 | 2 |
| 9 | 3.71 | 0 | 4 |
| 10 | 13.63 | 5 | 6 |
| 11 | 20 (alive) | 5 | 1 |
| 12 | 18.39 | 5 | 6 |
| 13 | 15.43 | 5 | 5 |
| 14 | 10.32 | 4 | 6 |
| 15 | 20 (alive) | 5 | 1 |
| 16 | 12.64 | 4 | 5 |
| 17 | 14.41 | 4 | 5 |
| 18 | 14.64 | 3 | 6 |
| 19 | 11.28 | 2 | 5 |
| 20 | 16.7 | 4 | 8 |

Median 14.53 days, 4 of 20 alive on day 20.

## Tuning

Only the numbers for strangers and beds and the conditions of the proposal, as agreed. "Took" = a second house lived in.

| round | strangers every | proposal | beds (missing day / evening / spare) | runs | took | voted | median days | alive on day 20 |
|---|---|---|---|---|---|---|---|---|
| 1 | 4, after losses 3 | from 7 people, after a day | 54 / 64 / 43 | 19 | 1 | 3 | 14.29 | 4 |
| 2 | 3, 2 | from 6, after a day | 62 / 70 / 52 | 14 (stopped) | 4 | 8 | 15.05 | 0 |
| 3 | 3, 2, only with water for one more | from 6, at the next dusk | 72 / 74 / 60 | 20 | 10 | 12 | 14.49 | 6 |

- Round 1: strangers were sent away for want of a bed, 5 people at most in the middle, votes on day 13 and later.
- Round 2: 14 died of thirst in 13 runs (1 in 20 before): more mouths than barrels. Hence the rule about water.
- Early losses (days 1 to 5) looked like a regression and are chance: with the same dice and fixed clocks old and new
  run identically for three days (seeds 4 and 112).
- Does the takeover itself cost lives? Five settlements of round 3 at the moment of their vote, each continued with and
  without it, 21 runs of 3.5 days: 2.5 against 2.3 people left, 6 of 11 against 5 of 10 lost, 2.9 against 2.6 days. No.
  More people draw bigger attacks (`Sim.sizeOf`), as before.
