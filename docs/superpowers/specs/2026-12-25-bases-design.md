# Bases: a marker, storage and survivors of its own (#63, #68, #69, #70)

From bug report `evrhn`. Survival only. Calls marked *(mine)* are Claude's proposals, everything else is what
Alex said or picked.

**Why.** Reaching the global stash from everywhere is unrealistic, but with nothing except one's own things the game
loses comfort. Palworld is the model: at home everything is within reach, away from home one has what one carries. And
one should see which survivors belong to a base.

**Goals.** A place becomes home: storage, benches and people belong to it. Settling in a well furnished house pays.
**Not in it.** Rebuilding what is destroyed. Owners or rights (everybody uses every base, as with the stash today).
Transport between bases. Raids on purpose. Horde, story and `/longsim`: they keep what they have and are not offered marker or chest.
**It would have failed if** crafting at home got more fiddly than today, or somebody's things vanished without a cause they saw.

## Approaches

1. The marker is the stash: one stock on its record, everything spills when it falls. Smallest.
2. **Real chests, as in Palworld. Picked by Alex**, who added: searched containers in the area count as well.
   More work (places, a view per chest, where things go), but losing one chest costs only what was in it.

In code, everything that uses the stash asks one module (`server/stash.js` *(mine)*) for the storage of a place: put, take, count.
Without `opts.bases` that module answers with `world.globalInventory`, so the other modes do not change.

## Card 1, #63: marker, area, border, menu

- **Recipe "Base"** in build mode, Survival only: a torch with supplies round it (sack, box, bedroll), made in code,
  burning like a planted torch. 5 wood, 2 cloth *(mine)*: one has to afford it from what one carries. It can be chewed down (200 hp *(mine)*).
- **Area**: a square of 25 m (50 blocks) a side along the axes, the marker in the middle, at every height *(mine: 50 blocks
  across the diagonal would be 18 m a side, one house and no yard)*.
- **Several bases** *(mine)*, as many as people build. Areas may not overlap; the server refuses and says why.
- **Border**: build mode shows that of every base, on the ground, following hills. The ghost of a marker shows its own, red
  where it would overlap.
- **Menu**: `E` on the marker. The name, which anybody can change (24 characters, untrusted text, only ever added as text
  nodes; "Base 1", "Base 2"... until then), and the size of the area. #68 adds storage to it, #69 the people.
- The base is the marker's structure record; its id is the base's id. Saves need nothing new.

## Card 2, #68: storage instead of the global stash (after #63)

- **What counts**: every chest somebody built and every container of the world that **has been searched**, when it
  stands inside the area. Car boots too. Not searched: does not count.
- **Places**: a chest has 24, one stack each (`stack` in `shared/items.js`: 99 wood is one place, a rifle is one).
  Containers *(mine)*: crate 24; locker, fridge, cupboard, car 12; drawer, toolbox 6; types not named here 6.
- **The chest** is a new recipe, 8 wood and 4 nails *(mine)*. The structure `chest` exists with a look, from `/longsim`.
- **Inside the area** the right half of the inventory shows all of it together, with the base's name and "13 of 48
  places". Building, crafting, eating, ammo crate, weapon rack and the crew's bags draw on it, own things first.
- **Outside** that half is not there, and menus count only what one carries. Contents go only to players who are
  inside, never in the world message.
- **What is put in** goes where the same thing lies, else into the nearest storage with room. What does not fit stays with the giver *(mine)*.
- **`E` on a chest** (anywhere), or on searched furniture inside an area, opens the inventory with only that one on the
  right *(mine)*. Furniture outside an area works as today.
- **A chest that is destroyed spills**: a pile per kind of thing around it, there until somebody takes it. These piles are
  **saved**; dropped things are not today, and a deploy after an attack would wipe them out *(mine)*. Furniture of
  the world cannot be destroyed, that stays so.
- **The marker falls**: chests stay full and open one by one with `E`. Shared half, border and assignments are gone. A new
  marker brings the first two back *(mine)*.
- **Gardens** put their food into the base they stand in. With no base or no room it waits at the garden, 10 at most, and
  `E` takes it *(mine)*.
- **Bench jobs**: what cancelling gives back to the stash goes to the bench's base; where that is not possible it lies beside the bench *(mine)*.
- **Today's stash** (on prod 13 kinds, none over 99) stays in the save as "waiting" and goes into the first base that has
  room, in parts if need be. Nothing is deleted *(mine)*. It keeps its key in the save (`globalInventory`), so the code
  before still reads it. As long as something waits, the marker's menu lists it and says "search furniture in the area or build a
  chest" *(mine, 2026-12-27)*: "Base 1" on prod has no storage before its fridge and cupboard are searched.
- **"Get starting gear"** gives weapons and materials to the player, once per life (kept with the account, cleared by
  dying), and fills no stash. The cheat of the same kind also gives to the player, as often as one likes *(mine)*. Both fill up
  to the amounts of today (99 of each material) and never add to them: one keeps everything when dying, so every death would
  otherwise be worth another 99 *(mine, 2026-12-27)*.
- **The hand cart** and other loot bonuses count only for containers nobody has ever put anything into, and never for what
  comes out of the shared half. Otherwise putting in and taking out multiplies things.
- **"Loot nearby"**: crew leave searched containers inside a base alone, and the piles of a spilled chest too *(mine)*.
- **Whose place counts** *(mine, 2026-12-27)*: for whatever a player does, where the player stands, also when the bench or the
  thing being built is on the other side of the border. So page and server agree with one question. For crew helping
  themselves, gardens and cancelled jobs it is where the crate, rack, garden or bench stands.
- **More in it than it has places** *(mine, 2026-12-27)*: what a search turned up always stays; nothing more goes in until there is room.
- **Emptied furniture** inside an area still has its `E`, to put something in. Outside it is mere furniture, as today.
- **Start over** (#67) *(mine, 2026-12-27)*: chests, piles and what is waiting go with the old world, as the stash does today.
- **Carrying stays unlimited** in this card (Alex, 2026-12-27), and one keeps everything when dying. Until there is a limit (#75), a
  card of its own, chests are mostly for sharing.

## Card 3, #69: survivors belong to a base (after #63)

Talked through again on 2026-12-27 against the code of #63. Alex picked "never taken over" and approach 1.

**Approaches.** 1. **The base is remembered on the survivor, beside the order. Picked by Alex.** At home means: a base and no
order, which is what idle crew are already, so benches, beds and strolling carry over with other limits. 2. An order like
"patrol": somebody has only one, so "Follow me" would erase the base, and beds and benches skip whoever has an order. 3. A list on
the marker: survivors get new ids at every restart, so it would point at nobody.

- **Order wheel**: "Work at the base", only in worlds with bases. Which one: the base both stand in, else their own, else the
  nearest. Without any base they say so and keep the order they had.
- **It lasts** until another order. "Follow me" keeps them on the list as "away", and the same slice sends them home;
  every other order ends it *(mine)*. It is saved, and is still right after a restart.
- **Never taken over by a player**: whoever joins or has died gets a crew member without a base, else a new body in a safe
  house, as today without crew. The list only changes by an order, a death, or the marker falling.
- **There** they work by themselves at every bench in the area, however far, and at none outside. They sleep in a bed of the area and
  stroll inside it. Crew without a base stay as they are: benches and beds within 25 m, those of a base too.
- **Fights**: they fight what they see, chase no further than 14 m (`LEASH`) past the edge of the area, and come back.
  Calls for help are answered as today.
- **The way home** may be longer than the 70 m a path search reaches. Then it goes along the roads (`layout.streets`, as `streets.js`
  does for `/longsim`), the last part by path search. Whoever cannot get in tries again later and never stands still for good.
- **The leader they follow leaves the game**: with a base they walk home, without one they wait there as today.
- **Tower and garden posts**: "Assign" at one inside a base takes somebody of that base first, then somebody without a base, who
  then belongs to it. At one outside only people without a base. Never somebody of another base. Taken off the post they stay with
  the base. The number of people available in that panel goes by the same rule.
- **Posts survive a restart.** Today they do not: the tower keeps an old id, shows 1 / 1 and nobody is there. The post is saved with
  the survivor and joined up on loading; a post whose keeper is not found is free, in saves from before too.
- **The menu lists them**: name, health, what they are doing ("Greta · 80 / 100 · working at the bench"), those following a player last
  and as "away". Empty: "Nobody works here yet". It keeps up while it is open. Names only as text nodes.
- **The marker gone**, they have no base. Whoever was at home has no order and stays there, whoever follows goes on following
  *(mine)*. This happens at once, however the marker went, since a later structure may get the same id.

**Not in it:** repairs and gardening (#70), storage (#68), more slices or assigning from the menu, `/longsim`, horde, story.

**How to tell it works:** a survivor sent home finishes jobs at two benches at opposite ends of the area, leaves one outside alone, and
lies down in a bed of the area at night. Followed away 150 m and sent home, they arrive. Joining and dying leave the list as it
is. After a restart list and posts are the same. With the marker destroyed nobody is stuck. Horde and story show no new slice.

## Card 4, #70: they repair and tend gardens (after #69)

Talked through again on 2026-12-28 against the code of #69. Alex agreed to all of it, the calls marked *(mine)* included.

**Approaches.** 1. **A step of its own beside the bench work. Picked**: walking, giving up and "one person per piece" are there already.
2. An order "maintain": an order ends being at home, so benches and beds would stop. 3. The repair job of `/longsim`: it hangs on
that mode's material, outline and planning.

- **Who**: people at home in a base, inside its area. Nobody else, and in no other mode.
- **Repair**: whatever is damaged but still stands inside the area: blocks of houses (floors too), doors, what people built. What is
  destroyed stays destroyed; no panes, no street furniture (nor the beds and furniture houses came with), no earth, no pavement.
- It costs time, no material. 5 hp a second, one person per piece *(mine)*.
- **Not under the teeth** *(mine)*: they rest while they see a zombie, and nobody works on a piece with one within 8 m of it, seen or not.
  The dead that stand idle in a house next door do not count, or their neighbours would never repair anything.
- **Only what they can reach** *(mine)*: up to 2.5 m over the floor or ground they stand on. Damaged roofs stay as they are.
- **Gardens**: a round every two minutes, ten seconds each; a garden seen to in that time yields as with a posted
  gardener, twice as much. Both together do not add up *(mine)*. A garden with a gardener is left out.
- **Ripe strawberries wait for a player** *(mine)*: harvested by survivors they would feed more than two players per garden.
- **Order** *(mine)*: repairs, gardens, benches, bed at night, strolling. Gardens before benches, or a long job would keep somebody alone
  from ever getting there. What was begun is finished first. Whoever is in bed stays there: at night the gardens may fall back to their usual pace.
- What cannot be reached is left alone for a minute, as with benches *(mine)*.
- Wheel and menu say "repairing" and "tending the garden" *(mine)*.
- **Known and accepted**: one person at home keeps about ten gardens at double, so a gardener's post pays only outside a base or at night.

**How to tell it works:** a gnawed wall, a door and a placed wall in the area are whole again after a while, a hole is still a hole, and a damaged
wall outside is untouched. With a zombie at the wall nobody hammers. A garden gives a can every 100 s in place of 200. A lone
survivor with a long job at the bench still sees to the garden.

## Left to the builder

Names, messages, module borders, the drawing of marker and border, the order of tests. #68 and #69 touch different code
and may be built in either order; the menu of #63 has to take a section from each.
Once #68 and #69 are on prod, report `evrhn` is marked solved.
