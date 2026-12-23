# Animals and hunger: /longsim and the tick, before and after

Code before: 62f79de (the village). No models. Twenty days at most, one process a seed, up to nine at a time. The first
attempts were measured as well and are kept here, because one of them is the reason for a rule in the code:

- **before**: without animals.
- **after**: hunting as first built (9f680c5). It just missed the agreed 90 percent.
- **tuned**: hunting steps back while there is food for days and fewer than 80 rounds a head, from the first day on. The
  rounds were back, but half of the settlements ate no meat within six days. Stopped after nine runs, so the slow ones are missing.
- **final**: the same, but only once the first meat was cooked.

Each cell: days survived / people on day 10 / deaths / deaths outside the wall.

| seed | before | after | tuned | final |
|---|---|---|---|---|
| 1 | 14.3 / 4 / 5 / 2 | 20 (alive) / 5 / 0 / 0 | 16.4 / 4 / 6 / 1 | 20 (alive) / 5 / 0 / 0 |
| 2 | 12.7 / 2 / 7 / 2 | 15.3 / 5 / 6 / 0 | 20 (alive) / 5 / 1 / 1 | 13.8 / 5 / 5 / 0 |
| 3 | 19.6 / 5 / 6 / 0 | 18.7 / 5 / 7 / 4 | 16.4 / 5 / 6 / 4 | 20 (alive) / 4 / 3 / 1 |
| 4 | 19.1 / 5 / 6 / 0 | 17.4 / 4 / 7 / 0 | 17.8 / 4 / 7 / 2 | 20 (alive) / 4 / 2 / 1 |
| 5 | 20 (alive) / 2 / 5 / 0 | 14.3 / 4 / 6 / 0 | 15.8 / 4 / 7 / 2 | 20 (alive) / 4 / 1 / 1 |
| 6 | 20 (alive) / 4 / 1 / 1 | 17.7 / 5 / 6 / 0 | missing | 7.2 / 0 / 5 / 0 |
| 7 | 8.7 / 0 / 5 / 1 | 10.4 / 2 / 5 / 1 | 15.7 / 4 / 7 / 1 | 9.8 / 0 / 5 / 0 |
| 8 | 4.7 / 0 / 4 / 0 | 8.6 / 0 / 5 / 0 | 17.3 / 4 / 6 / 4 | 20 (alive) / 4 / 2 / 0 |
| 9 | 17.3 / 5 / 6 / 0 | 19.4 / 5 / 6 / 0 | missing | 17.6 / 4 / 7 / 2 |
| 10 | 19.3 / 4 / 8 / 3 | 6.8 / 0 / 5 / 0 | missing | 17.4 / 4 / 6 / 1 |
| 11 | 17.9 / 4 / 8 / 3 | 10.6 / 1 / 6 / 0 | missing | 20 (alive) / 5 / 0 / 0 |
| 12 | 20 (alive) / 5 / 1 / 0 | 14.4 / 5 / 6 / 0 | 11.7 / 4 / 5 / 1 | 20 (alive) / 5 / 0 / 0 |
| 13 | 18.6 / 3 / 7 / 1 | 20 (alive) / 5 / 2 / 1 | 20 (alive) / 5 / 4 / 0 | 20 (alive) / 5 / 0 / 0 |

Seeds 1-10:

| | days, median | of before | days, mean | alive at 20 | people on day 10 | outside deaths per 10 days | meat eaten within 6 days |
|---|---|---|---|---|---|---|---|
| before (10) | 18.20 | 100.0 % | 15.6 | 2 | 3.1 | 0.58 | 0 |
| after (10) | 16.35 | 89.8 % | 14.9 | 1 | 3.5 | 0.34 | 8 |
| tuned (7) | 16.40 | 90.1 % | 17.1 | 1 | 4.3 | 1.26 | 3 |
| final (10) | 18.80 | 103.3 % | 16.6 | 5 | 3.4 | 0.36 | 8 |

Seeds 1-13:

| | days, median | of before | days, mean | alive at 20 | people on day 10 | outside deaths per 10 days | meat eaten within 6 days |
|---|---|---|---|---|---|---|---|
| before (13) | 18.60 | 100.0 % | 16.3 | 3 | 3.3 | 0.61 | 0 |
| after (13) | 15.30 | 82.3 % | 14.9 | 2 | 3.5 | 0.31 | 11 |
| tuned (9) | 16.40 | 88.2 % | 16.8 | 2 | 4.3 | 1.06 | 5 |
| final (13) | 20.00 | 107.5 % | 17.4 | 8 | 3.8 | 0.27 | 11 |

Nobody died while hunting in any of these runs. Most deaths outside are defenders close to the wall during an attack.

## Seeds no choice was made with

The agreed seeds were looked at again after every change, so 41 to 54 are the check.

| seed | before | final |
|---|---|---|
| 41 | 14.6 / 4 / 5 / 2 | 20 (alive) / 5 / 0 / 0 |
| 42 | 19.4 / 5 / 6 / 0 | 20 (alive) / 5 / 2 / 0 |
| 43 | 16.3 / 5 / 5 / 2 | 13.7 / 4 / 6 / 2 |
| 44 | 20 (alive) / 5 / 2 / 2 | 16.4 / 2 / 7 / 1 |
| 45 | 12.3 / 4 / 6 / 2 | 17.4 / 5 / 6 / 4 |
| 46 | 18.3 / 4 / 6 / 2 | 16.9 / 5 / 6 / 0 |
| 47 | 18.8 / 5 / 6 / 0 | 20 (alive) / 4 / 1 / 0 |
| 48 | 20 (alive) / 5 / 2 / 0 | 16.8 / 4 / 6 / 1 |
| 49 | 16.8 / 5 / 6 / 0 | 17.3 / 4 / 6 / 1 |
| 50 | 13.3 / 4 / 6 / 0 | 9.4 / 0 / 5 / 1 |
| 51 | 17 / 4 / 7 / 1 | 17.3 / 5 / 5 / 2 |
| 52 | 12.3 / 5 / 5 / 0 | 4.6 / 0 / 4 / 1 |
| 53 | not finished | 16.8 / 5 / 6 / 0 |
| 54 | not finished | 20 (alive) / 4 / 3 / 1 |

The two old runs that were not finished count as 20 days here, the worst case for the comparison:

| seeds | days, median: before | final | final of before | days, mean: before | final | meat eaten within 6 days |
|---|---|---|---|---|---|---|
| 41-54 | 17.65 | 17.10 | 97 % | 17.1 | 16.2 | 10 of 14 |
| all 27 | 18.30 | 17.40 | 95 % | 16.7 | 16.8 | 21 of 27 |

## Rounds in the settlement when an attack begins

Fourteen fresh seeds (41-54), ten days, average:

| attack | 2 | 4 | 6 | 8 | 10 | 12 |
|---|---|---|---|---|---|---|
| before | 167 | 174 | 212 | 255 | 285 | 329 |
| after (as first built) | 158 | 155 | 164 | 171 | 197 | 184 |

That is what `spare` in `autopilot.js` is for.

## The tick

Old and new at the same time, each on a core of its own, cores changed every round, the same dice (`Math.random` replaced),
the zombies in the same places at the end.

- Normal world, 10 simulated minutes, one player, 8 rounds: **3.3 % slower (+- 0.7)**, animals and hunger together. As first
  built it was 8.8 % (+- 1.3, 12 rounds); the "3 percent" in the title of 0e782d2 (now rebased) was the median of a few runs. What helped: all fields of
  an animal from the start and nothing written on those that rest, and a rest of five ticks between 40 and 80 m.
- `/longsim`, one day of seed 7, 3 rounds: 2.9 % slower (calm steps, mean), measured before that last improvement.
