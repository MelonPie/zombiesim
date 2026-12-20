# Long time simulation (/longsim): design

Asked for on 2026-12-20, built overnight. Alex was asleep and said to take the
recommended option on every open question, so the calls marked **(call)** are mine.

## What it is for

A settlement of LLM survivors that lives for days on the server while nobody watches.
Alex opens the tab to see how far they got, what they decided, what they wished for, and
takes inventions back or lets them in. Success: they plan ahead, survive a long time,
and end up with a walled, self-sustaining place. Failure: dumb deaths, running out of
ammo, looting during a wave, or a page that cannot explain why something happened.

## Rules of the run

- One run at a time. Started and stopped on the page, ticks without viewers, ends when
  stopped or when everyone is dead. **(call)** It is saved every 20 s and resumes after a
  server restart, otherwise each deploy would kill it.
- Village: one furnished home in the middle, six houses around it with containers, pines
  in between. No roofs in the viewer.
- Four survivors with a leader. A newcomer about every 10 waves if there is food, sooner
  when somebody died **(call: 5 waves)**.
- Day and night, 15 minutes a day **(call)**. Waves come about once a day, mostly after
  dark, from a side picked by one zombie leader (LLM), growing slowly.
- Needs: hunger, sleep, bleeding. Long without sleep: worse aim, less health.
- Renewable: wood (pines drop saplings), food (strawberries from seeds), metal and cloth
  (zombie drops, plus a few containers that fill up again each morning **(call)**).

## Approaches considered

1. *The model drives everything step by step.* Most "real", but hundreds of calls an hour
   per head and one bad answer kills the crew.
2. *Scripted colony, the model only comments.* Robust and cheap, not what was asked for.
3. **Chosen: the model decides, code carries out.** The leader (big model) sets the goal,
   priorities and jobs; every survivor (small model) picks its own next job from those
   that make sense and says why; the zombie leader picks side and tactic. Code checks
   each order, does the walking and building, and takes over needs, alarm and whatever
   nobody was told to do. With no model at all the settlement still runs.

## Parts

    shared/longsimDefs.js      numbers, recipes, loot, templates for inventions
    shared/worldgen.js         generateVillageWorld
    server/longsim/Sim.js      the run: time, waves, needs, telemetry, save and restore
    server/longsim/stock.js    chests: what is where, fetch, store, labels
    server/longsim/plans.js    geometry: ring of wall slots, yard spots, posts
    server/longsim/jobs.js     carrying a job out, step by step
    server/longsim/autopilot.js what needs doing and how urgently
    server/longsim/minds.js    LLM calls; prompts.js prompts and parsers (pure)
    server/longsim/ideas.js    wishes: judge, clamp, build in, revert, approve
    server/longsim/store.js    files under data/longsim/
    client/longsim.html, client/longsim/  viewer and panels

## Inventions

A wish goes to a "game master" call that answers with a verdict (fits / far-fetched /
overpowered) and a definition made of a fixed set of effects (barrier, trap, light,
storage, cooking, watering, alarm, healing spot, comfort, decoy, carry more, work faster,
melee weapon, consumable). Code clamps every number and raises the price to match the
power, so nothing can come out overpowered, and generated text never becomes code.
Built-in ideas are listed with a revert button (takes it out of this run and the next
ones); rejected ones are listed with the reason and can be approved for the next run.

## Constraints

- No model call is awaited in a tick. Calls per hour are capped; over the cap or offline
  the autopilot decides.
- The normal game stays as it is: new items and structures exist only in this mode.
- `World` and `Zombie` get small hooks (`world.sim?.…`), not a second code path.
- Everything that happens goes into a log file per run, also readable with a script.
