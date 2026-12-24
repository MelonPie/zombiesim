# Beds to lie down in (#27)

**Why.** Alex wants beds in the world that one can lie down in, as on the benches (#32), and in Survival a way to skip
the night: when all players lie in bed at the same time. The earlier agreement on #27 (a need for sleep, a second bar,
sleeping on the floor) is void: nobody gets tired. Hunger in Survival stays exactly as it is.

**Goals.** Beds in the bedrooms of Survival, in the fortress of the horde and in the bunker of the story; beds one can
build; players lie down and get up; crew of Survival lies down at night; all players in bed skip the night in Survival.

**Not wanted.** Any other effect: no tiredness, no bar, no healing, no lying on the floor. No change to hunger. No change
for the settlers of /longsim, nor to their village. The Survival world on prod must not be reset or moved about.

## Decided by Alex
- No tiredness. All players in bed at the same time skip the night (Survival); otherwise a bed is for the look.
- `E` lies down, the view is from the pillow; `E`, moving or a hit gets one up. Others see it.
- 4 wood and 2 cloth to build one, the price of the settlers.
- Crew without anything to do lie down in a free bed at night.
- Built as one more kind of seat.

## Approaches
1. **A bed is a kind of seat (chosen).** `server/seats.js` already does who has which place, free floor to get up onto,
   and waking by a blow or a key; `take` and `getUp` were written for this. One path for players and crew.
2. The sleep of the settlers (`h.asleep` in `Sim.js`): has a picture, but hangs on jobs and rest and knows nothing of
   keys, camera or places. It would be the benches a second time.

## How it works

**The place.** `shared/seats.js`: `seatOf` also knows structures of the type `bed`, with one place in the middle and
`lie: true`. The structure exists (`STRUCTURES.bed`, `bedBox`, look `bed` in `settlement.js`). `covered` and
`floorBeside` must not count the bed's own box as in the way; one gets up beside it, on a long side if that is free. In
/longsim nobody lies down this way.

**The body.** While lying it is in the square of the bed like somebody sitting: nothing moves or pushes it, zombies reach
and bite it from every side that is free. Weapon and torch are put away.

**The picture.** A `LiePose` beside `SitPose`, over the idle clip: flat on the back on top of the mattress, head at the
headboard, arms at the sides, the head turning a little to where the player looks. Rigs with other bones use what `down`
shows today. The camera of the player is at the pillow and looks around freely; third person shows the body. The prompt
is "**E** Lie down", offered only when the bed is looked at and free, as with sofas.

**Survival.** One bed for each bedroom where one fits.
- Chosen without `rng`, after `settle.js`, from what stands there: head to a wall, not in a doorway, not in front of a
  container, nothing cut off, every container still in reach. Nothing else in the world changes, `MAP_VERSION` stays.
- They are `layout.beds` and become structures marked `town` (`furnish.js`), ids `town:bed:<n>`. `_fixturesGone` and the
  short WORLD update have to know the list.
- An old save (without the mark `beds`) gets them once when it is loaded, except where players built something or a wall
  is gone. After that, one that was destroyed stays destroyed.
- The generator is shared with /longsim and the abandoned houses of the horde; neither gets beds.

**Horde.** Two beds in the sick room of the fortress, away from the outer walls 3.5 to 6.5 m from the middle (breaches).

**Story.** Four beds in the bunk room and two in the family room on the upper floor of the bunker, through
`dressing.js`. They stand clear of the ways, `haunts` and posts of its people, who do not use them.

**Building.** `BUILD_RECIPES.bed` in every mode, turned with `R`, checked at its real length by server and ghost. No
`about`. The settlers' own recipe in `longsimDefs.js` stays apart.

**Skipping the night, in Survival only.** While it is night (`dayPhase()` before 0.25 or after 0.75) and every player lies
in a bed, for 5 s without a break, the clock jumps to the next morning (`DAYCYCLE.START`).
- *Every player*: all connected ones with a living body. Spectators and those waiting to come back do not count; crew
  never does. Alone on the server, one is enough.
- Whoever lies down at night while others are up: all are told "2 of 3 players are in bed".
- Only the clock jumps (`world.dayOrigin`, which is saved). Zombies, hunger, gardens and everything else go on as if
  nothing had happened. A hit gets a player up and so breaks it off.
- All clients are told by the event `dayPhase`, which exists (`server/cheats.js`). Their screen goes dark for the last
  of the 5 s and comes back in the morning light. Players stay in bed until they get up; crew get up by themselves.
- By day a bed skips nothing.

**Crew, in Survival only.** In `survivorAI.js`, as the last thing before strolling: at night (`dayPhase()` before 0.25 or
after 0.75) whoever has no order, no post, no conversation and sees no zombie goes to the nearest free bed within 25 m
they can walk to, and lies down until morning. A bed that cannot be reached is not tried again that night. Lying down
costs them nothing: they look around as before and get up for a zombie, a call for help, an order, somebody who talks to
them, or a blow. `tickSeat` today throws out everybody without a player; that has to change for them.

## How to tell it works
- Tests: lying down and each way of getting up; one bed, one body; somebody in bed is bitten from the free sides; twelve
  seeds of Survival with most bedrooms (at least 80%) holding a bed, nothing out of reach, and every other thing where it
  was; an old save gets beds once; crew lie down at night and get up for each reason; the village of /longsim is
  unchanged for the same seeds; the night is skipped with one player and with three, not with two of three, not by day,
  not when one is hit in the 5 s, and hunger is the same before and after; all three endings of the story and the orders of the horde as before.
- In the real client: pictures of a bed in a house, the view from the pillow, and somebody else lying there.

## Left to the builder
Exact places in fortress and bunker, the numbers of pose and camera, how the generator hands over the rooms.
