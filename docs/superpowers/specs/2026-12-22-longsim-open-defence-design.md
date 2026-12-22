# /longsim: walls are a choice — design

Date: 2026-12-22. Follows `2026-12-22-longsim-leadership-design.md` (leaders, plans, groups, rules).

## Why

Alex wants the survivors to have maximal control over how they defend themselves: "shape their
personality, not the plan". Today the plan still comes out the same:

- before the first election every proposal comes from a template in code (`planOf`), which for four
  people can only draw a ~28 × 32 m rectangle;
- the code decides that there is a wall at all: `checkPlan` refuses anything without a closed ring
  and a gate, the prompt treats the wall as given;
- the elected leader usually never draws: a new leader only redraws when the plan is 1.5 days old,
  and the election comes 1.48 days after the founding.

Later Alex plans several houses and a house whose shape can be extended. This change must not make
that harder.

## Goals

1. **Per-side walls.** The leader draws the outline of the yard (rectilinear, 4–16 corners, as
   today) and says which sides of it get a wall: any of north, east, south, west, all of them, or
   none. Traps and the outer ring of barricades stay per side, along the same outline. Gates go only
   on walled runs.
2. **They may take things away.** A later plan may drop the wall, the traps or the barricades of
   any side; what stands there is torn down for half its material back (the existing `obsolete`
   path).
3. **Plans from the models from day 1.** At the founding each person's own model draws their
   proposal and each votes for one with their model. The character template (`planOf`) is only the
   fallback when no model answers (headless runs, offline, over the cap).
4. **Every new leader draws their own plan**, the first one included, and it is voted on as today.
5. **Protections follow what actually stands**, not the plan's polygon and its share built:
   "a zombie behind a wall is not close", "out through a gate", "fight from the wall", the zombies'
   aim points. An old wall keeps protecting until it is torn down.
6. **Ready for more buildings.** What the yard must contain and keep free comes from one list of
   footprints (today: the house and its four possible rooms). Checker, prompt, yard spots and the
   instinct plan read that list.

## Non-goals

- Building more houses or reshaping the house (only made possible later).
- Walls as free lines independent of the yard (approach B below).
- New kinds of defence pieces, new attack tactics, new UI beyond showing what is and is not walled.

## Anti-goals (a failure even if it works)

- A settlement with no wall or a half wall that gets stuck: people walking to gates that are not
  there, waiting for a "closed ring" that never comes, NaN shares, jobs that never finish.
- Losing the protections of a standing wall because a plan on paper changed (review finding #3).
- The model being steered back to a closed ring by the prompt's wording.
- Headless runs with the default (instinct) plan behaving worse than today.

## Approaches

- **A. Yard outline + per-side walls (chosen).** The plan keeps one outline polygon; a run is walled
  when its side is in `wall.sides`. All geometry stays, every place that asks "the wall" learns
  "this side may have none". The model draws one shape and ticks sides. Protections switch to
  standing pieces, which works for any shape.
- **B. Free wall segments, separate from the yard.** Most flexible (a wall round a garden only, two
  compounds later), but every inside/outside question becomes a flood over arbitrary lines and the
  model draws two shapes. Not now; A with footprints and standing-piece checks leaves the way open.
- **C. All or nothing** (a closed ring or none). Alex chose per-side instead.

## The design

### The plan

```
{ wall: { corners: [[x,z],...], sides: ['north','east'] | ['all'] | [], gates: [[x,z],...], loopholes: 3 },
  traps: { sides, rows }, outer: { distance, sides } | null, gardens, barrels, towers, order, why }
```

- `corners` is the outline of the yard, required as today (rectilinear, 4–16 corners, no corner past
  `AREA`, every footprint with room to walk round inside it). Without corners the checker draws a
  box round the footprints with 3 m to spare.
- `sides` missing = `['all']` (old saves and the old prompt keep working). A run is walled when the
  side it faces (its outward normal, `sideOf`) is listed. A notch's inner runs face sides too.
- Gates: only on walled runs. A closed wall (every run walled) needs at least one gate, as today; a
  partial wall needs none (one can walk round it). Gates asked for on unwalled runs are dropped with
  a note.
- `MAX_WALL` counts only walled runs. Traps and outer ring as today, along the outline, per side.
- *(my call)* The outer ring leaves a way open in front of every gate, as today, and on every side
  of the outline that has no gate also one in the middle of that side, where the main street
  leaves. So a ring of barricades never seals anybody in, with or without a wall.
- An empty plan (no wall, no traps, no outer) is valid.

### Footprints

`footprintsOf(world)` in `defence.js` (or a small module of its own): a list of rectangles with
their doors, from what stands — today the house and the annex rooms that could be added
(`HOME.annexes`). `CORE` becomes the bounding box of that list plus walking room. `checkPlan(raw,
{ footprints })` checks that each footprint lies inside the outline; `perimeterOf` keeps beds,
barrels, towers and the gate lanes off every footprint and in front of every door. The leader's
prompt describes the footprints from that list instead of the fixed "x -11 to 11, z -14 to 14".

### The yard stays the outline *(my call)*

Everything this design does not move to standing pieces keeps reading the outline: where things are
put, which work counts as outside and waits for a safe moment (`beyond`, `safeOut`), the curfew rule
("outside the walls" means outside the yard), the traffic map. A village without a wall has a yard
like any other, only nothing closes it. The zombies counted as "inside" for the night stance are
those inside the outline; with no wall that side is defended from the house anyway.

### What stands, not what is planned

`Plans` gets a view of the standing wall: every palisade, loophole and gate of the plan and of
`obsolete`, refreshed when structures change (at most once a second).

- `enclosed()`: does what stands close a ring round the house? A flood over a 1 m grid from the
  house, closed gates block, bounded a few metres past `AREA`. When enclosed, the flood is "inside
  the wall" for the protections below.
- `wallBetween(h, z)`: a standing stretch of wall crosses the line between them, and its ends are at
  least 4 m from the crossing (one cannot step round it) — or the flood says one is enclosed and the
  other is not.
- `gateOnTheWay` and `_aroundTheWall` work only when `enclosed()`, with the gates that stand on the
  enclosing ring (plan or obsolete). With an open or partial wall, the path search leads.
  The outer ring's guidance follows the current plan's outer ring while it stands (as today).
- The defence at night (`walled`, `posts(side)`): from the wall where loopholes stand on that side,
  from the house windows where none do. A side with no wall is defended from the house.
- The zombies' aim points (`_order`): standing pieces on their side; where nothing stands, straight
  at the people (that path exists already).
- `share()` and `side(s).share` with nothing planned are 1 (nothing left to build) and the texts
  say "no wall" there, never "100% of the wall".

### Taking things away

`setPlan` already marks ring, trap and outer pieces the new plan does not want as `obsolete`, and
the autopilot tears them down once the new wall is closed (or when wood is short). With a plan that
has no wall, or drops a side, "the new wall is closed" is true at once, so they come down at once —
the side the last attack came from last. The prompt tells the leader that dropping something tears
it down for half the material.

### The founding: plans from the models

- A fresh run that will have minds starts with an **empty plan** and a founding talk
  (`founding: 'models'` from the manager). Each person's own model is asked how they would defend
  the place (the defence prompt, with their character, "nobody leads yet"). Answers go through
  `checkPlan`; one that cannot be built gets the errors once, as the leader does. A missing or
  unusable answer is that person's `planOf`.
- Then each votes with their model for one proposal ("N|WHY", the proposals in words, their own
  marked); a silent voter votes by `fit`. Most votes wins, ties by `fit` of all. The log says who
  proposed what and who voted for what, as the election does.
- Without minds (headless), offline, or no plan after 120 s of game time: the instinct founding as
  today, at once.
- A run saved during the founding talk asks again after a restart (or goes by instinct).

### Leaders

- `crown`: `wantPlan = old !== h` (every new leader, the first included). The 1.5-day `REPLAN` wait
  only holds for a leader replanning their own plan, and `lastPlan` is set at the founding (review #5).
- `designDefence`: when the model gives nothing, the instinct plan is proposed only if `wouldChange`
  says so (review #7), as `_leadByInstinct` does.
- The defence prompt says plainly: a wall per side or none, traps and barricades per side or none,
  what each costs and gives, and that dropping something tears it down. No wording that presents a
  closed ring as the default. It also states the 140 m limit (review minor 5).

### Instinct (the fallback)

`planOf` emits the new schema with `sides: ['all']` — the fallback stays a full wall, so headless
runs keep today's behaviour. It reads footprints instead of `CORE`.

### Words and page

- `describePlan`: "a wall on the north and east side (26 m)", "no wall", per side what has traps or
  barricades.
- Leader, battle and plan-vote prompts: per side "closed / has holes / open / no wall".
- Page (Plan tab): per side "no wall planned" rows; on the ground the outline is drawn solid where
  walled, faint dashed where not; gates as today.

### The run on prod

Alex's decision: the running settlement is ended at the deploy and a fresh run is started, so the
new founding (plans from the models) is what he watches. No migration of a running village is
needed beyond old saves still loading (`sides` missing = all).

## Tests and checks

- Unit: checkPlan with sides none/partial/all, gates on unwalled runs dropped, a closed wall without
  gate refused, MAX_WALL over walled runs only, old plans without `sides`, footprints outside the
  outline refused.
- Whole runs headless: a village with no wall and one with two walled sides live two days without
  stuck jobs, NaN or gate walks; dropping a wall tears it down; a new wall line keeps `wallBetween`,
  the night stance and the gate guidance of the old wall until it is gone (review #3 probe).
- Founding with fake minds: proposals from the models, a vote, the winner built; a garbled answer
  falls back to that person's instinct; no minds = instinct at once.
- Every new leader draws (fake minds), the first one included.
- Headless comparison before and after on a few seeds (default plan unchanged in kind).
- Real models in a throwaway container on prod (data volume read-only): a founding and a leader's
  plan, to see whether they use the new freedom.

## Left to the builder

The flood's grid and bounds, the exact refresh of the standing-wall view, prompt wording within the
rules above, how the page draws unwalled runs, test seeds.
