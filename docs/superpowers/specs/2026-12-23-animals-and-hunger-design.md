# Animals to hunt, meat, hide, and players who get hungry — design

Date: 2026-12-23, issue #7. Came after #4 (`2026-12-22-longsim-village-design.md`), which makes the country the
animals live in. #4 is done; checked against the code on 2026-12-23, what changed is in "After #4" at the end and goes before the rest.
Order: #4 → **#7** → #2 → #5 → #6.

Decided by Alex unless marked **(call)**: those are Claude's proposals that Alex saw and did not object to, or details
marked **(call, new)** that were filled in while writing.

## Why

Alex wants a reason to go out into the wild country: living animals that people hunt for food. "Right now they should
just exist and wander around. People can shoot them and then they can get hide and meat from them. Meat has to be
cooked. They will run out at some point which is accepted behaviour." In the normal game nobody needed food so far, so
players get real hunger as well, in the same issue.

## Goals

1. **Deer and rabbits** that wander, graze, stand, and run from people and shots.
2. **Hunting**: shoot, cut up, carry home raw meat and hide.
3. **Cooking** on a campfire one builds. Raw meat cannot be eaten.
4. **A leather vest** made of hide: bites hurt 20 percent less.
5. **Hunger for players** in the normal world: weak first, then dead.
6. **Hunting as a job** for the people of `/longsim`.

## Non-goals

- Boar or other kinds. Animals that attack. The dead hunting animals, or animals becoming zombies.
- New animals after the first ones: when they are gone, they are gone.
- Models from Meshy: credits are short. Placeholders are made in code; the real ones are an issue of their own, once
  there are credits. **No credits are spent here.**
- Meat that spoils, thirst for players, hunger for survivors without a player in the normal game.

## Anti-goals (a failure even if it works)

- A player who does nothing wrong starves because a town has too little food.
- Hunger that is a chore: eating more than about once in a game day.
- Every settler of `/longsim` out hunting while the wall is open, or shooting the last bullets at rabbits.
- Animals that cost so much time per tick that zombies stutter.

## Approaches

- **A. Animals as a kind of their own (chosen, call).** A map `world.animals` beside zombies and humans, with a small
  brain of its own (`server/animals.js`). Everything that loops over zombies (safety, waves, towers, survivors looking for
  enemies, the horde's plans) stays as it is; only what should know animals is taught: shots, blasts, the state message, saving.
- **B. Animals as peaceful zombies.** Hits, movement and display for free, but about forty places loop over
  `world.zombies` and each would need "but not animals". One forgotten: a deer makes a building unsafe or a
  wave never ends.
- **C. Only on the client, like birds.** Cheapest, but one could not shoot them together.

## The animals

`server/animals.js`, numbers in `ANIMAL` (`shared/constants.js`):

| | deer | rabbit |
|---|---|---|
| health | 60 | 10 |
| walks / runs | 1.2 / 7 m/s | 1.0 / 6 m/s |
| notices people within | 22 m | 9 m |
| lives in | groups of 2-4 | alone or in pairs |
| gives | 6 raw meat, 2 hides | 1 raw meat, 1 hide |

- **What they do**: graze (head down), stand and look, walk to a new spot within 25 m of their home ground, which is a
  forest edge or a meadow (`layout.areas` in `/longsim`; elsewhere open ground at least 15 m from any building). They never
  enter buildings, water or a walled yard.
- **When they run**: a person within the distance above and in sight, half of it for someone crouching, or a gunshot within
  60 m. A deer that runs takes its group along. They run 30-50 m away, then calm down after about 20 s. A crossbow, knife or bat is
  silent. **(call, new)**
- They pay no attention to zombies and zombies none to them. Towers and survivors do not shoot at them unless hunting.
- **No path search**: straight on, turning aside where a body does not fit, giving up a spot after a few seconds. An animal
  with no person within 80 m only moves every tenth tick. **(call, new)**
- **How many (call)**: `/longsim` 10 deer, 14 rabbits; normal world 24 deer, 36 rabbits between and round the three towns; story 4
  deer, 6 rabbits in village and woods. None on the horde hill, in the test pages and in `/battle`.
- They are saved with the world, dead and living. A world saved before this gets its animals once, at the first load.

**Cutting up**: a dead animal lies on its side where it fell. Hold `E` for 3 s (deer) or 1 s (rabbit): meat and hide go to
the belt, what does not fit into the inventory. Several players: whoever finishes first gets it. A carcass nobody touches is
gone after one game day. **(call, new)**

**Looks**: `client/render/animal.js` builds deer and rabbit from simple rounded shapes with fur colours, legs as separate
parts that swing with the speed, a neck that lowers to graze, a hopping rabbit. A deer has antlers or not by its id. The one place that
picks the look is `lookFor('deer', id)` / `lookFor('rabbit', id)` in `shared/looks.js`: as soon as a GLB is named there, it is used with
its clips (`idle`, `walk`, `run`, `graze`, `death`) and nothing else changes. Both appear in `/debug`.

## Meat, hide and fire

- New items: `rawmeat` (material), `meat` (cooked, consumable), `hide` (material), `vest`.
- **Campfire** (`campfire`, everywhere one can build): 6 wood, 2 metal. Hold `E` with raw meat in belt or
  inventory: 4 s for up to 3 pieces, 1 wood for each go, taken like a recipe's cost. It lights its surroundings like a torch, from the same pool
  of lights. It is chewed like other structures.
- **Raw meat** cannot be eaten; trying says "It has to be cooked first."
- **Leather vest**: 3 hides, 2 cloth at the workbench. Owning one is enough, like the hand cart: bites do 20 percent less
  (`yard.owns(h, 'armor')`, which exists). It does not add up with an invented piece of armour, the better one counts.

## Hunger for players

Only in the normal world (`opts.hunger` of `World`). Not on the horde hill, which has no food, and not in the story, where it
could make a chapter impossible.

- **The bar** goes from 100 to 0 in one game day (600 s), under the health bar, in the same style. It does not fall while the
  player is offline, or with the god cheat.
- **What fills it**: a can of food 35, cooked meat 50 (and 15 health), a strawberry 10 (and its 12 health as today). One can eat with
  full health as long as one is not full (below 95).
- **Cans** stay a material in the shared stash. They can be dragged onto the belt and eaten like a strawberry, and `Eat` in the
  inventory eats one directly from own things first, then from the stash.
- **Below 25**: no healing by itself, neither in safe buildings nor beside a medicine cabinet, laundry line and the like.
  Sprinting lasts 4 s, then 8 s of walking. The bar blinks, once a message: "You are getting weak. Eat something."
  Medkits and food still heal.
- **At 0**: 100 health in 300 s. Death by hunger says so.
- **A new body** starts at 60, after death as well as when taking over a survivor; a new player at 100.
- **Garden**: a can every 200 s in the normal world in place of 8 s (100 s when a survivor tends it), just about enough
  for one player. The horde hill keeps its 8 s.
- **Towns**: every normal town must hold enough at the start for three game days for one player, about nine cans.
  Over five seeds the smallest town held about 16 to 40 on average, so the loot tables should not need a change; the
  test guards it.

## In `/longsim`

- **Job `hunt`**: out like looting, with the same rules for leaving and being back before dark (#4). A hunter
  with a gun or crossbow and at least 6 shots goes to where an animal was last seen, else to the nearest forest or meadow
  not looked at that day; walks up, shoots from within 25 m (crossbow 15 m), follows a wounded one up to 60 m, cuts it up,
  brings meat and hide home. After two places without an animal they come home with nothing. Two go together if there
  are five or more people.
- **They only know what they have seen**: animals seen go into `map`, like looted houses. When nobody has seen one for three
  days, the leader's report says that the woods seem empty, and hunting is hardly proposed any more.
- **How much they want to**: by days of food, like looting; higher with the woods full of deer and the houses empty, never while the
  settlement has fewer than 20 shots for its defence.
- **Job `cook`**: raw meat from the stores, one wood for three pieces, at the campfire. Meat fills 45 hunger points, a can 35.
  Raw meat does not count as food in days of food, but the report names it.
- **Campfire** in the yard, one, two from eight people on: `BUILD.campfire`, placed by the kitchen side. Nobody
  starts with one.
- **Vest** in `CRAFT`, worn like invented armour: guards and scouts first.
- `hunt`, `cook` in the leader's list of jobs, the prompts, the log ("Paul shot a deer at the edge of the northern
  forest"), the page (animals on the map, count of deer and rabbits shot).
- A run that is going on when this is deployed goes on. It gets its animals at the first load, like any other world.

## How to tell it works

- **Animals**, headless: 24 deer and 36 rabbits for one simulated hour: none in a house, in water, in a wall or off the map;
  a shot sends those within 60 m away and not the others; somebody crouching gets nearer than somebody walking; the group
  runs together; save and load keep the living, the dead and the taken; an old save gets animals exactly once.
- **Nothing else knows them**: a deer in a house does not make it unsafe, a wave ends with deer alive, towers and crew do not shoot.
- **Hunger**: the bar at 0 after 600 s; no healing below 25 from any source but medkits and food; dead between 290 and
  310 s after 0 from full health; no loss offline, in the story, on the horde hill; the nine cans per town over 10 seeds.
- **Cooking and vest**: raw meat is refused; three pieces and a wood become three; a bite does 20 percent less.
- **`/longsim`** headless, same 10 seeds before and after, 20 days: median of days survived not lower than 90 percent of before; in at
  least 8 of 10 runs an animal is shot, cooked and eaten within the first six days; nobody dies more often outside
  than before by more than a third.
- **Speed**: all animals together cost at most 5 percent of the tick in the normal world and in `/longsim`.
- **By eye**: grazing, running, a carcass, the fire at night, the bar at 100, 20 and 0, on a phone-sized window too.

## Left to the builder

Exact shapes and colours, how an animal turns aside, sounds (none are required), the wording of messages, the exact place of the
bar, numbers within a third of those above if play shows they are wrong.

## After #4 (2026-12-23)

Decided by Alex:

- **The old cans go.** The shared stash of the normal world held 1,857,198 cans, one every 8 s around the clock. When a world
  from before hunger is loaded for the first time, the stash is cut to 20 cans, once, and the old number goes to the server
  log. Nothing else in the stash is touched, nor what players own.
- **Gardens make cans only while somebody plays** in the normal world. Strawberries ripen as before.
- **"Get starting gear" gives no food**, nor does the cheat that does the same.

Found while checking the code (**call, new**):

- **Homes of the animals**: where the layout has `areas` (`/longsim`), the rim of forests and copses and the inside of meadows;
  elsewhere 3 to 8 m from a tree, 15 m from any building that stands above ground. No coordinates, so the new underground of the
  story (#8) changes nothing.
- **Story**: its world is rebuilt from the checkpoint on every load, so its animals are back then too.
- **Below 25** a drink from a rain barrel, a water jar or a stool does not heal either: "You need food first."
- **Smokehouse**: food eaten nearby fills 25 percent more as well as healing more. Meals that survivors invented and that
  were applied to every mode fill hunger too.
- **Hunger is kept with the account**, so leaving and coming back does not fill the bar.
- **Hunters shoot from 22 m** with a gun, which is as far as survivors ever shoot (`GUN_REACH`).
- **Towns hold enough food**: over ten seeds the smallest town averages 20 to 57 cans, nine are needed. No change to the loot.
- The run on prod goes on: `TOWN_V` stays as it is.
