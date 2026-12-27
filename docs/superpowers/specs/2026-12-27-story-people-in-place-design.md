# Story: people are in place before a goal needs them (#71)

Alex picked approach A on 2026-12-27.

## Why

Report `dvkib`: people rush to where the quest needs them. Dr. Edda sprints into the laboratory so that one can tell
her the results, although she would have stayed there to observe the experiment. `begin()` in `StoryRunner.js` calls
somebody home only when their goal begins, and at a run.

## What one sees

- Whoever the current goal needs, and whoever is needed next in the chapter, goes home at a walk and stays within
  about 3 m. "Next" is worked out from the flags and skips goals that need nobody: Pavel is in the kitchen during
  the supply run, Henning in the workshop during the search for the hum.
- A trial has an `observer`, Edda. That counts as needing her: she is in the laboratory from the catching of the
  zombie on, and through all three trials.
- Everybody walks. Only a siege (`hold`), the flight and danger make them run.
- At the start of a chapter the clock jumps by hours. Whoever the player can see neither now nor at the new place is
  there at once, the others walk. Whoever is needed and still on the way is put there once the player has not
  seen them for 2 seconds.

## Approaches

- **A, picked:** put in place if unseen, else walk. The hours that pass explain it.
- B, everybody walks: nobody ever jumps, but the player often arrives before Miriam.
- C, everybody is put in place: always right, but people vanish before one's eyes.

## Not changed

At most `STORY.TRIPS` stroll at once (#43); Emre and Henning wait at the cage and lead the zombie (#38); Pavel guards the
shutter (#40); the marker follows the person. No new saved state: a reload puts everybody home as before.

## Calls made by Claude

- "Unseen" is a line of sight to head and both shoulders, whichever way the player looks, without a limit of distance.
- `STORY.NEAR` 3 m, `STORY.LOST` 2 s.
- The browser draws a body that jumped more than 3 m (8 m flying) at its new place at once. Today it glides there in a
  third of a second, through walls and perhaps across the view.
