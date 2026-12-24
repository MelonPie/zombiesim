# Crafting: a menu that shows what one has, and work at the bench (#48)

**Why.** Alex (report `b1yva`): crafting is one press of a button; one sees neither whether the material is enough nor
whether it comes from one's own things or the shared stash. It should be more of a challenge and give the other
survivors something to do. Palworld is the model.

**Goals.** A crafting menu with have and need, own and shared apart. An amount of work per item, done at the bench by
players and idle crew. The same in Survival and `/longsim`. At once, without work, in the horde.

**Not wanted.** Waiting for ammunition in the horde. Survivors that choose by themselves what to craft (outside
`/longsim`). New orders on the wheel. Changes to the building menu, to prices or to what building costs in time.

## Decided by Alex
- More challenge, and work for the other survivors: that is what the work is for.
- Horde: 0 work, the item is there at once.
- `/longsim`: the same crafting as in Survival.
- Amounts of work: "medium".
- Menu: layout A, picture grid with the details beside it (`2026-12-24-bench-work-menu.png`).
- The job belongs to the bench, with one set of rules for everybody.

## Approaches
1. **The job belongs to the bench (chosen).** Recipe, count, material and progress are on the bench; whoever stands there
   adds work through the same code. Costs a rebuild of the settlers' craft job, and measuring.
2. A bench for Survival, `/longsim` only gets the new times. Safer for the settlements, but not the same: who is
   interrupted starts over, nobody helps, two sets of rules.
3. The job belongs to the person, like cooking. Smallest, but nobody can take over.

## The job on the bench
One new file for the rules (`server/bench.js`), used by players, crew and settlers. A job sits on any structure one can
craft at (`bench`, `toolshed`): recipe, count, how many are done, progress of the current one, and what was paid by whom.

- **One job per bench.** A second bench takes a second job.
- **Start**: within reach of the bench, material for the whole count is taken, own things first, then the stash, as
  today. Tool rack and shed lower the price as today and do not touch the work. Count 1 to 10, no more than the
  material allows.
- **Work**: 1 point a second for each person. At most two count. A player always may; crew make room for them.
- **Progress stays** when everybody leaves.
- **Finished**: pieces are finished one after another. If a player is working at that moment it goes to them (belt, then
  own inventory; with two players, whoever started working first). Otherwise it lies on the bench until a player takes it.
- **Cancel** (`X` at the bench, any player): material of the unfinished pieces comes back, the current one included, its
  work is lost. What came out of somebody's own things goes back to them, or to the stash if they are not there.
- **Bench destroyed**: material of the unfinished pieces and what lies on it drop on the ground, in every way a bench
  can go.
- **Saved** with the world, so it survives a restart.

### Work per recipe
| Recipe | Work | Recipe | Work | Recipe | Work |
|---|---|---|---|---|---|
| Torch ×3 | 8 | Bat | 20 | Crossbow | 40 |
| Bullets ×12 | 10 | Pickaxe | 20 | Pistol | 40 |
| Arrows ×5 | 10 | Flashlight | 20 | Rockets ×3 | 40 |
| Knuckles | 15 | Medkit | 20 | Hand cart | 45 |
| Knife | 15 | Grenades ×2 | 25 | Rifle | 60 |
| | | Vest | 30 | RPG | 120 |

The number is `work` on the recipe in `shared/recipes.js`. Inventions that become part of the game get 5 per unit of
material, between 20 and 60. A test fails for a recipe without `work`.

## The player
`E` at a bench, first that fits:
1. something finished lies on it: take it all
2. there is a job: hold `E` to work. Letting go, walking off, dying or being thrown over ends it
3. nothing: the menu opens

While there is a job, a label shows item, "2 of 5", a bar with points, and who works. `X` cancels. Working is a hold like
cutting up and cooking (`server/hunting.js`), except that the time counts on the bench.

**The menu.** Categories All, Weapons, Ammo, Tools, Medicine; the search stays. The grid greys out what one cannot
afford. Details: name, what it does (`about`), how many one owns, work. Per material: need, yours, stash, and what is
taken from where; what is missing in red with the number. A count with minus and plus, "enough for n", time alone and
with a helper, "Start work". Then the menu closes. The numbers follow while it is open.

The crafting tab leaves the building panel (`B`): one crafts at a bench. The building list stays as it is.

**Pictures** are rendered once from the game's own models by a script and stored as small files. An item without a
model shows its colour. No Meshy credits.

**Horde** (an option of the room): same menu, the button says "Craft", the item is there at once, the menu stays open.

**Story**: nobody there takes up bench work; a bench a player builds works, for the player alone.

## The crew (`survivorAI.js`)
Recruited survivors without an order or post, within 25 m of a bench with an unfinished job, go there by themselves and
work. It comes after everything that is there now and before going to bed: whoever has work is not idle. The nearest
go, at most two per bench, players counted. Zombies, calls for help, talking, an order or a blow take them away as they
do today, and they return by themselves. A bench they cannot reach they leave alone for a while. They stand beside it
(`besideOf`), face it and swing, others hear the hammering nearby. It attracts no zombies. No new spoken lines. The wheel says "working at the
bench".

## The settlers (`/longsim`)
Their recipes at the bench take `work` from the game's recipe. Bandages need no bench and stay as they are.
- `craft` becomes: fetch, put it on the bench, work, take what is finished, store it.
- Skill, tools, tiredness, mood and workshop change how fast somebody works, as today (`craftTime`).
- An unfinished job is worth finishing for anybody (`autopilot.js`), and one helper may join where more than 30 points are left.
- Here a bench may hold several jobs: what is urgent goes first, the other one waits with its progress. Otherwise a rifle blocks the
  medkit, with two benches at most.
- A run saved before this goes on: whoever was crafting then starts the job anew without losing the material.

**Balance.** Bullets go from 7 to 10 s, a rifle from 18 to 60. Before the change and after it, the same seeds
headless, comparing days survived and rounds at each attack, and a copy of the real run from prod continued a few times.
If settlements fall clearly earlier: first batches and helpers in `autopilot.js`, then a faster pace for settlers.
Never the numbers of Survival.

## How to tell it works
- Headless tests: start, two workers, walking away and coming back, cancel with material from both sources, bench
  destroyed, save and load, count, horde at once, an old saved run.
- A scene `craft` in `/survivors`: an idle one works, leaves for a zombie, comes back, finishes; one with an order stays put.
- In the browser: menu with material from both sources, one short, the label at the bench, taking what the crew made.
- Report `b1yva` is marked solved after the deploy.

## Left to the builder
How progress reaches the browsers (a few times a second is enough, only benches with something on them), the exact look,
the sound, file names.
