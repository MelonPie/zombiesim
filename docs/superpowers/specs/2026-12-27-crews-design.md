# Crews: players join together, and bases and survivors belong to them

Three cards in a row, Survival only. Calls marked *(mine)* are Claude's proposals, everything else is what Alex said or picked.

**Why.** Anybody can use every base and take over every survivor today. Players who belong together want what they built and
whom they recruited to be theirs. A stranger may still steal, but has to go from chest to chest, and risks everything carried.

**Not in it.** Locks, players hurting each other, more ranks than leader and member, crews in horde, story or `/longsim`, a chat per crew,
alliances. **It would have failed if** somebody loses a base by a click they did not understand, or a visitor is killed by mistake.

**This ends** "everybody uses every base" of `2026-12-25-bases-design.md`, for bases that belong to a crew.

## Approaches

Where crews are kept: 1. a file of its own beside the accounts: survives starting the map over. 2. On the accounts: several
copies that can disagree. 3. **In the world's save. Picked by Alex.** Bases and crews stay together; starting the map over
deletes the crews too, and its dialog says so *(mine)*.

**Words** *(mine)*: players read "crew". In the code "crew" already means the AI survivors (`server/crew.js`), so there it is `clan`:
`world.clans`, `server/clans.js`, `clan` on a base and on a survivor. Texts for players call the AI people "survivors".

## Card 1: found one, invite players, leaders and a menu

- **Without a crew** nothing changes: what one builds or recruits is open to all.
- **Founding**: a name in the menu, free. The founder is leader. One crew per player. Names: 24 characters, no two alike, untrusted,
  leaders may change them *(mine)*.
- **Membership is bound to the username**, offline members count.
- **Leaders** kick members and make members leaders. A leader cannot be kicked, only step down or leave *(mine)*. When the last leader
  leaves, the longest-standing member leads *(mine)*. When the last member leaves, the crew is gone *(mine)*.
- **Every member may invite** *(mine)*: players who are in Survival right now and have no crew. They see who asks and which crew, and
  accept or decline; it lapses after a minute *(mine)*. An invitation somebody kicked meanwhile sent is void *(mine)*.
- **Kicked while offline**: told on the next join *(mine)*.
- **The menu**, on a free key and behind a button *(mine)*:

  ```
  Mill Lane Crew
    Alex     leader   online
    Greta    member   online     [Make leader] [Kick]
    Tom      member   offline    [Make leader] [Kick]
                                         [Leave crew]
  Online, without a crew
    Jonas                        [Invite]
  ```

- **Who built, who recruited**: from this card on the marker of a base and a survivor note the username (`by`), saved, so that card 2 finds owners.
  The body a player leaves behind on logging out notes that player *(mine)*.
- Every action is checked on the server: a page that asks to kick without being leader gets nothing.

## Card 2, #76: bases and survivors belong to a crew (after card 1, #68, #69)

- **What a member builds or recruits** belongs to the crew from the start *(mine)*. What somebody without a crew built or recruited comes along
  when they found or join one; the invitation says so first: "Your base Mill Lane and 3 survivors will then belong to this crew."
- **Without a recorded owner** ("Base 1" on prod, today's survivors) or left over from a crew that is gone: the marker offers "Claim for
  Mill Lane Crew" to every member, first come, first served; the survivors who work there come along. Survivors with neither
  base nor crew nor recorded owner join the first crew whose member gives them an order *(mine)*.
- **Leaving or being kicked**: one keeps what one carries. Bases and survivors stay with the crew. Survivors who followed that player go
  back to their base; without one they stay where they are *(mine)*.
- **Outsiders** in the area of a crew's base:

  | may | may not |
  |---|---|
  | walk in, use doors and beds | see or draw on the shared inventory, crate and rack included |
  | open chests and furniture one by one and take things | give orders to its survivors, open their bags, assign towers and gardens |
  | work at benches with what they carry | cancel the jobs of others |
  | plant a torch, put things into a chest *(mine)* | build, rename the base |
  | recruit a stranger who strays there *(mine)* | damage the marker, by any means, explosives too |

  The marker, because one could else destroy it, put down one's own and have all chests. The dead still can.
- **Taking over a body** on joining or dying: only survivors without a base (#69) who belong to one's own crew or to nobody. Otherwise a new body.
- **It shows**: the marker's menu says whose the base is, and an outsider's prompts name the crew ("Open chest (Mill Lane Crew)").
  A survivor asked by an outsider says whom they belong to.
- Rights hang on the crew of the player at that moment, never on what the page says.

## Card 3: survivors of a base attack thieves (after card 2)

- **What counts**: an outsider takes something out of a chest, furniture or garden, or finished work off a bench, in the area of a
  crew's base. Destroying a chest there, and picking up what spilled, counts as well *(mine)*, or explosives were the way round it. Opening does not.
- **Asked first**, once per visit *(mine)*: "Steal from Mill Lane Crew? The people here will attack, and if you die you lose everything
  you carry." The server refuses a take that was not confirmed. A visit ends on leaving the area *(mine)*. For explosives there is no question.
- **Somebody has to see it** *(mine)*: a survivor of that crew in the area, awake, with a free line of sight. They call the others in the
  base. Unseen, nothing happens and nobody hears of it.
- **They fight** as they do when a player hurts them (`provoke`: slower than against zombies, bullets only for that player), at most 14 m past
  the edge, until the thief is dead or gone *(mine)*. Zombies come first *(mine)*.
- **The crew's members** who are online read "Jonas is stealing at Mill Lane" *(mine)*, once per fight.
- **Whoever dies in that fight**, by whoever's hand, loses everything: belt, inventory and the rounds in the guns drop there, as piles that are saved
  like those of a chest (#68). Every other death costs nothing, as today.
- **Whoever leaves the game in that fight** drops what they took, and only that *(mine)*: closing the page must not be a way out, and a
  lost connection must not cost everything.
- Players still cannot hurt each other.

## How to tell it works

1. Two players: found, invite, accept, make leader, kick, leave; the same after a restart; a kicked page that keeps asking gets nothing.
2. An outsider at a base gets nothing but what lies in the chest they opened. No sequence of leaving, joining and dying moves a base or a
   survivor to another crew. After the deploy "Base 1" is there with all that is in it, and Alex can claim it.
3. A thief who is seen is attacked and loses everything on dying, one who is not seen gets away. A visitor who only looks is left alone.
   Nothing is lost or doubled when piles are made.

## Left to the builder

The key, the look of menu and invitation, messages, module borders beyond the names above.
