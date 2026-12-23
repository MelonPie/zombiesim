# Zombies react to being shot, and to the sound of shots (#31)

Bug report `5gc11`: "Zombies ignore if i shoot at them. they should realize they are hurt from a
specific direction and head there."

## Why

A hit only takes health. The dead in the houses notice people within 10 m, so from further away they
can be shot one after the other for nothing. Shooting from a distance shall have a price, one that a
player can survive or run from.

## What happens (agreed with Alex)

| Trigger | Reaction |
|---|---|
| hit and still alive, by any weapon, the crossbow and towers included | rushes to where the shot was fired |
| hears a gun or an explosion within 25 m, whether anything was hit or not | rushes to where the sound came from |
| a zombie nearby suddenly rushes off | follows at walking pace |
| any of them sees a human | hunts them at a sprint, as today |
| gets there and finds nobody | looks around for a few seconds and stays there |

- Hit and sound are two independent triggers.
- They go to the PLACE of the shot, never to the shooter: shooting and moving away works.
- The crossbow makes no sound. Every gun is equally loud, a survivor's too.
- 25 m: a shot outside a house then reaches 4 zombies in a village (at most 11) and 8 in the town (at
  most 19), counted over the houses of six seeds. 40 m was 17 (40) in the town, too many.
- Every game mode has it, `/longsim` too, with the same rules and the same numbers.
- Nobody walks home after an alarm (Alex, on reading the first version).

## Approaches

1. **A state of its own, "alarmed"** (Alex's choice): a place, a pace, a time limit. All three triggers
   set it, seeing a human beats it.
2. The shooter becomes the target: least code, but the zombie would know where they are even after they
   slipped away.
3. The horde's orders (`z.order`): made for breaching walls, scored by `/battle`, and a hit would
   overwrite the leader's plan.

## Details (calls made while writing, not by Alex)

- `z.alarm = { x, z, y, pace, until, look? }`. Rush is `CHASE_SPEED`, follow is `MOVE_SPEED`. Numbers go into
  `ALARM` in `shared/constants.js`: `HEAR` 25 m, `FOLLOW` 8 m, `LOOK` 4 s, `MAX` 45 s.
- **Followers** are those within 8 m on the same floor when somebody starts to rush. They walk to the same
  place. They draw no followers of their own, or one shot would empty the town. A follower that is hit or
  hears a shot itself starts to rush.
- A new shot moves the place and starts the time again. A rush is never turned into a walk.
- **Asleep:** `World.tick` skips the dead with nobody within 40 m. Not while they are alarmed.
- **Leash:** none while alarmed. Whoever is outside its house when the alarm ends, or when it sees somebody,
  belongs to no house any more (`buildingId = null`), like the strays there are today: no leash, no way home. It
  still loses people beyond `AGGRO_RANGE` (14 m). Whoever is still in its own house then stays one of that house.
- **Nothing is gnawed on the way to a place.** They go by `findHumanPath`, like `moveHouse`, and stop as near as
  they get. Whom they notice there they hunt as today, walls included. Past the reach of a path search
  (70 m, a rifle has 80) they first go to a point on the way.
- **Afterwards** it stands where it ended up, and sleeps there when nobody is near. A house can be emptied this
  way, and then counts as safe.
- **Who ignores all this:** `relentless` ones, those with an `order`, on a ladder, `held`, and the story's
  `cave` dead (their gate puzzle depends on it) until the flight makes them relentless.
- **Towers:** a hit by one counts, its noise does not, or a base with a tower would be under attack for good.
  Animals still hear towers.
- **Explosions:** those hurt and those who hear it go to where it went off, not to who threw it.
- A shot that kills alarms nobody by itself, only by its sound. A silent kill stays silent.
- A projectile remembers where it was fired; the shooter may have moved when it lands.

## Risks

- `/longsim`: crowds coming out of houses killed looters before, and now the dead stay outside. Compare
  headless runs of the same seeds before and after and put the numbers on the issue. No numbers of its own for
  that mode: if settlements fall clearly earlier, Alex decides what to do.
- Tick time: many path searches at once. One a tick is enough, as in `moveHouse`.

## Not part of this

Different loudness per gun, silencers, footsteps, zombies calling each other by voice.

## How to tell it works

- Tests, headless: each row of the table above, a sleeper beyond 40 m, no leash while alarmed, no chain of followers, a
  crossbow kill that alarms nobody, the exceptions, nobody walking home afterwards.
- By hand in Survival: hit a zombie with the pistol from 30 m and stay: it comes. Move behind a house: it goes to
  where you stood. Shoot into the air in the town: those close by come out.
- Report `5gc11` is marked solved.
