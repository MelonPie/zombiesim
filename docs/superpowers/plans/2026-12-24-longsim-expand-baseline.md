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
| 2 | 3, 2 | from 6, after a day | 62 / 70 / 52 | 14 (stopped) | 4 | 8 | 15.05 | - |
| 3 | 3, 2, only with water for one more | from 6, at the next dusk | 72 / 74 / 60 | 20 | 10 | 12 | 14.49 | 6 |

- Round 1: strangers were sent away for want of a bed, 5 people at most in the middle, votes on day 13 and later.
- Round 2: 14 died of thirst in 13 runs (1 in 20 before): more mouths than barrels. Hence the rule about water.
- Early losses (days 1 to 5) looked like a regression and are chance: with the same dice and fixed clocks old and new
  run identically for three days (seeds 4 and 112).
- Does the takeover itself cost lives? Five settlements of round 3 at the moment of their vote, each continued with and
  without it, 21 runs of 3.5 days: 2.5 against 2.3 people left, 6 of 11 against 5 of 10 lost, 2.9 against 2.6 days. No.
  More people draw bigger attacks (`Sim.sizeOf`), as before.

## The final code (7f7ab8a)

As round 3, a third house only from 10 people on. "Took" is the day the second house was lived in.

| | runs a side | median days before | after | took a house | alive on day 20, before / after |
|---|---|---|---|---|---|
| seeds 1 to 20 (tuned on) | 20 | 14.53 | 15.06 | 10 | 4 / 2 |
| seeds 21 to 34 (fresh) | 14 | 9.47 | 15.89 | 3 | 2 / 2 |

Of all 34 runs 13 took a house (38 %). 18 died of thirst (1 in the 20 runs before): halved by the rule about water, not gone.
Seeds 35 to 40 were not run to the end. A step with one house takes 1.01 and 0.80 times as long as before (two settlements).

| seed | days before | days after | most people | took |
|---|---|---|---|---|
| 1 | 17.51 | 7.27 | 5 | - |
| 2 | 9.23 | 10.27 | 6 | - |
| 3 | 20 (alive) | 18.76 | 8 | - |
| 4 | 17.35 | 18.73 | 9 | 8.44 |
| 5 | 8.37 | 6.6 | 6 | voted 5.48 |
| 6 | 3.69 | 12.79 | 6 | - |
| 7 | 12.41 | 6.78 | 4 | - |
| 8 | 20 (alive) | 14.8 | 7 | 14.51 |
| 9 | 3.71 | 15.32 | 9 | 7.54 |
| 10 | 13.63 | 20 (alive) | 8 | 11.39 |
| 11 | 20 (alive) | 18.33 | 9 | - |
| 12 | 18.39 | 19.28 | 9 | 10.42 |
| 13 | 15.43 | 17.06 | 7 | 9.59 |
| 14 | 10.32 | 10.43 | 6 | voted 8.48 |
| 15 | 20 (alive) | 13.52 | 6 | - |
| 16 | 12.64 | 17.35 | 8 | 10.16 |
| 17 | 14.41 | 14.78 | 6 | voted 9.48 |
| 18 | 14.64 | 17.35 | 7 | 10.4 |
| 19 | 11.28 | 13.73 | 6 | 12.55 |
| 20 | 16.7 | 20 (alive) | 7 | 17.07 |
| 21 | 20 (alive) | 19.32 | 8 | - |
| 22 | 7.61 | 11.69 | 6 | voted 7.48 |
| 23 | 1.73 | 16.61 | 7 | - |
| 24 | 3.33 | 18.79 | 7 | 9.28 |
| 25 | 19.72 | 15.41 | 7 | 9.35 |
| 26 | 12.67 | 4.29 | 4 | - |
| 27 | 7.42 | 14.76 | 6 | 12.39 |
| 28 | 9.62 | 3.7 | 4 | - |
| 29 | 14.34 | 12.34 | 7 | - |
| 30 | 7.29 | 18.66 | 6 | voted 16.48 |
| 31 | 20 (alive) | 20 (alive) | 5 | - |
| 32 | 16.74 | 20 (alive) | 8 | - |
| 33 | 8.71 | 16.38 | 6 | - |
| 34 | 9.32 | 13.65 | 5 | - |
