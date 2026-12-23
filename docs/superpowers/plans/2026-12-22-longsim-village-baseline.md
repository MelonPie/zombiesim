# How /longsim did before the village

Code: 998a406 (2026-12-23), no models. Ten seeds, 20 days each, one process a seed (five at a time).

| seed | days | attacks | people on day 10 | people at the end | jobs | failed |
|---|---|---|---|---|---|---|
| 1 | 20 (alive) | 22 | 5 | 6 | 2180 | 100 |
| 2 | 16.7 | 20 | 5 | 0 | 1948 | 185 |
| 3 | 20 (alive) | 26 | 5 | 6 | 2452 | 91 |
| 4 | 13.6 | 18 | 4 | 0 | 1257 | 29 |
| 5 | 15.6 | 20 | 5 | 0 | 1705 | 84 |
| 6 | 10.6 | 12 | 4 | 0 | 824 | 73 |
| 7 | 20 (alive) | 25 | 4 | 4 | 1887 | 102 |
| 8 | 19.7 | 24 | 5 | 0 | 2207 | 341 |
| 9 | 9.7 | 10 | 0 | 0 | 852 | 29 |
| 10 | 20 (alive) | 24 | 5 | 5 | 2269 | 59 |

Median of days survived (at most 20): **18.2**; median of people alive on day 10: **5**.

Why jobs failed, all seeds together:

- 84× collect: there is no way to get there
- 84× store: there is no way to get there
- 71× harvest: there is no way to get there
- 69× build: there is no way to get there
- 65× drink: there is no way to get there
- 59× chop: there is no way to get there
- 53× craft: there is no way to get there
- 31× sleep: there is no way to get there

## The tick

Seed 7, two simulated days, `step(1 / 15)`, three runs one after the other on an otherwise idle machine (ms):

```
calm steps 24885 mean 0.868 p99 10.621 ms
attack steps 2116 mean 1.056 p99 16.129 ms
calm steps 23878 mean 1.138 p99 10.571 ms
attack steps 3123 mean 1.292 p99 14.379 ms
calm steps 25036 mean 1.096 p99 9.741 ms
attack steps 1965 mean 3.159 p99 65.704 ms
```

```js
// node tick.mjs <repo root>: time of a step over 2 simulated days of seed 7, calm and in attacks
import { pathToFileURL } from 'node:url';
const { LongSim } = await import(pathToFileURL(process.argv[2] + '/server/longsim/Sim.js').href);
const { SIM } = await import(pathToFileURL(process.argv[2] + '/shared/longsimDefs.js').href);
const sim = new LongSim({ seed: 7 }), calm = [], fight = [];
while (!sim.over && sim.t < 2 * SIM.DAY) { const t = performance.now(); sim.step(1 / 15); (sim.fight ? fight : calm).push(performance.now() - t); sim.world.events.length = 0; }
for (const [k, a] of [['calm', calm], ['attack', fight]]) { a.sort((x, y) => x - y); console.log(k, 'steps', a.length, 'mean', (a.reduce((s, x) => s + x, 0) / a.length).toFixed(3), 'p99', a[Math.floor(a.length * 0.99)]?.toFixed(3), 'ms'); }
```

## And in the village (2026-12-23)

Twenty days at most, no models. Old: seeds 1-20. New: seeds 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 31, 32, 33, 34, 35, 36, 37. One run (seed 19) had crashed on two people at the last boards of a back room; it was fixed and run again.

| | runs | days, median | days, mean | people on day 10, median | mean | alive after 20 days | failed jobs per 100 |
|---|---|---|---|---|---|---|---|
| old town | 20 | 19.0 | 17.1 | 5 | 4.30 | 4 | 7.1 |
| village | 27 | 18.3 | 17.4 | 4 | 4.22 | 11 | 3.7 |

The path search of an attack was made cheaper after these runs (a rougher search beyond 40 m, the table of obstacles kept between searches); the same attacks end the same way with it.

The tick, the same attacks in both versions side by side: mean 2.1-2.2 ms against 1.9, 99th percentile 20-27 ms against 22-23. Calm steps: 1.19 ms against 1.03, 99th percentile 11.0 against 10.3.

A frame of the page zoomed in on the home (software rendering, 640 x 400, mean of 12): seed 1 by day 876 ms against 924, by night 1045 against 986; seed 3 by day 1016 against 942, by night 1137 against 1005.

What had made settlements last half as long at first: the alarm came 10 to 20 s later than before, because no street lamps stand round the gardens; a third fewer cupboards and fewer dead within 60 m; hedges that stopped bullets; people stuck at unfinished walls, in the hallway and between lanes and gate.
