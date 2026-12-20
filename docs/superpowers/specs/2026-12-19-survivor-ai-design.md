# Survivor AI: design

Status: approved in conversation on 2026-12-19 ("everything is ok, go ahead and build it").

## Intent
Survivors should feel like a crew you lead. Today only posted ones fight; the rest
stroll into zombies and die. Make them notice you, take orders, defend themselves
and each other, and make that testable.

## Behaviour
- **Meeting:** within 3 m they stop and face you for 5 s, then carry on; not again for
  20 s unless you press E. Never in a fight. Followers are exempt.
- **Wheel (E):** Follow me, Stay here, Patrol the area, Loot nearby, Guard building,
  Open inventory. Strangers only offer "Join us".
- **Loot nearby:** containers and dropped items within 25 m; they carry the finds.
- **Inventory:** drag items between you and them. They use the best weapon they have
  ammo for, reload, heal themselves with what they carry, and never use explosives.
- **Fighting:** every survivor fights zombies it can see, strangers included (zombies
  now hunt strangers too). Below 30 % health they back away, still defending.
- **Helping:** under attack and a friend in sight -> "Help!". Friends who see them
  within 25 m come, spread over the zombies, then return to their orders. Tower crew
  stay and shoot.
- **Your death:** you take over a crew member as before; their gear is added to your
  inventory instead of being overwritten.
- **Test tab "Survivors":** looping scenes with pass/fail and each survivor's thoughts.

## Approaches
1. **Priority list per tick: flee, fight, help, talk, order, idle (picked).** Small,
   readable, every state has a name the test tab can show.
2. Behaviour-tree library: more machinery than six states need.
3. Language model as for the horde: slow and unpredictable where a reaction is due in
   a fraction of a second.

Route finding reuses the zombies' A* with human costs: walls are impassable, closed
doors are opened.

## Left out
Formations, morale, survivors trading with each other, a limit on crew size.
