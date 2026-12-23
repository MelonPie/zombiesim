# Lamps and torches that stay lit (#10)

Bug report `2026-12-22T23-52-39-379Z-z5hqs`: in the silo, light sometimes disappears when moving
through rooms.

## Why it happens

`WorldView._updateLights` (`client/render/world.js`) points 6 pooled lights at the 6 nearest
emitters, in a straight line, and swaps them instantly. Only pool slots 0 and 1 cast shadows.

1. A lamp behind a wall takes the slot of one the player can see. Calculated on the plan of the silo
   (37 emitters; a light counts as seen when floor within 65% of its range is in view): a seen light is
   left out on 163 of 484 squares of the lower floor and on 456 of 630 of the upper one. Up to 11
   lights are in view at once.
2. Lights in slots 2 to 5 shine through walls. When the order changes, one moves into slot 0 or 1,
   gets a shadow, and its light in the next room is gone.

This comes from the code and that calculation. It has not been watched in the running client yet; do
that first, so that there is a "before".

## Goal

Walking through any building, no light that the player can see the effect of goes out or comes on
abruptly, and none passes through walls or floors. In every mode: they all share `WorldView`.

Not wanted: new stutter (report nguor), a visibly lower frame rate, networking anything about light.
Not part of this: precomputed light, other lamp brightness, the sun, the flashlight.

## Approaches

- **Choose better and fade: picked by Alex.** Some light may still be left out where very many are in
  view, but the least noticeable one, and softly.
- About 16 lights and a fade: smallest change, but light still leaks and every pixel costs more.
- Light precomputed into the walls: no limit, but a rebuild, redone at every dig, and characters need a
  way of their own.

Alex decided: rooms that were lit through a wall may get darker.

## How it behaves

**Choosing.** Each emitter gets a handful of sample points on the surfaces it lights (rays from the
light through `raycastVoxel`), kept until voxels near it change. An emitter is *seen* when the eye has
a free line to the light or to one of its samples. The direction of view does not count: turning
round must not change any light. Seen emitters come first, ordered by how much they light what is
seen near the player; slots left over go to the nearest others with the present distance rule, so that
the next room is usually lit before one enters it. An emitter that has a slot keeps it unless another
is clearly more important, so standing on a border does not flicker.

**Slots.** An emitter keeps the same pooled light for as long as it is chosen; the order never moves
it to another slot.

**Fading.** Out over about 0.4 s, then the slot moves, then in over about 0.4 s. A light that loses its
power or is destroyed goes out at once, as today. The flicker of torches stays.

**Shadows.** With shadows on Full every pooled point light casts one. A shadow is redrawn when its slot
moves and when voxels change near it; otherwise the two nearest at the present rate and the others in
turn, a few times a second (`light.shadow.autoUpdate = false` and `needsUpdate`, which three 0.169
honours per light). On Low and Off there are no lamp shadows, as today, so light still passes through
walls there; choosing and fading work the same.

**Fixed counts stay.** The number of lights and of shadow casters is part of every shader's key. Both
stay constant, spare lights are parked. Pool: 8 point lights. A fragment shader is only guaranteed 16
textures: 8 point shadows + 2 floodlights + sun + at most 4 of a model = 15, so more does not fit.

Floodlights get the same choosing and fading; their pool stays at 2.

## Left to the builder

Number of samples, weights and times; where the choosing lives (a pure module that tests can load
without three.js is the obvious way); spreading the rays over frames. If 8 shadowed lights cost too
much, first redraw the distant ones less often, then go down to 6 lights; say so on the issue.

If a room of the silo becomes too dark to find the way in, add a torch to `TORCHES` in
`server/story/StoryRunner.js`.

## How to tell it works

- Headless test over the silo's plan: from every walkable square the pool holds the seen emitters, or
  8 seen ones where there are more; walking between neighbouring squares never moves a chosen emitter
  to another slot; two positions on a border do not alternate.
- In the real client: walk both floors on Full. No light goes out abruptly, none shows through a wall.
  Before and after pictures of the room of the report (x 17.6, y -5.5, z -8.5) on the issue.
- `renderer.info.programs.length` does not climb while walking past many torches, and the frame time
  in the silo and beside a dozen planted torches is reported before and after.
- Report `z5hqs` is marked solved on prod.
