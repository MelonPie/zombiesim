# Story mode: a bunker in a mine, like the film (#8)

Map: `2026-12-23-story-bunker-map.png` (to scale, a square is a metre; approved by Alex).
Lines marked **(call)** were not discussed; they are the builder's to change.

## Why

Alex wants to feel as if he were in the world of Romero's "Day of the Dead" (1985). Today the story
plays in a 44 x 28 m block of narrow concrete hallways, the dead are called down a straight ramp from
the snow, and there is no cave. Every choice here is judged by that feeling.

No floor plan of the film's set was found. From plot summaries (Wikipedia, filmsite.org): a fenced
compound with a landing pad and an open lift; below it a dining hall, quarters, a laboratory at the
end of a hallway with a cold room; fenced-off dark caves with the dead, fetched through a pen; the
technicians' camper with a patio far back in the cavern; a ladder up the missile silo as the way out.
Where the rooms lie relative to each other is our invention.

## Goals

- The whole underground redrawn as on the map, played from start to finish with all three endings.
- The dead are fetched from the caves they live in.
- In the two endings where people leave, the way out is through those caves.

Not wanted: names, people or lines of the film (our story, cast and title stay); a player who can get
stuck; old saves lost; Meshy credits spent. Not part of this: driving the cart, a helicopter that flies,
other game modes.

## Approaches

- **A, picked by Alex: redraw the whole underground.** All places, lamps and missions move.
- B: keep the silo and attach a cave. Less work, but only the cave would feel like the film.
- C: a second world beside the old one. Loses nothing, needs a whole new story with voices.

## The place

One buried building drawn from a plan, 80 x 60 m, two floors as today (`SILO`, `siloPlan()`,
`generateStoryWorld()`; the id `silo` stays). The numbers of the map are in the appendix.

- **Lift hall, dining hall and all caves are open through both floors** (7 m).
- **Rock.** A new material for floor, walls and ceiling of the caves, as hard as concrete. Walls and
  ceiling uneven by a voxel or so, never narrowing a way below what a body needs **(call)**.
- **Upper floor:** bunks, families, museum, and the control room with a window onto the lift hall.
- **Dressing:** camper with patio, string lights, deck chairs, a radio; crates and shelves of old files
  along the cavern; the golf cart in the tunnel (stands, cannot be driven); long tables in the dining
  hall; the chalk marks of the mine. Built in code like `client/render/car.js`. Large pieces are solid,
  on the server too.
- **Light:** the concrete part is lit as today, the cavern warm and sparse, the caves of the dead not at
  all: there one needs the flashlight. The fixed light pools stay as they are.

**Above.** A compound of chain-link fence, about x -15..19, z -20..-4, gate to the south, with the lift,
the exit of the stairs (x 14..16, z -8) and a landing pad. The pad is empty but for an old wreck
**(call)**, so that nobody wonders why they do not fly. The shaft comes out at (34, 21) under a hatch.

The building now lies under the farm and the edge of the clinic, and buildings may not overlap in plan:
move farm, clinic, village and their places clear of x -40..40, z -30..30. Trees may stand above the
caves. Every place has to stay within 70 m of where people set out for it (`MAX_DIST`). `bend` therefore
moves to about (-20, 38): from the shaft the old spot is 92 m away. `ways` follows.

## The lift

A 6 x 6 m platform at x -3..3, z -17..-11 that really moves, with whoever stands on it, about 12 s
**(call)**. Buttons on the platform and at both ends. It needs the flag `power`, so on the first night
there are only the stairs.

- When it is down, two steel doors close the opening flush with the ground: nobody falls in.
- It does not come down on somebody, and does not leave anybody hanging.
- During a siege it is locked at the top.
- Survivors and the dead never plan with it; they take the stairs. Where it stands is not saved:
  loading a goal puts it where that goal needs it.

## The missions

The names in `places` stay, only their positions change, so most of the story file is untouched.

- **Home.** Juna, Henning and Emre live at the camper; the first chapter starts there. Others: Pavel in
  the kitchen, families, Oskar and Lena in their rooms, Edda in the laboratory.
- **Fans** stand in their own room off the cavern, reachable without passing the dead.
- **Edda's Bench.** Four to six of the dead wander in the caves **(call)**; they are nobody's target
  and hunt nobody while the gates are shut. Levers and horn are beside the pen. The horn calls them to
  the outer gate one at a time, as the ramp does today; outer gate up, one into the chamber, down, inner
  gate up, and it stands in the cage behind the bars. The rules of `lock.js` stay, the lane now leads
  caves - chamber - cage. One in the cage is what completes the goal.
- **The trials** happen in the laboratory. With the flag `subject` the caught one stands there, chained to
  the wall behind bars, and the trial desk faces it. If it breaks out, another follows, as today.
- **Sieges** are fought in the compound. The fence is longer than the old ring and the lock no longer
  swallows any of the attackers: set numbers and posts so that the pilot holds it about as often as before.

## The way out

Chapter `quiet`, for the flags `off` and `loud`. New goals go in **after** `siege` and before `walk`, so
that a saved goal number still means a goal that fits.

1. `loud` holds the yard first, as today; `off` comes here right after the switch.
2. The fence gives way and the lift comes down with about eight of the dead on it **(call)**. Goal: get to
   the shaft. Both gates and the bars of the cage open, everybody follows Juna.
3. Through the dark caves, with those that live there in the way and the others behind.
4. Up the ladder. Reaching the top completes the goal; the followers count as safe **(call)**.
5. Then `walk` to the ridge or `leave` to the bend, as today.

It is a flight, not a fight: running with the flashlight and one use of the repeller must be enough.
Dying puts the player back at the beginning of the flight. The ending `stay` keeps its siege and never
opens the caves.

**Lines.** Everything else stays recorded. These no longer fit: `bench3` (rocket parts, tunnel), the last
sentence of `hatch1` (the lock swallows four of them), and object names and goal texts that say "freight
lock". Check the rest for places as well. New wording in the same voice, then `node scripts/voice-lines.mjs`.

## What the engine lacks

- `planned()` in `shared/voxel.js`: rock, and `roofHatches`, which it ignores today, for shaft and lift.
- Ladders in a drawn building, two floors high, as an exit in `server/planField.js` too.
- Ground that moves: whoever stands on the platform is carried, on server and client alike.
- The plan is 3.9 times as large. Measure the searches from the yard to every place; if they trip the
  budget, raise it for story mode only, as `nodesOf` does for the settlement.

## How to tell it works

- Tests: from the yard to every place and back; from the hall to the shaft and out; nobody gets from the
  caves to the rest while a gate is shut; the lift carries, waits, and is locked in a siege; a save of
  every chapter made before this change loads and can be finished.
- `test/story.play.test.js`: all three endings, `off` and `loud` through the caves.
- In the real client: ride the lift down, walk to the camper, catch one, flee. Pictures of lift hall,
  dining hall, camper, pen and caves on the issue. Report the frame time in the cavern before and after.
- CLAUDE.md: the story section describes the new place.

## Neighbours

#10 (lights that disappear) works on the same lamps: whoever comes second checks the other's numbers.
Its test should read the plan and not count on the old rooms.

## Appendix: the numbers of the map

Rectangles `x0, z0, x1, z1` in metres (end not included), north is -z. Small shifts are fine.

```python
# c = cave, s = stairs, # = solid. blob(centre x, centre z, radius x, radius z, phase)
def blob(cx,cz,rx,rz,s=0):
    for x in range(-39,39):
        for z in range(-29,29):
            a=math.atan2((z+.5-cz)/rz,(x+.5-cx)/rx)
            r=1+.09*math.sin(3*a+s)+.06*math.sin(5*a+2*s)
            if math.hypot((x+.5-cx)/rx,(z+.5-cz)/rz)<r and low[z+30][x+40]=='#': low[z+30][x+40]='c'
# concrete, lower floor
for r in [(-9,-22,9,-5),(-28,-22,-11,-8),(-11,-14,-9,-12),(-38,-22,-30,-12),(-30,-18,-28,-16),(-38,-10,-30,-3),(-35,-12,-33,-10),
 (9,-12,13,-10),(9,-7,32,-5),(24,-20,39,-9),(30,-9,32,-7),(18,-20,23,-11),(23,-13,24,-11),(34,-7,39,-1),(32,-6,34,-4),
 (-26,-5,-16,1),(-16,-3,-3,-1),(-26,3,-16,7),(-22,1,-20,3),(-14,1,-6,6),(-11,-1,-9,1),(-38,9,-33,17),(-33,12,-31,14)]: rect(low,*r)
rect(low,-3,-5,3,8,'c')
blob(-18,18,14.5,8.5,1); blob(0,13,6.5,6,2); rect(low,-6,13,-3,18,'c')
rect(low,6,11,18,15,'c')                    # cage and chamber
for b in [(24,13,6.5,7,0),(31,8,6,5,2),(32,21,6,6,1),(20,24,8,4,3),(27,15,8,3,1)]: blob(*b)
for p in [(22,12),(26,17),(31,8),(21,20),(30,14)]:
    for x in range(p[0],p[0]+2):
        for z in range(p[1],p[1]+2): low[z+30][x+40]='#'
# upper floor
for r in [(11,-23,38,-21),(11,-21,16,-19),(18,-19,24,-10),(20,-21,22,-19),(26,-19,32,-10),(28,-21,30,-19),(34,-19,39,-10),(35,-21,37,-19),
 (11,-26,13,-23),(6,-26,11,-24),(-6,-28,6,-23)]: rect(high,*r)
S1=(11,-19,13,-12); S2=(14,-19,16,-8)
rect(low,*S1,'s'); rect(high,*S1,'s'); rect(high,*S2,'s')
```
