# Limited breath under water (#61)

**Why.** Alex: staying under water for ever is unrealistic, one should drown after a while. Replaces the
decision of #36 that air does not run out.

**Goals.** A player who stays down runs out of air, notices it in time, and drowns if they do nothing.
**Not in it.** Crew, settlers, the dead and animals (they cannot dive or decide to come up); air as an item or
upgrade; slower diving; deeper lakes; sounds other players hear.
**Must not happen.** Losing air while floating at the surface, or dying without having seen why.

## Approaches

- A, a bar only: clear, little effect. B, dark edges and heartbeat only: realistic, but easy to misread, and
  silent with the sound off. **C, both: chosen by Alex.**

## The rule (server)

- `h.air`, seconds left, in a file of its own beside `hunger.js`, called from `World.tick`. Not `h.breath`: that is
  the sprint of the hungry. Every mode, no switch: where there is no water nothing happens.
- Only bodies with a living player in them. Under water means `waterTop` at the EYES (feet plus `EYE_HEIGHT`, or
  `CROUCH_EYE_HEIGHT` while `h.crouch`) is not null. So ducking in shallow water counts, floating does not.
- Numbers in a new `BREATH` in `shared/constants.js`: `AIR` 30 s, `REFILL` 3 s from empty to full, `DROWN` 10 s from
  full health to dead, `LOW` 8 s (when the warning begins). Claude's proposal; Alex saw all but `LOW` and did not object.
- At 0 health falls evenly and `lastDamage` is set, so nothing heals meanwhile. At 0 health `diedOf = 'drown'`; the
  rest is an ordinary death. Coming up in time stops the loss at once.
- `h.god`: air stays full. A new body, or one a player leaves, starts with full air. Air is not saved.
- It goes out in the state of a player as `lungs`, only while it is not full. Not as `air`: that field exists and
  means "in the air" (jumping).

## What one sees and hears (client, own player only)

- A light blue bar `air` under the health bar (and hunger, where there is one) while air is not full. It blinks
  below `LOW` and reads `NO AIR` at 0. On all three game pages.
- Below `LOW` the edges of the screen darken, more the less is left, and a heartbeat gets faster. Both end on
  coming up. At 0 a choking sound once a second.
- While drowning the choking replaces the usual `hurt` sound, which would play at every state message.
- A gasp on coming up with less than `LOW` left.
- All of it is worked out from `lungs` in the state, no new events. Nothing of it while dead or watching.
- Death says `YOU DROWNED`.

## How to tell it works

- Tests, in the pit of `test/swim.test.js`: air falls while diving and while ducking in shallow water, not while
  floating; back to full in 3 s; no loss of health before 30 s; dead about 10 s later with `diedOf` `drown`; coming up at
  half health survives; god mode, crew and zombies lose nothing.
- In the browser: dive in the village pond of Survival, watch bar, edges and sounds, come up; then drown once.
- Afterwards: CLAUDE.md ("Water slows, players swim"), and bug report `grhl4` marked solved on prod.

**Left to the builder:** exact colours, how dark the edges get, and the sounds (made with `tone` and `noise` in `sfx.js`).
