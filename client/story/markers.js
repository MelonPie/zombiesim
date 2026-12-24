// Where the markers of a goal go on the screen (#42): over their places, held at the edge for
// what is outside the picture, and never on top of each other.
const LINE = 18, CHAR = 8.2, PAD = 6; // pixels: 13 px bold, see .story-marker
const EDGE = { x: 0.92, y: 0.8 };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// `marks` in a fixed order with { text, x, y, behind }, x and y as projected (-1 to 1, y up).
// Returns their middles in pixels, in the same order.
export function placeMarkers(marks, w, h) {
  const top = (1 - EDGE.y) / 2 * h, bottom = h - top;
  const out = marks.map((m) => {
    const half = (m.text.length * CHAR + PAD) / 2, side = Math.min(w / 2, Math.max((1 - EDGE.x) / 2 * w, half));
    return { half, x: clamp(((m.behind ? -m.x : m.x) + 1) / 2 * w, side, w - side), y: m.behind ? bottom : clamp((1 - m.y) / 2 * h, top, bottom) };
  });
  // from the top down each makes room for the one above it, then from the bottom up, so that
  // nothing is pushed off the screen; sort() keeps the given order where two are level
  const rows = [...out].sort((a, b) => a.y - b.y), meet = (a, b) => Math.abs(a.x - b.x) < a.half + b.half;
  for (const [i, m] of rows.entries()) for (const o of rows.slice(0, i)) if (meet(m, o)) m.y = Math.max(m.y, o.y + LINE);
  for (let i = rows.length - 1; i >= 0; i--) {
    rows[i].y = Math.min(rows[i].y, bottom);
    for (const o of rows.slice(i + 1)) if (meet(rows[i], o)) rows[i].y = Math.min(rows[i].y, o.y - LINE);
  }
  return out.map(({ x, y }) => ({ x, y }));
}
