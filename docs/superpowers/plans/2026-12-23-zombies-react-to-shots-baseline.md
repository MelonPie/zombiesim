# Zombies react to shots: measured before and after (#31)

Old: `86662fd`, new: with `server/alarm.js`. 2026-12-24.

## Settlements of /longsim

`node scripts/longsim.mjs 12`, seeds 7-12 (`lsout`), and because six runs say little, `node scripts/longsim.mjs 6`,
seeds 20-37 (`lsout2`). `zbase` is old, `znew` new. Columns: seed, day it died or alive, attacks, deaths, rounds left, kills, who died.

```
lsout zbase n 6 dead 3 deaths 19 mean attacks 11.7 kills 336 rounds left 192
    7 9 12 6 177 310 Otto d1 was killed, Otto d8 was killed, Greta d9 was killed, Ilse d9 was killed, Clara d9 was killed, Klaus d9 was killed
    8 10 12 5 144 252 Greta d7 was killed, Ilse d7 was killed, Otto d7 was killed, Klaus d7 was killed, Greta d10 was killed
    9 alive 15 0 280 524 nobody
    10 alive 13 0 366 419 nobody
    11 alive 13 4 120 400 Klaus d1 bled to death, Lena d12 was killed, Otto d12 was killed, Greta d12 was killed
    12 4 5 4 64 112 Klaus d2 was killed, Ilse d4 was killed, Otto d4 was killed, Greta d4 was killed
lsout znew n 6 dead 2 deaths 13 mean attacks 11.8 kills 369 rounds left 248
    7 6 6 5 83 141 Klaus d5 was killed, Greta d5 was killed, Ilse d5 was killed, Otto d5 was killed, Edda d6 was killed
    8 4 4 4 87 103 Otto d4 was killed, Klaus d4 was killed, Ilse d4 was killed, Greta d4 was killed
    9 alive 15 2 258 468 Otto d6 was killed, Klaus d6 was killed
    10 alive 16 2 305 504 Klaus d4 was killed, Greta d11 was killed
    11 alive 15 0 355 504 nobody
    12 alive 15 0 401 494 nobody
lsout2 zbase n 18 dead 0 deaths 11 mean attacks 6.7 kills 184 rounds left 189
    20 alive 7 1 174 175 Otto d4 was killed
    21 alive 6 0 142 203 nobody
    22 alive 7 0 222 184 nobody
    23 alive 6 1 106 161 Klaus d3 bled to death
    24 alive 7 0 194 178 nobody
    25 alive 7 0 192 178 nobody
    26 alive 8 0 140 212 nobody
    27 alive 7 0 236 203 nobody
    28 alive 7 4 150 185 Klaus d5 bled to death, Otto d6 was killed, Edda d6 was killed, Ilse d6 was killed
    29 alive 6 0 259 178 nobody
    30 alive 6 0 193 173 nobody
    31 alive 9 0 246 254 nobody
    32 alive 7 3 108 162 Greta d4 was killed, Otto d4 was killed, Klaus d4 was killed
    33 alive 7 1 287 164 Klaus d2 bled to death
    34 alive 6 0 161 183 nobody
    35 alive 6 0 246 195 nobody
    36 alive 6 1 221 165 Klaus d3 was killed
    37 alive 6 0 124 167 nobody
lsout2 znew n 18 dead 1 deaths 11 mean attacks 6.3 kills 162 rounds left 177
    20 alive 6 0 207 167 nobody
    21 alive 6 1 148 169 Klaus d6 was killed
    22 alive 6 0 212 165 nobody
    23 3 3 4 16 47 Otto d1 was killed, Klaus d1 was killed, Ilse d2 was killed, Greta d3 was killed
    24 alive 6 1 244 142 Ilse d2 was killed
    25 alive 7 2 167 136 Ilse d1 bled to death, Otto d3 was killed
    26 alive 6 0 194 186 nobody
    27 alive 6 0 185 151 nobody
    28 alive 6 1 203 151 Otto d4 was killed
    29 alive 7 0 165 158 nobody
    30 alive 7 0 250 209 nobody
    31 alive 7 0 126 176 nobody
    32 alive 7 0 183 180 nobody
    33 alive 8 0 169 194 nobody
    34 alive 7 2 174 185 Otto d1 bled to death, Klaus d6 was killed
    35 alive 6 0 195 160 nobody
    36 alive 6 0 177 163 nobody
    37 alive 6 0 174 173 nobody
```

- 12 days: 3 of 6 lost before, 2 of 6 after. 6 days: 0 of 18 before, 1 of 18 after, 11 deaths on both sides.
- Lost before day 7, all 24 seeds: 1 before (seed 12), 3 after (7, 8, 23). That can be chance, runs of one seed vary that
  much, but it does not rule out a small effect in the first days.
- Nothing was tuned for this mode, as agreed.

## Waves

`node scripts/battle.mjs 24 --squad 4 --zombies 18`: obeyed 91 % before, 94 % after, mistakes 0 % (1 of 432 after).

## A shot into the air, five metres from a door

Village 12 and 8 come running, 1 and 0 follow; town 11 and 10, 2 and 1 follow (seeds 3 and 4). Worst tick in the 20 s after it 14-114 ms
with eight other runs on the machine.
