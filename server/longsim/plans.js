// Where things go: the perimeter ring around the home, the trap strip in front of it, the
// places in the house and yard, and where people stand when it gets serious. Geometry
// only; what gets built and when is decided in autopilot.js and by the leader.

import { SIM, SIDES } from '../../shared/longsimDefs.js';
import { STRUCTURES } from '../../shared/constants.js';
import { sideOfPoint, sideVec } from '../hordePlans.js';

const R = SIM.RING;
export { sideVec };
export const sideAt = (x, z) => sideOfPoint(0, 0, x, z);
const GATES = { north: 0, south: 0 };

// Every metre of the perimeter. A side owns its corners clockwise, so none is there twice.
export function ringSlots(R = SIM.RING, name = 'ring') {
  const out = [];
  for (const side of SIDES) {
    const v = sideVec(side), along = { x: -v.z, z: v.x };
    for (let i = -R; i < R; i++) {
      const kind = GATES[side] === i ? 'gate' : name === 'outer' ? 'barricade' : (i + R) % 3 === 1 && Math.abs(i) < R - 1 ? 'loophole' : 'palisade';
      out.push({ id: `${name}:${side}:${i}`, side, i, kind, x: v.x * R + along.x * i, z: v.z * R + along.z * i, rot: Math.atan2(v.x, v.z) });
    }
  }
  return out;
}
const RING = ringSlots(), OUTER = ringSlots(SIM.OUTER, 'outer');
const FRONT = SIDES.flatMap((side) => {
  const v = sideVec(side), along = { x: -v.z, z: v.x };
  return [1.6, 2.8].flatMap((off, row) => Array.from({ length: 2 * R - 2 }, (_, k) => k - R + 1).map((i) => ({
    id: `front:${side}:${row}:${i}`, side, i, row, x: v.x * (R + off) + along.x * i, z: v.z * (R + off) + along.z * i, rot: Math.atan2(v.x, v.z),
  }))).filter((s) => !(side in GATES) || Math.abs(s.i) > 1); // nobody builds a trap into their own way out
});

const HOUSE = {
  bed: [[-4.4, -3.4], [-4.4, -1.6], [-4.4, 0.2], [-4.4, 2], [4.4, -1.6], [4.4, 0.2]].map(([x, z]) => ({ x, z, rot: x < 0 ? Math.PI / 2 : -Math.PI / 2 })),
  chest: [[4.9, 2], [4.9, 3.2], [2.6, 3.9], [-4.9, 3.6], [-2.6, 3.9], [-1.5, -3.9]].map(([x, z]) => ({ x, z, rot: z > 3.5 ? Math.PI : z < -3.5 ? 0 : x < 0 ? Math.PI / 2 : -Math.PI / 2 })),
  bench: [{ x: 1.9, z: -1.4, rot: Math.PI }],
};
const YARD = {
  garden: [-6, -2, 2, 6].flatMap((z) => [-9, 9].map((x) => ({ x, z, rot: 0 }))),
  small: [8.4, -8.4, 10.6, -10.6].flatMap((z) => [-3.5, 3.5, -5.5, 5.5, -7.5, 7.5, -1.8, 1.8, -9.4, 9.4, -11.2, 11.2].map((x) => ({ x, z, rot: z > 0 ? Math.PI : 0 }))),
  torch: [[11, 11], [-11, -11], [11, -11], [-11, 11], [2, 11.5], [-2, -11.5], [11.5, 4], [-11.5, -4], [1.2, 6], [-1.2, -6], [-11.5, 4], [11.5, -4]].map(([x, z]) => ({ x, z, rot: 0 })),
  tower: [[7.5, 11], [-7.5, -11], [-7.5, 11], [7.5, -11], [11, 7.5], [-11, -7.5]].map(([x, z]) => ({ x, z, rot: 0 })),
};

export class Plans {
  constructor(world) { this.world = world; this.slots = RING; this.front = FRONT; }

  at(slot) { return this.world.structures.get(slot.id); }
  free(x, z, half = 0.5) {
    const w = this.world;
    for (const s of w.structures.values()) {
      const h = (STRUCTURES[s.type]?.half ?? 0.7) + half - 0.05;
      if (Math.abs(s.x - x) < h && Math.abs(s.z - z) < h) return false;
    }
    return !w.treeAt(x, z);
  }

  side(side) {
    const mine = this.slots.filter((s) => s.side === side), up = mine.filter((s) => this.at(s));
    const traps = this.front.filter((s) => s.side === side && this.at(s));
    const hp = up.length ? up.reduce((n, s) => { const t = this.at(s); return n + t.hp / (t.maxHp || STRUCTURES[t.type].health); }, 0) / up.length : 0;
    return { side, total: mine.length, up: up.length, share: up.length / mine.length, hp, traps: traps.length, outer: this.outerShare(side) };
  }

  // The low ring further out, from the middle of a side outwards.
  openOuter(side) { return OUTER.filter((s) => (!side || s.side === side) && !this.at(s) && !this.world.treeAt(s.x, s.z)).sort((a, b) => Math.abs(a.i) - Math.abs(b.i)); }
  outerShare(side = null) { const l = OUTER.filter((s) => !side || s.side === side); return l.filter((s) => this.at(s)).length / l.length; }

  closed() { return this.slots.every((s) => this.at(s)); }
  share() { return this.slots.filter((s) => this.at(s)).length / this.slots.length; }

  // Open ring slots of a side, from its middle outwards; what stood before comes first.
  openSlots(side, lost = new Set()) {
    return this.slots.filter((s) => (!side || s.side === side) && !this.at(s))
      .sort((a, b) => lost.has(b.id) - lost.has(a.id) || Math.abs(a.i) - Math.abs(b.i));
  }

  // Trap spots in front of a side: close to the wall first, spread out.
  openFront(side) {
    return this.front.filter((s) => s.side === side && !this.at(s) && !this.world.treeAt(s.x, s.z))
      .sort((a, b) => a.row - b.row || (Math.abs(a.i) % 2) - (Math.abs(b.i) % 2) || Math.abs(a.i) - Math.abs(b.i));
  }

  spotFor(type) {
    const list = type === 'garden' ? YARD.garden : type === 'torch' ? YARD.torch : type === 'tower' ? YARD.tower
      : [...(HOUSE[type] || []), ...YARD.small];
    const half = type === 'garden' ? 1.5 : type === 'bed' ? 0.5 : 0.45;
    return list.find((p) => this.free(p.x, p.z, half)) || null;
  }

  // Places to stand and shoot from on a side, best first. With the ring closed that is
  // behind its loopholes; before that, the windows of the house.
  posts(side) {
    const v = sideVec(side), along = { x: -v.z, z: v.x }, face = { x: v.x * 60, z: v.z * 60 };
    if (this.closed() || this.side(side).share > 0.9) {
      return this.slots.filter((s) => s.side === side && s.kind === 'loophole').sort((a, b) => Math.abs(a.i) - Math.abs(b.i))
        .map((s) => ({ x: s.x - v.x * 0.95, z: s.z - v.z * 0.95, face: { x: s.x + v.x * 40, z: s.z + v.z * 40 }, at: 'wall' }))
        .filter((p) => !this.world.isSolid(p.x, p.z));
    }
    const deep = (v.x ? 6 : 5) - 1.05, windows = v.x ? [-2.9, 0.1, 3.1] : [-3.9, 2.1, -0.9];
    return windows.map((o) => ({ x: v.x * deep + along.x * o * (v.x ? Math.sign(along.z) : Math.sign(along.x)), z: v.z * deep + along.z * o * (v.x ? Math.sign(along.z) : Math.sign(along.x)), face, at: 'house' }))
      .filter((p) => !this.world.isSolid(p.x, p.z));
  }

  // Somewhere indoors, out of the line of fire, for the ones who cannot fight.
  shelter(n = 0) { return { x: [0.2, -1.6, 0.4, -1.4, 0, -1][n % 6], z: [0, 0.8, 1.6, -0.8, -1.4, 2.2][n % 6] }; }

  // The weakest standing piece of a side: where zombies who look around would bite.
  weakest(side) {
    let best = null, bh = Infinity;
    for (const s of this.slots) {
      if (s.side !== side || Math.abs(s.i) > R - 2) continue;
      const t = this.at(s), hp = t ? t.hp : 0;
      if (hp + Math.abs(s.i) * 2 < bh) { bh = hp + Math.abs(s.i) * 2; best = s; }
    }
    return best;
  }
}
