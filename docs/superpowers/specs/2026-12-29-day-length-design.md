# Game settings: how long day and night take (#87)

## Why

Alex wants to control on the settings page how long a day takes (bug report `diybi`). Today it is 600 s in every mode, half of it
night, fixed in `DAYCYCLE.LENGTH`. Needs #84, which builds `/settings`.

Not a goal: a setting per mode, changing `/longsim` (900 s, its food, water and attacks are balanced on it), or making the night
harder. Hunger, gardens, crafting and the 5 s in bed stay in seconds.

## Approaches

1. One number for the whole day: simplest, but a longer day brings a longer night.
2. **Day and night apart (Alex's choice).** Both the same gives the first. Server and browser need a small shared calculation.

## Decided by Alex

- Daylight and night are set apart, once for Survival, Waves and Story together. `/longsim` keeps its own.
- A change counts at once in running games. The time of day stays where it is and only goes on faster or slower.
- Each 1 to 60 minutes; 5 and 5 to begin with, as today.

## The setting

A third card on `/settings`:

```
Day and night
  Daylight  [ 5 ] minutes
  Night     [ 5 ] minutes      A full day takes 10 minutes.
  In Survival, Waves and Story, at once.
```

- Whole minutes. Saved when a field is left or Enter is pressed, not at every digit. What is out of range is not saved: the field
  shows the saved value again and says "1 to 60 minutes".
- `data/gameSettings.json` gets `"day": { "light": 5, "night": 5 }` beside `hidden`. Missing or broken means 5 and 5, without losing
  `hidden`, and the other way round.
- `GET /game-settings` answers with both. `POST` takes `hidden`, `day` or both, and leaves alone what is not in it; rubbish gets 400
  and changes nothing. The password lock of #84 covers it already.

## The clock

- Phases keep their meaning: 0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset. Daylight is 0.25 to 0.75, as `NIGHT` has it. Within each
  half the phase runs evenly, so nothing that asks for a phase changes.
- One pure module in `shared/` turns seconds since midnight into a phase and back, for given lengths. Server and browser both use it;
  nobody divides by `DAYCYCLE.LENGTH` any more. With 5 and 5 it gives exactly what there is today.
- `dayOrigin` stays the moment of a midnight. Everything that sets it (`World`, `turnClock`, the chapter times in `StoryRunner.js`)
  goes through the module.
- On a change every running world except that of `/longsim` works out its phase with the old lengths and `dayOrigin` anew with the
  new ones. Worlds made later start with the current lengths.
- A save carries the lengths its `dayOrigin` was made with; missing means 5 and 5. On loading the phase is worked out with those,
  then taken over with the current ones. `MAP_VERSION` stays.
- WELCOME carries the lengths beside `dayPhase`. A change is sent straight to the connected pages, phase and lengths together, and not
  as an event of the world: a room that stands still (nobody in it, or everybody arriving) would deliver an old time later. It
  counts during the loading screen too, and without the darkening of the screen that sleeping has.
- `world.day` is no day length in the game's sense but how long a carcass lies (600 s): it stays.

## How to tell it works

- Tests: the module with equal and unequal lengths (sunrise, noon, sunset, midnight, there and back, no jump at the borders); 5 and 5
  equals the old formula; the phase before and after a change is the same; a save from before, and one with other lengths, open at
  the time they were saved with; sleeping still ends at `DAYCYCLE.START`; settings kept, partly sent, broken; `/longsim` untouched.
- In the browser on the built server, two pages in Survival: set 1 and 1 on `/settings`; the sun does not jump on either page, and
  both see sunset at the same moment. Reload: still the same time. Set daylight 2 and night 1, and time both.
- On prod the setting stays at 5 and 5.

Afterwards: mark the report `diybi` solved, and add the setting to the entry on game settings in `CLAUDE.md`.

## Left to the builder

Names, wording, the look within that of `/settings`. The plan is written once #84 is Done, against the code as it is then.
