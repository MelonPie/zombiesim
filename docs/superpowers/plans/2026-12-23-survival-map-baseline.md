# Survival before and after the new map (#15)

The world of seed 1837 / 5 / 77, 60 animals, hunger on, one core, `Math.random` seeded. 2000 ticks of 1/15 s without
players, then 2000 with one body walking an eight through the biggest town. Milliseconds per tick; the 99th percentile
moves with what else the machine does, the mean is what counts.

| | seed | boot ms | dead | alone mean / p99 | walking mean / p99 |
|---|---|---|---|---|---|
| before | 1837 | 107 | 98 | 1.63 / 5.2 | 1.84 / 24.9 |
| before | 5 | 141 | 100 | 3.02 / 53 | 1.83 / 5.5 |
| before | 77 | 86 | 107 | 1.96 / 19.9 | 1.82 / 5.8 |

Old and new code run at the same time, each on a core of its own (the machine was busier than above):

| | seed | dead | structures | alone mean / p99 | walking mean / p99 |
|---|---|---|---|---|---|
| old / new | 1837 | 98 / 142 | 0 / 634 | 3.40 / 16.5 → 2.52 / 22 | 2.21 / 25.5 → 2.38 / 36 |
| old / new | 5 | 100 / 112 | 0 / 585 | 5.13 / 125 → 3.06 / 17 | 2.25 / 9.1 → 2.19 / 30 |
| old / new | 77 | 107 / 126 | 0 / 597 | 3.49 / 34.9 → 2.14 / 15 | 2.14 / 8.2 → 2.11 / 33 |
| mean | | | | 4.01 → 2.57 | 2.20 → 2.23 |

Making the world takes about 0.6 s, boot after that 0.4 s instead of 0.15 s. The highest single ticks near a player are path
searches in the houses, 30 to 36 ms of the 67 a tick may take.

These worlds have no sentry towers, and that hid something: a server starts with three (`placeDebugStructures`), and each
drew a line of sight to every one of the dead on the map, every tick, before asking whether it was in range. On prod that was
60 % of a core. Seed 31802 with the towers, 600 ticks, the same outcome to the last digit: 40.1 → 2.2 ms per tick.

The spec names 8.4 ms, measured on another day; the bar used here is the lower one of this table.
The script is at the end of this file.

```js
// node tick.mjs <repo dir> [seed]: boot and tick times of the Survival world
const dir = process.argv[2], seed = +(process.argv[3] || 1837);
const { World } = await import(`${dir}/server/World.js`);
const { ANIMAL } = await import(`${dir}/shared/constants.js`);
const { makeHuman } = await import(`${dir}/server/Survivor.js`);
let a = 12345; Math.random = () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 2 ** 32; };
const t0 = performance.now();
const w = new World(seed, { animals: ANIMAL.COUNT.survival || ANIMAL.COUNT.main, hunger: true, ...(globalThis.LAYOUT ? { layout: globalThis.LAYOUT } : {}) });
const boot = performance.now() - t0;
const run = (n, each) => { const t = []; for (let i = 0; i < n; i++) { each?.(i); const s = performance.now(); w.tick(1 / 15); t.push(performance.now() - s); w.events.length = 0; w.deadHumans = []; } t.sort((x, y) => x - y); return { mean: +(t.reduce((p, q) => p + q, 0) / n).toFixed(2), p99: +t[Math.floor(n * 0.99)].toFixed(2) }; };
const zs = w.zombies.size, alone = run(2000);
const c = w.cities.at(-1).center, h = makeHuman(w, { x: c.x, z: c.z, name: 'P', faction: true, hp: 1e9 });
h.controller = 'x'; h.maxHp = 1e9; h.input = {}; h.belt = [];
const walked = run(2000, (i) => { const k = i / 2000 * Math.PI * 4; h.x = c.x + Math.sin(k) * 55; h.z = c.z + Math.sin(2 * k) * 45; h.y = w.supportHeight(h.x, h.z, 60); h.hp = 1e9; });
console.log(JSON.stringify({ seed, boot: Math.round(boot), zombies: zs, animals: w.animals.size, structures: w.structures.size, alone, walked }));
```
