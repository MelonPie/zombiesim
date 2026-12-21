// Where things go: the perimeter ring around the home, the trap strip in front of it, the
// rooms of the house and the yard, and where people stand when it gets serious. Where a
// new thing is put depends on what it is for (`place`): helpers of the strawberry beds
// between the beds, the rain barrel where people pass most, lights where it is dark, an
// alarm by the side they come from. Geometry only; what gets built and when is decided in
// autopilot.js and by the leader.

import { SIM, SIDES } from '../../shared/longsimDefs.js';
import { STRUCTURES } from '../../shared/constants.js';
import { HOME, inRoom } from '../../shared/homeplan.js';
import { V } from '../../shared/voxel.js';
import { sideOfPoint, sideVec } from '../hordePlans.js';

const R = SIM.RING, HX = HOME.w / 2, HZ = HOME.d / 2;
export { sideVec };
export const sideAt = (x, z) => sideOfPoint(0, 0, x, z);
const GATES = { north: 0, south: 0 };
const dist = (a, b, x, z) => Math.hypot(a - x, b - z);

// Every metre of a ring. A side owns its corner (i = -R), so none is there twice.
export function ringSlots(r = R, name = 'ring') {
  const out = [];
  for (const side of SIDES) {
    const v = sideVec(side), along = { x: -v.z, z: v.x };
    for (let i = -r; i < r; i++) {
      const kind = name === 'outer' ? 'barricade' : GATES[side] === i ? 'gate' : (i + r) % 3 === 1 && Math.abs(i) < r - 1 ? 'loophole' : 'palisade';
      out.push({ id: `${name}:${side}:${i}`, side, i, kind, corner: i === -r, x: v.x * r + along.x * i, z: v.z * r + along.z * i, rot: Math.atan2(v.x, v.z) });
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

const GX = HX + 3; // the strawberry beds stand in a column on each side of the house
const GZ = [-6.3, -2.1, 2.1, 6.3];
const at = (x, z, rot = 0) => ({ x, z, rot });
const YARD = {
  garden: GZ.flatMap((z) => [-GX, GX].map((x) => at(x, z))),
  // in the gaps between the beds and at both ends of a column: the helpers of a garden
  beside: [-4.2, 0, 4.2, -8.6, 8.6].flatMap((z) => [-GX, GX].map((x) => at(x, z))),
  // the rest of the yard, in rows before and behind the house, the gate lane kept free
  small: [HZ + 2.6, HZ + 4.8, HZ + 6.8].flatMap((dz) => [-1, 1].flatMap((s) => [2, 3.6, 5.2, 6.8, 8.4, 10, 11.6].flatMap((x) => [-x, x]).map((x) => at(x, s * dz, s > 0 ? Math.PI : 0)))),
  torch: [[R - 2.2, R - 2.2], [-(R - 2.2), -(R - 2.2)], [R - 2.2, -(R - 2.2)], [-(R - 2.2), R - 2.2], [1.6, R - 2], [-1.6, -(R - 2)], [R - 2, 3.2], [-(R - 2), -3.2], [1.4, HZ + 0.8], [-1.4, -(HZ + 0.8)], [-(R - 2), 3.2], [R - 2, -3.2]].map(([x, z]) => at(x, z)),
  tower: [[7.5, R - 2.2], [-7.5, -(R - 2.2)], [-7.5, R - 2.2], [7.5, -(R - 2.2)], [R - 2.2, 10.2], [-(R - 2.2), -10.2]].map(([x, z]) => at(x, z)),
};
const ROOM = {
  bed: HOME.beds.map(([x, z]) => at(x, z, x < -5 ? Math.PI / 2 : -Math.PI / 2)),
  chest: HOME.chests.map(([x, z, r]) => at(x, z, r)),
  bench: [at(...HOME.bench)],
};

export class Plans {
  constructor(world) { this.world = world; this.slots = RING; this.front = FRONT; this.outer = OUTER; this._windows = null; }

  at(slot) { return this.world.structures.get(slot.id); }
  free(x, z, half = 0.5) {
    const w = this.world;
    for (const s of w.structures.values()) {
      const h = (STRUCTURES[s.type]?.half ?? 0.7) + half - 0.05;
      if (Math.abs(s.x - x) < h && Math.abs(s.z - z) < h) return false;
    }
    for (const b of Object.values(w.buildings)) for (const c of b.containers) { const p = w._containerWorld(b, c); if (Math.abs(p.x - x) < half + 0.3 && Math.abs(p.z - z) < half + 0.3) return false; }
    return !w.treeAt(x, z);
  }

  side(side) {
    const mine = this.slots.filter((s) => s.side === side), up = mine.filter((s) => this.at(s));
    const traps = this.front.filter((s) => s.side === side && this.at(s));
    const hp = up.length ? up.reduce((n, s) => { const t = this.at(s); return n + t.hp / (t.maxHp || STRUCTURES[t.type].health); }, 0) / up.length : 0;
    return { side, total: mine.length, up: up.length, share: up.length / mine.length, hp, traps: traps.length, outer: this.outerShare(side) };
  }

  openOuter(side) { return OUTER.filter((s) => (!side || s.side === side) && !this.at(s) && !this.world.treeAt(s.x, s.z)).sort((a, b) => Math.abs(a.i) - Math.abs(b.i)); }
  outerShare(side = null) { const l = OUTER.filter((s) => !side || s.side === side); return l.filter((s) => this.at(s)).length / l.length; }
  closed() { return this.slots.every((s) => this.at(s)); }
  share() { return this.slots.filter((s) => this.at(s)).length / this.slots.length; }
  openSlots(side, lost = new Set()) {
    return this.slots.filter((s) => (!side || s.side === side) && !this.at(s)).sort((a, b) => lost.has(b.id) - lost.has(a.id) || Math.abs(a.i) - Math.abs(b.i));
  }
  openFront(side) {
    return this.front.filter((s) => s.side === side && !this.at(s) && !this.world.treeAt(s.x, s.z))
      .sort((a, b) => a.row - b.row || (Math.abs(a.i) % 2) - (Math.abs(b.i) % 2) || Math.abs(a.i) - Math.abs(b.i));
  }

  // ---- the house ----

  // Boards and furniture of the house as it was found.
  furnishing() {
    return [...HOME.inner.map(([x, z]) => ({ type: 'partition', x, z, rot: Math.abs(x) === 2 ? Math.PI / 2 : 0, id: `inner:${x}:${z}` })),
      ...HOME.props.map(([look, x, z, rot], i) => ({ type: 'prop', look, x, z, rot, id: `prop:${i}` }))];
  }
  rooms() { return { ...HOME.rooms, ...Object.fromEntries(Object.entries(HOME.annexes).filter(([k]) => this.annexDone(k)).map(([k, a]) => [k, a.room])) }; }
  roomAt(x, z) { return Object.entries(this.rooms()).find(([, r]) => inRoom(r, x, z))?.[0] || null; }
  indoors(x, z) { return !!this.roomAt(x, z); }

  // A room they can add to the house: boards in the yard, then a doorway knocked into the wall.
  annexWalls(k) { return HOME.annexes[k].walls.map(([x, z]) => ({ id: `annex:${k}:${x}:${z}`, type: 'partition', x, z, rot: Math.abs(x) === 8 || Math.abs(x) === 2 ? Math.PI / 2 : 0 })); }
  annexDone(k) { return this.annexWalls(k).every((s) => this.at(s)) && this.doorwayOpen(k); }
  doorCells(k) {
    const a = HOME.annexes[k], v = this.world.buildings['ls-home'].vox, gz = a.door.side > 0 ? v.gz0 + v.nz - 1 : v.gz0, out = [];
    for (let gx = Math.floor(a.door.x0 / V); gx < Math.floor(a.door.x1 / V); gx++) for (let k2 = 1; k2 <= 5; k2++) out.push(`${gx},${v.baseVy + k2},${gz}`);
    return out;
  }
  doorwayOpen(k) { return this.doorCells(k).every((c) => this.world.destroyed.has(c)); }
  // What is in the way of an annex, so that it would have to be moved first.
  annexBlockers(k) {
    const r = HOME.annexes[k].room, pad = 1;
    return [...this.world.structures.values()].filter((s) => !s.id.startsWith('annex:') && !s.id.startsWith('ring:') && s.x > r.x0 - pad && s.x < r.x1 + pad && s.z > r.z0 - pad && s.z < r.z1 + pad);
  }

  // ---- where a new thing goes ----

  // { x, z, rot, why } or null. `effect` is what an invention does; plain things go by type.
  place(type, effect = null, sim = null) {
    const half = type === 'garden' ? 1.5 : type === 'bed' ? 0.5 : 0.45;
    const ok = (p) => this.free(p.x, p.z, half) && !this._inAnnexToBe(p, type);
    const first = (list, why) => { const p = list.find(ok); return p && { ...p, why }; };
    const best = (list, score, why) => { let b = null, bs = -Infinity; for (const p of list) { if (!ok(p)) continue; const s = score(p); if (s > bs) { bs = s; b = p; } } return b && { ...b, why: typeof why === 'function' ? why(b) : why }; };
    // 30 m: nothing of the kind anywhere near (Infinity would make every spot equally bad)
    const near = (types, p) => { let d = 30; for (const s of this.world.structures.values()) if (types.includes(s.type) || types.includes(s.effect)) d = Math.min(d, dist(s.x, s.z, p.x, p.z)); return d; };
    const yard = [...YARD.small, ...YARD.beside];
    const room = (name) => [...this._roomSpots()].filter((p) => !name || this.roomAt(p.x, p.z) === name);
    switch (effect || type) {
      case 'garden': return first(YARD.garden, 'in the column of beds beside the house');
      case 'bed': return first([...ROOM.bed, ...room()], 'in the bedroom') || first(yard, 'in the yard, the house is full');
      case 'chest': return first([...ROOM.chest, ...room('living'), ...room()], 'with the other stores') || best(yard, (p) => -near(['chest'], p), 'in the yard, the house is full');
      case 'bench': return first(ROOM.bench, 'in the living room') || best(yard, (p) => -Math.hypot(p.x, p.z), 'close to the house');
      case 'tower': return best(YARD.tower, (p) => (sim ? sim.threatOf(sideAt(p.x, p.z)) : 0), (p) => `at the ${sideAt(p.x, p.z)} wall, where they come from`);
      case 'torch': case 'light': return best([...YARD.torch, ...yard], (p) => Math.min(near(['torch', 'light'], p), 12) + (YARD.torch.includes(p) ? 3 : 0), 'where it is still dark');
      case 'water': case 'grow': return best([...YARD.beside, ...yard], (p) => -near(['garden'], p) + (YARD.beside.includes(p) ? 2 : 0), 'right beside the strawberry beds');
      case 'rainbarrel': return best([...yard, ...YARD.beside], (p) => (sim ? sim.trafficAt(p.x, p.z) : 0) * 2 - near(['garden'], p) * 0.15 - near(['rainbarrel'], p) * -0.1, 'where people pass most, close to the beds');
      case 'alarm': return best(yard, (p) => (sim ? sim.threatOf(sideAt(p.x, p.z)) : 0) * 3 - Math.min(Math.abs(p.x), Math.abs(p.z)) * 0.2, (p) => `by the ${sideAt(p.x, p.z)} wall, where they come from`);
      case 'heal': case 'comfort': return first(room('bedroom'), 'in the bedroom') || best(yard, (p) => -Math.hypot(p.x, p.z), 'next to the house');
      case 'workshop': return best([...room('living'), ...yard], (p) => -near(['bench'], p), 'next to the workbench');
      case 'storage': return best([...room(), ...yard], (p) => -near(['chest'], p), 'with the other stores');
      case 'cook': return best([...room('kitchen'), ...yard], (p) => -dist(p.x, p.z, 0, HZ + 1), 'by the kitchen');
      default: return best(yard, (p) => -Math.hypot(p.x, p.z) * 0.3, 'in the yard');
    }
  }
  // Free floor in the rooms: on a half-metre grid, away from walls and doorways.
  _roomSpots() {
    if (this._spots) return this._spots;
    const out = [];
    for (const [name, r] of Object.entries(this.rooms())) {
      if (name === 'hall') continue;
      for (let x = r.x0 + 0.6; x <= r.x1 - 0.5; x += 1.1) for (let z = r.z0 + 0.6; z <= r.z1 - 0.5; z += 1.1) {
        const edge = x < r.x0 + 1.2 || x > r.x1 - 1.2 || z < r.z0 + 1.2 || z > r.z1 - 1.2; // along the walls only
        if (edge) out.push(at(+x.toFixed(2), +z.toFixed(2)));
      }
    }
    return (this._spots = out);
  }
  forget() { this._spots = null; this._windows = null; }
  _inAnnexToBe(p, type) { return type !== 'partition' && Object.values(HOME.annexes).some((a) => inRoom(a.room, p.x, p.z, 0.6)) && !Object.keys(HOME.annexes).some((k) => this.annexDone(k) && inRoom(HOME.annexes[k].room, p.x, p.z)); }

  // Places to stand and shoot from on a side, best first: behind the loopholes once the ring
  // is closed, the windows of the house before that.
  posts(side) {
    const v = sideVec(side), face = { x: v.x * 60, z: v.z * 60 };
    if (this.closed() || this.side(side).share > 0.9) {
      return this.slots.filter((s) => s.side === side && s.kind === 'loophole').sort((a, b) => Math.abs(a.i) - Math.abs(b.i))
        .map((s) => ({ x: s.x - v.x * 0.95, z: s.z - v.z * 0.95, face: { x: s.x + v.x * 40, z: s.z + v.z * 40 }, at: 'wall' }))
        .filter((p) => !this.world.isSolid(p.x, p.z));
    }
    return this.windows(side).map((p) => ({ ...p, face, at: 'house' })).filter((p) => !this.world.isSolid(p.x, p.z));
  }
  // The windows of the house, read off its walls, and where to stand behind each.
  windows(side) {
    if (!this._windows) {
      this._windows = {};
      const b = this.world.buildings['ls-home'], v = b.vox, row = v.baseVy + 3, inside = 0.95;
      const isOpen = (gx, gz) => !this.world.vctx.buildings.length || !solidAt(this.world, gx, row, gz);
      for (const s of SIDES) {
        const cells = [];
        if (s === 'north' || s === 'south') { const gz = s === 'north' ? v.gz0 : v.gz0 + v.nz - 1; for (let gx = v.gx0 + 1; gx < v.gx0 + v.nx - 1; gx++) if (isOpen(gx, gz)) cells.push((gx + 0.5) * V); }
        else { const gx = s === 'west' ? v.gx0 : v.gx0 + v.nx - 1; for (let gz = v.gz0 + 1; gz < v.gz0 + v.nz - 1; gz++) if (isOpen(gx, gz)) cells.push((gz + 0.5) * V); }
        const groups = [];
        for (const c of cells) { const g = groups.at(-1); if (g && c - g.at(-1) < 0.6) g.push(c); else groups.push([c]); }
        const vec = sideVec(s);
        this._windows[s] = groups.filter((g) => g.length <= 3 && Math.abs((g[0] + g.at(-1)) / 2) > 1.2).map((g) => { const m = (g[0] + g.at(-1)) / 2; return vec.x ? { x: vec.x * (HX - inside), z: m } : { x: m, z: vec.z * (HZ - inside) }; });
      }
    }
    return this._windows[side];
  }

  // Somewhere indoors, out of the line of fire: the hallway.
  shelter(n = 0) { const [x, z] = HOME.shelter[n % HOME.shelter.length]; return { x, z }; }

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
// the voxel at a cell is wood or stone and not broken
function solidAt(world, gx, gy, gz) {
  const b = world.buildings['ls-home'];
  return !!buildingMaterial(b, gx, gy, gz) && !world.destroyed.has(`${gx},${gy},${gz}`);
}
import { buildingMaterialAt as buildingMaterial } from '../../shared/voxel.js';
