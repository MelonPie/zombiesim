# Story mode and "Quiet Hours": design

Part 2 of 2. Needs `2026-12-20-multi-floor-pathfinding-design.md`.
Calls marked **(call)** were not discussed; they are the builder's and can be changed.

## Why

Alex wants to play through a story: people to talk to, objects to use, missions on the
surface, hordes to hold off, and a doctor's experiments on the dead as a central part.
It sits beside Horde, opens with a choice of stories, and has one story for now.
At the end an LLM plays the main character from start to finish.

The story is an original one with its own title, people, place, plot and lines.

## Goals

- One complete story, about 45 to 60 minutes, with three endings.
- A second story is a new data file, not new engine code.
- Proof that it can be finished, by script for every ending and by an LLM once.

## Non-goals

- No co-op in story mode for now **(call)**: every player gets a room of their own.
- No model talks to the player. All dialogue is written.
- No voice acting, no cutscenes away from the player's view.

## What would make it a failure

- A player can get stuck with no way to go on.
- The experiments are only text instead of something you do.

## Approaches

- **A, chosen: stories as data, run by a small engine.** Costs an engine first, pays off from
  the second story on.
- B: code this story directly. Quicker once, and the next one starts over.

## The story

An old missile silo in the Eifel, for years a small museum. Eleven stranded civilians spend
the winter in it. You are **Juna Brandt**, the technician.

| Person | Who they are |
|---|---|
| Dr. Edda Reimann | hearing specialist; studies what the dead hear |
| Henning Kroll | ran the museum, knows every pipe, hides that the air system is failing |
| Miriam Osei | drove the bus most of them came on, keeps the peace |
| Pavel Novak | cook, counts the food, wants the laboratory closed |
| Tilo and Ada Wirth | brother and sister, 19 and 17, the lookouts |

Four more live there without a part in the plot.

1. **Night shift.** The generator dies. Meet everyone, find the parts, get it going.
2. **Up top.** First supply run, to the village: fuel, a fuse, medicine. You cannot carry
   everything, and what you leave behind is missed later.
3. **Edda's bench.** Catch one of the dead with a snare and bring it down. First trial. It
   earns the **lure**.
4. **The hatch.** First siege, three waves. Barricades, lures, people at their posts.
5. **What they hear.** Second run, to a hearing clinic, for an amplifier. Two more trials
   earn the **repeller**. Pavel wants the trials stopped; you decide.
6. **The hum.** With Edda's recorder you follow a sound through the silo. It is the silo's
   own fans. They have been calling the dead all winter, and without them there is no air.
   Henning knew something was wrong. You decide who hears about it.
7. **Quiet hours.** The last siege, and the choice:
   - *Switch off* the fans and lead everyone out through the snow behind the repeller.
   - *Leave it running*, empty, as one huge lure, and get away while the dead come to it.
   - *Stay*: rebuild the fans to cancel their own sound. Only if all trials were done and
     the parts were brought home.

   Who lives depends on earlier choices.

## The experiments

You run them with your hands, in the laboratory, behind glass.

| Trial | What you do | What you learn |
|---|---|---|
| Threshold | set pitch and loudness on three speakers, watch where the subject turns | the pitch that draws them: the lure |
| Silence | cut light and air sound, then use the thumper | they feel vibration as well |
| Counter-tone | search the pitch that turns it away, without overloading it | the repeller |

The subject can break out if you push too hard. The **lure** draws the dead to it for 20 s.
The **repeller** keeps them 6 m away for 8 s, and works a little less each time, because they
get used to it. Both exist only in story mode and never enter the normal recipes or loot.

## How it plays

- `▶ Story` beside `▶ Horde` in the bar. `story.html` opens with the list of stories:
  *New game*, *Continue*, and the endings already seen.
- Top left: the current goal. `J` opens the journal with goals, notes and trial results.
- `E` on a person opens the dialogue: portrait name, text, up to four answers on keys 1-4.
  Walking away ends it. The order wheel stays for people who can be given orders.
- `E` on a story object uses it; some need an item or a few seconds of holding.

```
+----------------------------------------------+
| EDDA REIMANN                                 |
| It turned before I touched the dial.         |
| Something else in here is making a noise.    |
|                                              |
| 1  What kind of noise?                       |
| 2  Then we stop for tonight.                 |
+----------------------------------------------+
```

- Progress is saved per player at every chapter and goal. Dying returns you to the last one.
- Named people are knocked down, not killed, outside the moments the story decides **(call)**.

## Parts

    shared/stories/index.js        list of stories
    shared/stories/quietHours.js   people, places, objects, chapters, dialogue, endings
    shared/worldgen.js             generateStoryWorld: silo, village, clinic
    server/story/StoryRunner.js    goals, flags, triggers, checkpoints
    server/story/dialogue.js       conversations and their conditions
    server/story/trials.js         the three experiments
    server/story/tools.js          snare, lure, repeller
    server/story/saves.js          data/stories/
    server/story/pilot.js          carries out a playthrough with a player's own actions
    client/story.html, client/story/   selection, dialogue, goals, journal, trial desk
    scripts/story-play.mjs         the playthrough without a browser

**Kinds of goals:** go, talk, fetch, use, capture, trial, hold out, choose. Each chapter lists
goals, what starts them and what they set. A test walks every story file: every goal can be
reached, every answer leads somewhere, every person, place and object named exists.

**People** use the survivor AI with a home spot and a post per chapter. **Waves** reuse the
zombies and the pathfinder, with numbers per chapter; the silo has three levels.

**World.** The buried silo, a surface with the hatch, a village and the clinic, all within
pathfinding range of their own hordes.

## The LLM playthrough

The model gets what a player would know: the goal, where Juna is, who and what is near, health
and belt, and a numbered list of actions and answers. It picks one and says why. Code walks,
aims and presses the keys, through the same handlers as a real player: no teleporting, no
setting of flags, same damage.

- **Scripted:** fixed choices, no model, one run per ending. Part of the tests.
- **LLM:** one full run with the model set on /llm. The key is only on prod, so it runs there
  in a throwaway container and does not touch the live long simulation.

It passes when an ending is reached. The result is a readable transcript: each decision, the
reason, deaths, time per chapter. At most 400 model calls per run **(call)**. Bugs it finds are
fixed and the run is repeated.

## Proof

- Tests for the engine, dialogue, trials, tools, saves and the story file.
- The three scripted runs and the LLM run, start to finish.
- The opening, one dialogue, one trial and one siege in the real client, with screenshots.

## Constraints

Horde, the open world and the test pages stay as they are. `World` gets small hooks
(`world.story?.…`), like the long simulation.
