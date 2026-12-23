# The torch in the hand gives light (#29)

Bug report `ahxyu`, Survival: "Torch in my hand produces no light".

## Why

A held torch has a flame but no light (`client/render/viewmodel.js`). Other players do not even see it:
`netState` only names weapons, so whoever holds a torch looks empty-handed.

## What gets built

- Holding a torch lights the surroundings like a planted one: colour 0xffa64d, range 11 m, power 14, flicker.
- Everybody else sees the torch in that player's hand, with its flame, and its light moving along. So does
  the player in third person.
- It goes out when the player switches to something else, has no torch left, or dies. In build view it stays lit.
- Survival, story and horde. `/longsim` has no held torches; survivors only ever equip weapons.

## Approaches

1. **Chosen by Alex: the torch takes one of the 6 pooled point lights.** Real shadows, no cost while nobody
   holds one; where many lamps are, the least important one goes dark meanwhile.
2. An extra light without shadows, like the flashlight. Shines through walls and costs every pixel all the time.
3. Seven lights with shadows. The dearest on every machine.

## How it works

- **Server**: a player's entry in `netState` gets `torch: 1` while the equipped belt slot is a torch. A field
  of its own, left out otherwise; `weapon` stays `'fists'`, because it means weapons.
- **Own torch**: known from the player's own belt (`inventory.equippedItemId()`), not from the server's state, so
  that it answers at once. One slot of the pool is reserved for it as long as it is held, whatever the ranking
  says. Its position follows every frame; it does not fade behind the player.
- **Taking and giving back the slot**: the light that has to make room is the one worth least, and goes out at
  once. Afterwards the slot goes back to the lamps, which fade in as usual.
- **Other players' torches** are ordinary emitters and compete by what is seen of their light. They move: the
  light follows every frame, but the ranking follows their light over the floor again only after 1 m, because
  that is what costs rays. Beyond the draw distance they are left out.
- **In the hand of a character**: the model `modelFor('torch')` with a flame, by way of `Character.hold`, with a
  grip of its own (upright). It casts no shadow, or it would darken the place it lights.
- **The number of lights never changes while playing.** The pool is made, once, as soon as the player has a
  torch in the belt or somebody else holds one, not only when the own torch is drawn, where the stutter would be felt.
- Shadow quality Low and Off: no shadows, as with planted torches.

## Not part of it

Zombies do not notice a torch. Torches do not burn down. The flashlight stays as it is, and others still do
not see it.

## How to tell it works

- Tests: `torch` in `netState` only while it is held; the reserved slot (taken at once, kept against brighter
  lamps, given back); a moving emitter is followed without new rays below 1 m.
- In the real client at night: the ground around lights up when the torch is drawn, a wall keeps the light out
  of the next room, and `renderer.info.programs.length` does not grow when it is drawn and put away.
- Two clients: one sees the other's torch, flame and light move along.
- Report `ahxyu` is marked solved with a description.
