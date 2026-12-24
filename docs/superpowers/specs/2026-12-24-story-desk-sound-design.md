# The trial desk plays the tone one has set (#41)

Small change, story mode only. From bug report `e42kf`: "the device should produce an actual sound in the pitch and
modulation". By modulation Alex means the switches of the desk, not a new control.

**Why:** one sits at an instrument, turns its knobs, presses Play, and hears nothing. Afterwards every knob is
audible, and each sound belongs to the reading that follows it.

## What one hears

Each press of Play (button or Enter) gives one burst: about 2 s of tone, or four thuds of the thumper, with a soft
start and end. Pressing again cuts the old one off and starts anew.

| Setting | Heard |
|---|---|
| Pitch, 20 to 400 Hz | that frequency; the lower, the more overtones, so that small loudspeakers have something to play |
| Loudness 1 to 5 | five clearly different steps; 5 stays comfortable on headphones |
| Speaker left, right, back | from that side of the cell, the back one further away and quieter |
| Pen muffled | the same sound, dull and quieter |
| Thumper | slow heavy thuds on the floor, no tone |
| Lamp | a small click when it is switched, the tone does not change |

- The second trial has no pitch slider. It uses the pitch found in the first one (`secret.draw`), which the player
  has already written down by then, so nothing is given away.
- The third has no choice of speaker: always the left one, as the rules already have it.
- It sounds only when the server takes the attempt too: not after the trial is solved, not after a breakout.
- It ends (fading, no click) on getting up, walking away, solving the chapter's goal, or the ending.
- While somebody speaks it steps back, as hum and horn do.
- An overtone is never louder than makes the set pitch hard to tell: a step of the slider must be heard as higher or
  lower over the whole range.

## Approaches

- **A burst per Play** (Alex's choice): sound and reading belong together, and it does not tire.
- Live while the sliders move: more of an instrument, but a constant tone tires, talks over Edda, and the dead one
  would only react on Play.
- Recordings: 39 pitches times the switches, for something a few oscillators do exactly.

## Where

- `client/audio/sfx.js`: the desk's sound beside `hum` and `horn`, with one burst at a time and a way to stop it.
- `client/story/ui.js`: `_play`, `_leaveDesk`, the lamp switch, and the volume while it sounds. Side and distance come
  from `hear()` in `hearing.js`, from the player's body.
- `server/story/StoryRunner.js` / `trials.js`: the trial's view also says where its speakers stand, whether it broke,
  and in the second trial which pitch is played. The rules of the trials do not change.

## How to tell it works

Tests on `test/storySpeaker.js` with the real `StoryUI`: silent before Play; the set frequency sounds; louder steps;
left and right on their sides; muffled quieter; the thumper has thuds and no steady tone; only one burst at a time;
silent after getting up, after the end of the burst, and once solved. The second trial plays the found pitch.
How it sounds is for Alex to judge in the review, with headphones and with laptop loudspeakers.

## Not in here

A new modulation control, sounds of the dead one's reactions, lure and repeller, the lamp really going dark, new voice
lines, paid assets.
