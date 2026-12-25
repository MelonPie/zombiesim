# Work at the bench (#48): /longsim before and after

Before: 288c779. After: 46bfaa3. No models, at most twenty days, one process a seed. Each cell: days survived / people on day 10 /
deaths, then the rounds in store as attack 1, 3, 5, 7, 10 and 13 begins.

| seed | before | rounds | after | rounds |
|---|---|---|---|---|
| 1 | 19.4 / 4 / 6 | 215 119 358 434 339 445 | 20 (alive) / 5 / 1 | 136 170 267 223 238 397 |
| 2 | 13.6 / 5 / 6 | 56 73 73 114 218 262 | 14.8 / 5 / 6 | 138 174 197 220 244 230 |
| 3 | 20 (alive) / 4 / 2 | 118 77 130 103 230 244 | 7.3 / 0 / 5 | 98 91 81 84 - - |
| 4 | 12.6 / 3 / 6 | 122 84 93 175 275 222 | 7.4 / 0 / 5 | 103 102 171 179 - - |
| 5 | 9.4 / 4 / 5 | 186 187 136 215 240 - | 3.6 / 0 / 4 | 122 129 - - - - |
| 6 | 11.4 / 4 / 6 | 99 26 81 144 192 266 | 14.3 / 3 / 6 | 73 217 233 277 314 365 |
| 7 | 10.6 / 4 / 6 | 117 165 122 127 176 220 | 13.7 / 4 / 6 | 180 195 191 119 264 298 |
| 8 | 20 (alive) / 4 / 0 | 119 111 190 276 277 368 | 19.3 / 4 / 7 | 117 241 257 280 299 395 |
| 9 | 14.3 / 4 / 6 | 101 148 140 168 226 274 | 13.7 / 5 / 6 | 101 316 283 254 305 446 |
| 10 | 11.7 / 5 / 5 | 144 118 147 168 198 257 | 10.7 / 1 / 6 | 82 39 47 81 75 - |
| 11 | 20 (alive) / 4 / 3 | 100 171 159 112 250 312 | 18.7 / 4 / 7 | 106 157 160 194 273 301 |
| 12 | 20 (alive) / 4 / 2 | 104 109 76 134 229 344 | 17.3 / 5 / 6 | 108 111 99 118 175 231 |
| 13 | 16.8 / 4 / 6 | 161 180 211 199 345 360 | 16.6 / 3 / 8 | 105 239 200 296 235 261 |

| | days, median | days, mean | alive at 20 | deaths | rounds at attack 10, median |
|---|---|---|---|---|---|
| before | 14.3 | 15.4 | 4 | 59 | 230 |
| after | 14.3 (100 %) | 13.6 | 1 | 73 | 254 (110 %) |

Agreed was a median of at least 90 % and at least 85 % of the rounds, so neither batches nor pace were changed. The mean is lower
because seeds 3, 4 and 5 were lost before day 8, which happened to none of the old ones. Fourteen fresh seeds (71 to 84) of eight days
a side say that this was chance: lost 1 of 14 before and 2 of 14 after, 21 deaths before and 14 after, 238 and 277 rounds at attack 10.
Fewer alive at day 20 (1 against 4 of 13) is not explained; with so few runs it may be chance as well.

## A run that was going on

The run on prod had ended (everybody dead on day 4), so there was nothing to continue. Instead three runs of the old code were saved on
day 7 and continued for five days with both versions:

| save | before | after |
|---|---|---|
| 61 | alive, nobody died | alive, nobody died |
| 62 | lost after 1.4 days | alive, nobody died |
| 63 | alive, 1 died | alive, 1 died |
