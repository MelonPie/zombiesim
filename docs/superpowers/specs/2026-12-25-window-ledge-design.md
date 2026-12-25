# Windows: only the pane blocks, and there is a ledge in front of it (#60)

Approved by Alex on 2026-12-25. From bug report `22hst`.

**Why.** A whole pane is drawn in the middle of its cell but stops a player's body in all of the 0.5 m. What
looks like a ledge cannot be used. The glass should stop one where one sees it.

**What gets built**
- For players an intact pane is a thin plane. The middle of the body comes up to 0.18 m to it (`PANE_GAP`), the
  corner of the camera's near plane at 16:9. Inside, outside, and for panes players placed.
- Space climbs onto the ledge in front of a whole pane. This reverses a decision of #47. One crouches there: a
  window is 1.5 m high. Crouched one can move sideways along the window; stepping back one drops down.
- From up there one breaks the panes in front (two for a crouched body) and goes in. Climbing breaks nothing.
- The ledge is not safe: the dead bite from the open side, and break the pane first from the other.

**Not in it.** The dead, the crew and animals keep asking by the cell; path search, prices, saves, messages and
looks stay. Nobody stands upright in a window.

**Approaches.** (1) A thin plane for players only: small, on the server only. Picked. (2) The pane drawn at the
inner edge: a deeper ledge outside, none inside, every window looks different. (3) Thin for everybody: the path
search would have to be reworked, and players gain nothing.

**Tried out** in a throwaway copy: in the test house a glazed window can be climbed from exactly the spots an empty
one can (36 of 60 tried, looking up to 0.8 rad aside), and from all 36 one breaks through. The dead bite
somebody on the ledge within 4 s from 3 to 8 m, both sides.

**Left to the builder.** Names and the order of the tests.
