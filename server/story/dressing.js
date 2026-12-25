// What stands in the bunker of "Quiet Hours" and in the compound above it, as plain lists:
// lights, switch boxes, furniture, bars, gates and the fence. StoryRunner.dress() places them.
// The map is siloPlan() in shared/worldgen.js; floor 0 is the lower one. Looks: client/render/mine.js.

// Where there is light, floor by floor, as [x, z]. Lamps need the generator, torches burn anyway:
// the first night has no other light on the way from the camper to the table, the generator and
// the tool bench. East of the gates there is none at all, that is where the dead live.
export const LAMPS = [
  [[-6.25, -14.75], [6.25, -8.75], [-23.75, -14.75], [-15.25, -14.75], [-34.25, -17.25], [-34.25, -6.25], // halls, kitchen, store
    [10.75, -10.75], [14.25, -5.75], [22.25, -5.75], [30.75, -5.75], [28.25, -14.75], [35.75, -13.25], [20.25, -15.25], [36.75, -4.25], // to the laboratory
    [-20.75, -1.75], [-9.75, -1.75], [-20.75, 4.75], [-9.75, 3.25], [-34.25, 12.75], [0.25, 1.25], // machines, fans, tunnel
    [-19.25, 21.75], [-10.75, 16.25], [4.25, 12.75]], // the cavern: camper, middle, pen
  [[0.25, -25.25], [8.75, -24.75], [12.75, -21.75], [20.75, -21.75], [28.75, -21.75], [35.75, -21.75], [21.25, -13.75], [29.25, -13.75], [36.75, -13.75]],
];
export const TORCHES = [
  [[-27.75, 21.75], [-18.25, 12.75], [-5.75, 16.75], [2.25, 5.75], [-2.25, -3.75], [5.25, 9.25], // cavern and tunnel
    [-8.25, -6.25], [-11.75, -8.75], [-27.25, -21.25], [-30.75, -12.75], [-37.25, -3.75], // halls, kitchen, store
    [-16.75, 0.25], [-25.25, -4.25], [-6.75, 5.25], [-25.25, 3.75], [-33.75, 9.75], // machines, fans
    [18.25, -6.25], [24.75, -19.25], [33.75, -9.75], [38.25, -6.25], [22.25, -11.75]], // to the laboratory
  [[11.75, -22.25], [15.25, -20.25], [24.75, -22.25], [32.75, -22.25], [23.25, -10.75], [26.75, -10.75], [38.25, -18.25], [-5.25, -23.75]],
];

// In the 7 m halls a lamp hangs on a cord: up at the ceiling it would hardly reach the floor, and
// client/render/lightpick.js would take it for one of the floor above.
export const CORD = 4.5;
export const lampAt = (floorY, ceiling) => (ceiling - floorY > CORD ? { y: floorY + CORD, cord: +(ceiling - floorY - CORD).toFixed(2) } : { y: ceiling });

// The generator in the machine hall and the switch boxes it feeds: each reaches POWER.RADIUS.
export const POWERED = [[8.25, -20.75, 0], [24.75, -9.75, 0], [38.25, -9.75, 0], [-6.75, 1.75, 0], [-24.75, 6.25, 0]];

// Squares of 0.7 m that fill a rectangle: how large things are solid.
export function fill(x0, z0, x1, z1) {
  const along = (a, b) => { const n = Math.max(1, Math.ceil((b - a) / 0.65)); return Array.from({ length: n }, (_, i) => (n === 1 ? (a + b) / 2 : a + 0.35 + (i * (b - a - 0.7)) / (n - 1))); };
  return along(x0, x1).flatMap((x) => along(z0, z1).map((z) => [+x.toFixed(2), +z.toFixed(2)]));
}
// w along x and d along z as it stands; `turn` a quarter turns the model.
const thing = (look, x, z, w, d, high, { floor = 0, turn = 0, cells = null } = {}) => ({
  look, x, z, floor, high, rot: (turn * Math.PI) / 2, cells: cells || fill(x - w / 2, z - d / 2, x + w / 2, z + d / 2),
});
export const FURNITURE = [
  thing('camper', -23.5, 17.5, 7, 3, 2.7),
  thing('patio', -24.5, 22.25, 0, 0, 0.8, { cells: [[-26, 21.8], [-24.5, 22.6], [-23.1, 22.2]] }),
  thing('cart', -1.9, 8.5, 2.2, 1.2, 1.8),
  thing('crates', -26.5, 13.1, 2.4, 1, 1.6), thing('files', -20.2, 9.5, 3, 0.6, 2.1), thing('files', -15.8, 9.5, 3, 0.6, 2.1),
  thing('crates', -8.7, 22.6, 2.4, 1, 1.6), thing('files', -16.5, 25.6, 3, 0.6, 2.1, { turn: 2 }), thing('crates', -3.8, 9.6, 1, 2.4, 1.6, { turn: 1 }),
  thing('longtable', -20.5, -19.8, 6, 0.9, 0.85), thing('longtable', -20.5, -16.4, 6, 0.9, 0.85), thing('longtable', -20.5, -10, 6, 0.9, 0.85),
  thing('operating', 27.5, -17.6, 2.1, 0.8, 0.95), thing('gurney', 19.6, -17, 2, 0.7, 0.9), thing('gurney', 19.6, -14.4, 2, 0.7, 0.9),
  thing('wreck', -9, -14, 2, 6, 2.2, { floor: 'surface', turn: 1 }),
];

// Beds, on the upper floor: bunk room and family room. [x, z, quarter turns; the head is at -z unturned]. Clear of
// the places people walk to, and no steel: that counts as a wall in the plan.
export const BEDS = [[19, -17.5, 1], [19, -15.5, 1], [19, -13, 1], [23, -17.5, 3], [27, -16, 1], [27, -13, 1]];

// Steel nobody bites through: the cell in the laboratory, the cage beside the gates (its bars
// open for whoever is led out, lead.js, and when everybody flees) and the two gates. [x, z, turned a quarter, which one moves]
const span = (a, b, step = 1) => Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => a + i * step);
export const BARS = [
  ...span(-19.5, -16.5).map((z) => [35, z, 1, ...(z === -18.5 || z === -17.5 ? ['cell'] : [])]), ...span(35.5, 38.5).map((x) => [x, -16, 0]),
  ...span(10.5, 14.5).map((z) => [6.5, z, 1, 'cage']),
];
export const GATES = { inner: 11.5, outer: 16.5, z: span(11.5, 14.5) };

// The shutter in the doorway of the laboratory, the only way in: two pieces side by side (#40).
export const SHUTTER = { x: [30.5, 31.5], z: -8 };

// The compound: chain-link all round, a gate to the south.
export const FENCE = { x0: -15, x1: 19, z0: -20, z1: -4, gate: 0.25 };
export function fence() {
  const { x0, x1, z0, z1, gate } = FENCE, out = [{ x: gate, z: z1, rot: 0, gate: true }];
  for (const x of span(x0 + 0.5, x1 - 0.5)) out.push({ x, z: z0, rot: 0 });
  for (let x = gate - 1; x > x0; x--) out.push({ x, z: z1, rot: 0 });
  for (let x = gate + 1; x < x1; x++) out.push({ x, z: z1, rot: 0 });
  for (const z of span(z0 + 0.5, z1 - 0.5)) out.push({ x: x0, z, rot: Math.PI / 2 }, { x: x1, z, rot: Math.PI / 2 });
  return out;
}
export const YARD = {
  barrel: [-11.75, -18.75], torches: [[-14, -19], [18, -19], [-14, -5], [18, -5]],
  floods: [[-14, -19, 0.9], [18, -19, -0.9], [18, -5, -2.1]], // they run off the generator below: light up here once that is mended
};
