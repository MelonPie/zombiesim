# How settlements did before their people had feelings, and after (#2)

Seeds 1 to 20, 20 days, no model, one process a seed: `node scripts/longsim.mjs 20 --seed N --json`.
`days` is cut at 20. Rounds: in the stores and on people when attack 10 begins. Before: `b955db1`.

| seed | days before | people day 10 | rounds | deaths | days after | people day 10 | rounds | deaths | panics | talks |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 16.37 | 4 | 285 | 7 | 11.41 | 5 | 237 | 5 | 0 | 36 |
| 2 | 20 | 5 | 208 | 5 | 7.35 | 0 | None | 4 | 0 | 29 |
| 3 | 16.75 | 5 | 171 | 6 | 20 | 4 | 141 | 5 | 2 | 43 |
| 4 | 16.74 | 5 | 334 | 5 | 14.44 | 4 | 145 | 7 | 2 | 46 |
| 5 | 14.86 | 4 | 195 | 6 | 10.65 | 3 | 211 | 6 | 2 | 28 |
| 6 | 8.33 | 0 | 235 | 4 | 18.46 | 5 | 290 | 6 | 3 | 78 |
| 7 | 7.77 | 0 | 321 | 5 | 11.32 | 5 | 266 | 5 | 1 | 33 |
| 8 | 20 | 4 | 302 | 3 | 4.24 | 0 | None | 4 | 0 | 10 |
| 9 | 20 | 5 | 344 | 1 | 20 | 4 | 317 | 1 | 0 | 91 |
| 10 | 20 | 5 | 168 | 1 | 20 | 5 | 165 | 2 | 1 | 68 |
| 11 | 17.65 | 5 | 280 | 6 | 7.29 | 0 | None | 5 | 1 | 24 |
| 12 | 14.27 | 4 | 202 | 6 | 17.83 | 5 | 285 | 6 | 0 | 83 |
| 13 | 18.31 | 4 | 197 | 6 | 20 | 5 | 415 | 1 | 0 | 90 |
| 14 | 20 | 4 | 223 | 1 | 20 | 4 | 266 | 1 | 0 | 78 |
| 15 | 19.37 | 4 | 288 | 6 | 18.37 | 4 | 175 | 7 | 0 | 57 |
| 16 | 19.33 | 5 | 146 | 6 | 18.3 | 4 | 222 | 6 | 2 | 70 |
| 17 | 18.68 | 3 | 127 | 8 | 20 | 4 | 220 | 1 | 0 | 69 |
| 18 | 17.79 | 4 | 197 | 7 | 16.69 | 4 | 285 | 6 | 4 | 51 |
| 19 | 19.34 | 5 | 287 | 6 | 19.31 | 5 | 315 | 6 | 0 | 59 |
| 20 | 17.47 | 5 | 203 | 6 | 17.76 | 5 | 228 | 6 | 1 | 59 |

| | must be | before | after (20 runs) |
|---|---|---|---|
| median of days survived | 85 % | 18.0 | 18.1 |
| median of people on day 10 | 85 % | 4 | 4 |
| median of rounds at attack 10 | 85 % | 216 | 237 |
| runs with panic | half | | 10 of 20 |
| deaths because somebody ran | a third | | 2 of 90 |
| longest time somebody was at the lowest mood | 2 days | | 0.42 days |

Talks 3.5 a day, personal things 2.0, thefts 12 in all.
Time of a step, old and new pinned side by side, 12 seeds of 1.2 days: ratio 0.96 +- 0.04.

## What cost time

- 18 seeds of five days showed 19 deaths against 7 in the old code. 26 fresh seeds of four days: 17 against 23. It was chance.
  Look at how ready the camp is when the first attack comes (wall, rounds, jobs; half a day a run, minutes for 16 seeds) before
  hunting for a cause of deaths: it was the same in every variant.
- A test that failed "now and then" was real: 10 of 24 against 0 of 24. A talk moved the moment by half a second and showed that
  whoever bled fired at a zombie behind the closed wall instead of bandaging (`hasToWork`, now asks `wallBetween`).
- Talks hardly ever began: material in their hands counted as urgent, and so did a hole nobody had the wood to fill.
- At 68, as planned, no grave would have been dug: everyday work runs at 70 to 77.
