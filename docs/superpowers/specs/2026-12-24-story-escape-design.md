# Story: the escape through the caves (#52)

## Intent

From Alex's bug report `l3ztw`: when the compound is overrun, some zombies simply appeared on the lift, and it was not
clear that one has to go down. It should be clear at once where to go, there should be a lot more of the dead, they
should come down once the player is at the bottom, the player opens the way out personally, and the top of the ladder
is the end of the story.

It should feel like a **run**: too many to kill, a few tense moments at the levers, then everybody runs.

**Not wanted:** a second siege, a goal that can become impossible, a scene in which the dead visibly appear from nowhere.
**Not touched:** the ending `stay`, the catching at the gates (`lock` goal), the siege, the texts of the endings.

## What happens

| | "loud" (after the siege, in the yard) | "off" (at the fans, below) |
|---|---|---|
| 1. Start | 25 of the dead come out of the wood in the north and gnaw at the fence, which holds for now | the same, unseen |
| 2. Call | "They're through! Down the stairs, to the tunnel!" | "They're through the fence! To the tunnel!" |
| 3. Break-in | as soon as the player is at the bottom of the lift | as soon as the player gets near the levers |

Then on both routes:

4. The lift brings eight, the rest take the stairs. The crew stands at the cage and shoots.
5. The player raises both gates at the levers. The first one raised also opens the bars of the cage.
6. Everybody runs through the caves, past the dead that live there, and up the old shaft.
7. At the top the story ends.

## Approaches

Measured headless (player standing at the levers, 8 on the lift and 22 from the north): the dead find the stairs by
themselves, the first are at the levers after 13 to 25 s, the lift group after 34 s, about 2 ms a tick. But the crew shot
all 30 within a minute, before one of them reached the player.

1. **They keep coming (Alex's choice).** The crew shoots, whoever falls is replaced, up to a total. Looks like an
   overrun, and the crew is useful without winning. Needs the most tuning.
2. One crowd of 30, the crew only runs. Predictable, but armed people who do not shoot look odd.
3. One crowd of 30, the crew runs out of ammunition. How hard it gets depends on how well they hit.

## The parts

### The dead
- `flight: { n: 25, total: 60, lift: 8 }`: `n` at a time, `total` over the whole scene. The five of the caves
  (`CAVE.N`) are extra.
- They start in the wood at `north`, never within sight on open ground, and walk to the north fence.
- **The fence and its gate hold until the break-in** (their hp stay up while waiting), however long they gnaw. Pieces the
  siege has cost stand again when the flight begins.
- **The break-in** comes when the player is below (`y < lift.down + 1.5`) and within 14 m of the foot of the lift or of
  the levers. Otherwise after 60 s, or once the player has been below for 25 s. Then the middle of the north fence falls,
  as today, and all of them hunt (`relentless`).
- **The lift group** is taken out of the crowd and put on the platform only while the player is below, where nobody sees
  it; then the lift goes down at once. If the break-in came by the 60 s, the lift stays up until the player is below.
  Until then nobody is on it. It stays locked for the player, as today.
- **Replacements** start at `north`, one at most every 1.5 s, while fewer than `n` are alive and `total` is not
  reached. None any more once the player is through the outer gate.

### The crew
- At the start they run (not `calm`) to places around `cagefront` and `cageside`, off the levers and out of the way
  to the cage, and defend themselves there. Whoever is knocked out gets up again, as everywhere in the story.
- Once both gates are up they follow the player.
- Nobody has to be up for the story to end. Everybody counts as saved.

### The calls
- Data in the story file, so that voice recording and tests find them: `calls`, each with `who`, `text` and `when` (`up`, `below`, `gates`, `open`: where
  the player is and what is done).
- At the start, then about every 12 s with another line while the player is still upstairs or away from the levers.
  Which line depends on where the player is, not on the route: after a death one is below on both. Lines:
  - "They're through! Down the stairs, to the tunnel!" (Tilo, up)
  - "Leave the yard! Everybody down!" (Miriam, up)
  - "They're through the fence! To the tunnel!" (Tilo, below)
  - "The levers! Get the gates up!" (Henning, at the cage)
  - "We'll hold them here. Open the gates!" (Miriam, at the cage)
  - "It's open! Run!" (Emre, both gates up)
- In the voice of whoever calls (`cast.voice`), as a bubble over their head, and on the screen as a message, because a
  bubble behind one's back is not seen. A call does not cut off Juna. Recorded with `scripts/voice-lines.mjs`.

### Gates and levers
- During the flight all gates are down at first, the cage is shut, and so is the old shaft. It opens once
  the player is in the caves: open from the start, the dead would climb down it towards the player. Those of the crowd still
  above ground at that moment are taken away, unseen.
- The levers work as in the catching goal, with two differences: no horn, and a raised gate stays up. Raising the first
  one, whichever it is, opens the bars of the cage as well.
- The panel shows the two gates only, and closes by itself when both are up.
- The caves hunt from the moment the outer gate is up; until then those in there live as usual.

### Goal, marker, end
- One goal `flee`, whose text and marker follow what has to be done next:
  1. upstairs: "They are through the fence. Down the stairs, to the cave gates" (marker `hatch`)
  2. below: "Raise both cave gates" (marker `levers`)
  3. both up: "Run! Through the caves and up the old shaft" (marker `ramp`, then `shafttop`)
- It is done at the top of the shaft, but only after having been in the caves (`through`), as today. Over the snow to the
  shaft is still no way out, and the message says so.
- Then the ending: `walkers` for "off", `lighthouse` for "loud". Their texts already tell of the ridge and the road.
- `walk` and `leave` are no longer played, but **their numbers stay taken**: a saved goal is a number, and
  `listenagain` has to stay number 6. A save standing at one of the two goes straight to its ending.
- Dying starts `flee` again, with everything as at its beginning. A saved `flee` starts anew under the new rules.

## Never impossible
- Too slow, or staying upstairs: they break in after 60 s, the way down stays the same.
- Everything of `total` shot: the scene goes on without them, the gates still have to be raised.
- Dead standing under a gate do not block raising it (only lowering is ever refused).
- Replacements stop, so nobody can be locked in by an endless stream.

## How to tell it works
- `test/story.bunker.test.js`: no zombie on the lift or inside the fence while the player is in the yard; break-in at the
  bottom and after 60 s; never more than `n` alive nor more than `total` in all (the caves apart); gates shut at first,
  the first lever opens the cage, a raised gate cannot be lowered, no horn; the top of the ladder ends the story in both
  endings; saves at goals 3 to 6; dying starts it afresh.
- `scripts/story-play.mjs --ending off|loud|stay` reaches its ending. The pilot raises the gates by the levers itself.
- **Pressure**, played by the pilot: at least one of the dead gets within 6 m of the player between the break-in and the
  ladder, on both routes, and at most 2 deaths per run. Tune `n`, `total` and the pause within 20 to 30, 50 to 80 and
  1 to 3 s, over five runs each.
- Tick: on average below 6 ms during the flight.
- `test/voice.test.js`: every call is recorded.
- Pictures from the real client: the crowd at the fence, the stand at the cage, the ending page at the top.
- Afterwards report `l3ztw` is marked solved.

## Left to the builder
Exact places of the crew, wording details of the goal texts, how the calls travel to the client, and the numbers within the
ranges above.
