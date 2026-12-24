# Story: the caught zombie is led from the cage to the laboratory (#38)

## Why

Today the caught zombie vanishes from the cage and stands in the cell of the laboratory a moment later.
Alex: "it should be more elaborate. one npc could grab it from the cage and bring it here. open the door from
this cage and put it in here." And: "they should have like a leash around zombies neck to pull them. like the
ones they use in the movie" (*Day of the Dead*: long poles with a collar around the neck).

## Decided by Alex

- The walk is something to watch. The player may walk along or go ahead. Nothing can fail.
- They really walk (approach A).
- A collar around the neck, on poles as in the film, no loose chain at the waist.

## Approaches

- **A, chosen:** Emre walks with the path search of people, the zombie follows in his steps. Looks real, and
  the zombie cannot get stuck because it never searches a way of its own.
- B: all three glide along points set by hand. Never jams, but walks through people and breaks with the map.
- C: the zombie walks by itself, lured. Liveliest, but hangs on corners, and then the story stands still.

## What happens

1. **Getting ready.** When the goal `catch` begins, Emre and Henning go to the outside of the cage bars
   (x < 6.5) and wait there, out of the way of the levers.
2. **At the cage.** One is in the cage and the inner gate is down: the goal `catch` is complete, as today. The
   zombie is NOT deleted; the same one, with the same look, is caught (`held`). The bars slide up, Emre puts
   the collar on, they come out, the bars come down.
3. **The walk**, about 63 m at about 2 m/s. Emre in front pulls with his pole, the zombie about 1.5 m behind
   him in his steps, Henning about 1.5 m behind it with a second pole on the same collar. It lurches from side to
   side, snaps, and groans now and then.
4. **At the cell.** The door slides up. Emre stops beside it, Henning pushes it in from behind. The poles come
   off, the chain on the wall goes on, the door comes down, both step back. The trial can begin.
5. Afterwards both go back to what they did before.

## Rules

- **No new goal.** The walk is the start of the goal `threshold`, so goal numbers in old saves still fit. While
  it lasts the goal says "Emre and Henning are bringing it to the laboratory" and points at the zombie. The trial desk
  stands there but does nothing yet.
- **A flag `delivered`** is set and saved when the cell is shut. A death or reload before that starts the walk
  again at the cage, with a zombie in it; nobody has to catch a second one. After it, the zombie stands in the cell
  at once. Saves that are already past `threshold` count as delivered.
- **It cannot be hurt or lost** on the poles (`held`), and attacks nobody. The other people ignore it.
- **They always arrive.** People in the way step aside. No progress for 4 s: the three pass through people until
  they are free. No progress for 15 s: they are put onto the next free part of the way. Somebody who is
  knocked down gets up first, the others wait.
- **Nobody is locked in.** The cell door does not come down while the player is inside or under it; Henning's side
  waits, and a message says so.
- **After a breakout** (a trial pushed too far): the cell door gives way and the zombie runs out through it instead of
  jumping through the bars. Once it is dead, Emre and Henning run to the cage, where the next one waits, and
  bring it the same way. The goal text says so. The trial starts afresh when it is in the cell. That takes about a
  minute instead of 8 s. The same holds for the trials of "What They Hear".
- `stopped` (the trials are called off) ends a walk as well: the zombie is gone, both are free.

## Where it goes

- `server/story/lead.js`, new: the convoy as one small state machine (`wait`, `collar`, `walk`, `cell`, `done`), with
  `tick(dt)` and `view()`. `StoryRunner` starts it, asks it and sets the flag. While it runs, `_live` leaves both alone.
- `server/story/dressing.js`: part of the west bars of the cell (x = 35) gets `shutter: 'cell'`, wide enough for a
  body; `Lock` knows `cell` beside `cage`. Bars must slide like the gates do (`userData.lift` in
  `client/render/assets.js`, today only for `shutter`).
- `server/story/StoryRunner.js`: `_lock`, `cage`, `_trial`, `objects`, `target`, `view`, `restore`.
- `client/story/ui.js`: two poles from the hands of Emre and Henning to the neck, and a collar; `_chain` ends at the
  collar instead of the waist. The view names the three ids. Their weapons are put away for the walk, and their arms
  reach for the pole.
- `shared/stories/quietHours.js`: the message after the catch. Edda's recorded line ("on a chain") stays, the cell
  has the chain.
- `server/story/pilot.js`: waits while the walk lasts.

## How to tell it works

Headless tests (`test/story.test.js`, `test/story.play.test.js`):
- after the catch the same zombie id arrives in the cell, never moving more than a step per tick, within 90 s;
- the same with the player standing in a doorway on the way, and with people crowding one;
- the bars and the cell door are shut afterwards, and the player is never locked in;
- a restore during the walk starts it again and ends in the cell; an old save past the trial has it in the cell;
- after a breakout the next one is brought and the trial can be solved;
- all three endings still play through.

In the browser: pictures of the collar and poles at the cage, in a doorway, and at the cell.

## Not part of it

The zombie tearing loose, an escort the player has to do, new voice lines, new models or paid assets, the desk between
trials (#37), Pavel at the door (#40), the jams of people in general (#43).
