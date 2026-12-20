# Story Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** A story mode beside Horde with one original story, "Quiet Hours", that an LLM can play to its end.

**Architecture:** A story is a data file (`shared/stories/`). `StoryRunner` runs it on a normal
`World` and talks to the client through one message each way. What the world looks like follows
from the saved flags, so a checkpoint is a small piece of JSON. `pilot.js` plays through the same
handlers as a person.

**Tech Stack:** node 22, `node --test`, three.js, vite. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-20-story-mode-design.md`

## Global Constraints

- The story is original: its own title, people, place, plot and lines.
- Single player; a room per account; saved at every goal; dying goes back to the last one.
- Named people are knocked down, never killed, outside the endings.
- Lure 20 s; repeller 6 m for 8 s, weaker with each use. Neither enters recipes or loot tables.
- All dialogue is written. At most 400 model calls per LLM playthrough. The model never sets flags.

## Review Focus

- Death in the middle of a siege: the checkpoint comes back complete (Task 2).
- Reloading the page during a conversation or a trial: nothing is lost or stuck (Task 2).
- The subject breaks out: the trial can be repeated (Task 3).
- The player leaves things behind in the village: the story still goes on (Task 1).
- Two tabs with one account: one room, one story (Task 4).

### Task 1: The story and its world
Files: `shared/stories/index.js`, `shared/stories/quietHours.js`, `shared/worldgen.js`
(`generateStoryWorld(story)`), `test/story.test.js`.
- [x] Test: `check(story)` finds no goal, answer, person, place, object or flag that leads nowhere

### Task 2: The runner
Files: `server/story/StoryRunner.js`, `server/story/saves.js`, hooks in `World.js`, `Zombie.js`, `combat.js`, `survivorAI.js`.
Produces: `new StoryRunner(world, story, { state, onSave, respawn })`, `.handle(h, msg)`, `.tick(dt)`, `.view()`, `.spawnPlayer(connId)`.
- [x] Tests: goals in order, conversation conditions, checkpoint round trip, death, nobody named dies

### Task 3: Trials and tools
Files: `server/story/trials.js`, `server/story/tools.js`.
- [x] Tests: each trial can be solved by its readings alone, overload breaks out and recovers, lure and repeller move zombies

### Task 4: Playthrough and server
Files: `server/story/pilot.js`, `scripts/story-play.mjs`, `server/index.js`, `shared/protocol.js`.
- [x] Tests: one scripted run per ending, start to finish

### Task 5: The client
Files: `client/story.html`, `client/story/`, `client/main.js`, `client/ui/devbar.js`, `vite.config.js`.
- [x] Selection, dialogue, goals, journal, trial desk; pictures from the real client

### Task 6: The LLM playthrough, documentation, deploy
