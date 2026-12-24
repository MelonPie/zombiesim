# A real jump, and climbing with the hands (#47)

From bug report `qaqx5`: "jumping feels like hovering up it should be more natural with fast acceleration in the
beginning and slower afterwards". Every mode with players: Survival, horde, story.

**Why it hovers:** the jump is 1.2 m high under real gravity, so it takes a whole second, and the browser glides after
the server's height, which swallows the push: 0.1 s after takeoff one sees 0.15 m.

**What Alex wants:** a jump as in the real world, and hands for what is too high for it. Space in front of something one
can climb climbs it, Space anywhere else jumps. Never by just walking into it.

**It would have failed if** one still floats up, climbs by accident, gets into places that were closed before, or can no
longer get onto what could be reached before (cars, low containers, beds, window sills).

## The jump

- Gravity stays 9.8, the number grenades use too. About 0.5 m high, about 0.65 s in the air (`JUMP_SPEED` 3.5;
  the comment there says 1.4 m, which was never true).
- Space is sent at once instead of with the next input message (up to 0.05 s later).
- In the air the browser shows the height the server sent, in a straight line from one update to the next, for one's own
  body and for other players. Walking, stairs and everything else keep the gliding.
- A jump no longer pulls anybody up onto things. Today the feet find a hold 0.55 m above themselves in the air, so
  one snaps onto a car. New: in the air one lands on what is under the feet, or on what one could have walked onto from
  where the jump began (stairs, slopes). The rest is climbing.

## The climb

- **Starts** on Space, standing on the ground, not on a ladder or seat, with an edge at most 0.6 m ahead in the direction
  one looks. If any condition fails, it is an ordinary jump.
- **What:** blocks of buildings, cars, containers, beds and raised beds, the furniture of story mode; tops 0.4 to 1.7 m
  above the feet. Containers and furniture above 1.2 m stay off limits as today (fridge, locker, shelf). So do placed
  walls, gates, bars and fences: nobody can stand on those now either. Ground needs no climbing, one walks up it.
- **Room:** the body has to fit above where one stands, on the way over the edge, and on top. If it only fits crouched
  (a window without its glass: 1.5 m), one goes into a crouch. A whole pane, a shut door or bars in the way: no climb.
- **How long:** 0.4 s at 0.6 m and below, rising evenly to 0.9 s at 1.7 m. First up along the edge, then over it. It ends
  on one's feet, clear of the edge.
- **Meanwhile** one can look around, but not walk or turn back. Hands are busy: no shooting, hitting, placing, eating,
  searching or sitting down. A running reload is broken off, as when switching weapons.
- **Bites and shots** hurt as usual and do not throw anybody off. The dead can reach whoever climbs.
- **It breaks off** when the thing is gone or the way is shut in the middle of it: one falls from where one is. Death,
  a new body or being put somewhere else ends it too. Nobody is ever left inside anything.
- Neighbours do not push a climber, as on ladders.

## What one sees

- **First person:** the weapon sinks out of view, two gloved hands with sleeves take hold of the edge and stay on that
  spot of the world while the eyes rise past it; then they let go and the weapon comes back. Made in code.
- **Others, and third person:** the character reaches for the edge, pulls up, brings a knee over and stands. A pose in
  code on the base that sitting and lying use (`RestPose`), no Meshy credits. Rigs without the bones just move up.
- No sound and no text for it (the game lists its keys nowhere).

## Approaches

- **A. The server runs the climb as a short move of its own** (Alex's choice): it finds the edge, checks the room, moves the
  body and tells every browser where the edge is and how far along one is. Most work, but nobody ends up inside
  something and everybody sees the same.
- B. A stronger jump in front of things, hands only as a picture: little work, but one still floats up.
- C. The browser moves, the server puts one on top at the end: starts at once, but for up to 0.9 s the server has the
  body elsewhere, so bites land in the wrong place.
- Also dropped: a stronger gravity for players (18) with today's height. Many games do that; with climbing it is not needed.

## Where

- `server/mantle.js`, new: find the edge, move, break off. Its state is `h.mantle`; `h.climb` is the ladder of the AI.
- `server/World.js`: jump and landing in `applyControlledInput`, a line in the state message, the actions that need hands.
- `shared/constants.js`: the numbers above in `PLAYER` and a `MANTLE` of its own.
- `client/render/straight.js`, new, and `entities.js` (height in the air), `client/render/climb.js` (pose), `client/render/climbHands.js` (hands),
  `client/main.js` (Space at once).

## Not in this

Grabbing an edge in mid-air, climbing down, crew and zombies climbing, sounds, fall damage, animation clips.

## How to tell it works

- Headless: height and time of the jump; every kind of thing climbed from all sides; fridge, locker, whole pane, fence and
  low ceiling refused; never inside anything at any tick; a window ends in a crouch; the thing breaks in the middle;
  no shot while climbing. The tests that jump onto things today climb instead and reach the same ones.
- The height shown in the air, from recorded updates: at least 0.25 m 0.1 s after the first one, and never above or below
  what the server sent.
- In the real client: pictures of the hands on a crate, a car and a window sill, and of somebody else climbing, on the issue.
- Report `qaqx5` marked solved, a section in `CLAUDE.md`.
