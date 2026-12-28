# A loading screen until the world is built (#79)

Agreed with Alex on 2026-12-28. Bug report `s1sb9`.

## Why

Whoever joins stands in a half-built world: trees, chests and people hang in the air, the ground below them is missing. Alex
wants a screen as in Skyrim: a picture from the game, a dry and obvious hint, a bar, and "only when the world is finished i
should go into the game".

It is not the downloads. The game connects only after all models (46, 18 MB) and block textures have loaded or failed; the
screenshot shows the models with their textures and no ground. The ground is computed in the browser after `WELCOME`, nearest
first, 5 ms a frame (`BUILD_BUDGET_MS`). All 317 chunks within 80 m are 0.5 to 0.7 s of work (measured in node on a Xeon
E5-2660, without graphics), stretched over 120 to 170 frames. Alex's laptop (Intel HD 400) has few frames a second.

## What it does

- One screen in Survival, Waves and Story, from the first download to a click: downloads, connecting, building. In front of it,
  where needed, the name prompt and the choice of a story.
- A picture fills the screen, a hint below it, a bar and a line saying what is going on. Every 8 s another picture and another
  hint, in random order, none twice before all were there.
- Finished means: everything within the draw distance is built, and it has been drawn once all round, so that the first look
  round does not stutter. Then the line says **Click to enter**. The click anywhere enters and captures the mouse.
- While it is up: no sound, no message of the game, no key or click that reaches it. The intro of a story begins after the click.
- 60 s without any progress in downloading or building: it goes on without the rest. A slow download that moves is never cut off.
  Waiting for the server has no limit, there is nothing to enter; after 10 s the line says so.
- It also comes after a game over in Waves and after "start the map over", because the page loads again there. Not after a
  death, nor after a connection that was lost for a moment.

### On the server: arriving

A body whose player has not clicked yet is *arriving*:

- the dead do not know of it, nothing hurts, pushes or moves it, hunger and air stand still;
- it does not count for the night (whoever is in bed need not wait for it), for the wandering dead, for the leaders of the horde,
  for the size of a wave, or as somebody still standing in a wave;
- the server takes nothing from its player but the message that they enter;
- others see it standing there with "joining…" over its head;
- there is no limit to it.

A room of Waves or Story in which everybody is arriving stands still, so countdown and story begin with the click. With
somebody playing in Waves it goes on. Survival never stands still.

## Approaches

- **A, chosen: the body is there and marked as arriving.** The page knows from the start where one will stand and builds just that.
- B: the body is made at the click. The server chooses the place on joining (a crew member or a safe house), it would have to
  reserve one that may be gone by then. More change in all three modes for little gain.
- C: only the picture. One can be bitten to death behind it.

Entering by itself was turned down: hints vanish in mid-sentence, the game starts while one looks elsewhere, and the browser wants a
click for the mouse anyway.

## The hints, word for word

Mixed on purpose: most are obvious and dead serious, some (★, not shown as such) are useful in the same tone.

Everywhere:
1. If you get hit too many times, you die.
2. Zombies are not your friends.
3. Doors work better when closed.
4. An empty gun is mostly a handle.
5. Being alive is an advantage. Try to keep it.
6. Breathing under water is not recommended.
7. Standing next to your own grenade is a decision.
8. Dark places are dark. A torch helps.
9. The dead do not negotiate.
10. Walking into a wall does not open it.
11. ★ Shots are loud. The dead are not deaf.
12. ★ A crossbow is silent. Whoever you hit with it is not.
13. ★ Hold C to crouch. Low gaps are low.
14. ★ Space gets you onto a car. You cannot shoot while climbing.
15. ★ Some of the fallen get up again. Look back now and then.

Survival:
1. Food helps against hunger.
2. A house with zombies in it is not empty.
3. Deer run away. It is not personal.
4. Looking at the map does not stop zombies.
5. ★ Raw meat is raw. A campfire changes that.
6. ★ If you are starving, nothing heals by itself. Eat.
7. ★ The night is over sooner if everybody goes to bed.

Waves:
1. More zombies are worse than fewer zombies.
2. After the wave is before the wave.
3. The fortress has four sides. They know all of them.
4. ★ The zombies have a plan. You can read it on the right.
5. ★ A door lasts half as long as a wall. They know that too.
6. ★ If you go down, you are back when the wave is cleared. Somebody has to clear it.

Story:
1. The zombie is in the cage for a reason.
2. What people tell you may turn out to matter.
3. If you die, you go back to the last goal. Nobody will mention it.
4. ★ The top left says what to do. Doing it helps.
5. ★ Do not get close to the zombie on the poles. It bites.

## Pictures

Four new ones for each mode, taken from the running game without any HUD, 1920x1080 webp of at most 200 KB each:
`client/public/loading/{survival,horde,story}-{1..4}.webp`. No picture of a story gives away an ending. Until the first one is
there the dark background shows; the pictures never hold anything up.

## Not part of it

`/longsim`, `/debug` and the test pages. Faster building while playing. A screen after death. Recorded voices for the hints.

## Left to the builder

Look of the screen within the sketch (picture full size, darkened towards the bottom, hint in large letters, thin bar below, in
the colours of the main menu), the fade between pictures, scenes and angles of the pictures.
