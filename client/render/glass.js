// What one sees of the glass (shared/glass.js): panes, the frame round the outside of a window, the shards
// in a broken one, and the splinters that fly. Built with the chunk by voxelworld.js.
import * as THREE from 'three';
import { V } from '@shared/voxel.js';
import { slotsIn, frameSides, INTACT } from '@shared/glass.js';

const WIDE = 0.05, DEEP = 0.04, THIN = 0.01; // of the frame; half its depth; half a pane

let _mats = null;
export function glassMaterials() {
  return (_mats ??= {
    // each side is a face of its own, so that looking through never adds up two of them
    pane: new THREE.MeshStandardMaterial({ color: 0xb9d6de, transparent: true, opacity: 0.28, depthWrite: false, roughness: 0.1 }),
    frame: new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.8 }),
  });
}

// Everything below is drawn in the plane of the pane: `a` along it, `y` up, `d` out of it.
function drawer(bucket, slot) {
  const x0 = slot.gx * V, y0 = slot.gy * V, z0 = slot.gz * V, m = V / 2, onX = slot.axis === 'x';
  const put = ([a, y, d], n) => {
    if (onX) { bucket.p.push(x0 + a, y0 + y, z0 + m + d); bucket.n.push(n[0], n[1], n[2]); } else { bucket.p.push(x0 + m + d, y0 + y, z0 + a); bucket.n.push(n[2], n[1], n[0]); }
  };
  // turning the axes round mirrors, so the corners go the other way there
  const tri = (a, b, c, n) => { for (const v of onX ? [a, b, c] : [a, c, b]) put(v, n); };
  const quad = (a, b, c, d, n) => { tri(a, b, c, n); tri(a, c, d, n); };
  return {
    // a thin sheet: its front and its back
    sheet(pts) { for (const s of [1, -1]) for (let i = 1; i + 1 < pts.length; i++) { const [p, q, r] = [pts[0], pts[i], pts[i + 1]].map(([a, y]) => [a, y, s * THIN]); if (s > 0) tri(p, q, r, [0, 0, 1]); else tri(p, r, q, [0, 0, -1]); } },
    bar(a0, y0, a1, y1) {
      const D = DEEP;
      quad([a0, y0, D], [a1, y0, D], [a1, y1, D], [a0, y1, D], [0, 0, 1]);
      quad([a1, y0, -D], [a0, y0, -D], [a0, y1, -D], [a1, y1, -D], [0, 0, -1]);
      quad([a1, y0, D], [a1, y0, -D], [a1, y1, -D], [a1, y1, D], [1, 0, 0]);
      quad([a0, y0, -D], [a0, y0, D], [a0, y1, D], [a0, y1, -D], [-1, 0, 0]);
      quad([a0, y1, D], [a1, y1, D], [a1, y1, -D], [a0, y1, -D], [0, 1, 0]);
      quad([a0, y0, -D], [a1, y0, -D], [a1, y0, D], [a0, y0, D], [0, -1, 0]);
    },
  };
}

// 0 to 1, the same for everybody and at every rebuild
const roll = (s, i) => { const h = Math.sin(s.gx * 12.9898 + s.gy * 78.233 + s.gz * 37.719 + i * 4.581) * 43758.5453; return h - Math.floor(h); };

// Two or three teeth of glass at each side of a broken pane that has a frame.
function shards(draw, slot, sides) {
  let i = 0;
  for (const [side, on] of Object.entries(sides)) {
    if (!on) { i += 9; continue; }
    const n = 2 + Math.floor(roll(slot, i++) * 2), step = V / n;
    for (let k = 0; k < n; k++) {
      const from = k * step + roll(slot, i++) * step * 0.2, to = (k + 1) * step - roll(slot, i++) * step * 0.2 - 0.01, tip = 0.08 + roll(slot, i + 9) * 0.12, mid = from + (to - from) * (0.25 + 0.5 * roll(slot, i + 17));
      if (side === 'down') draw.sheet([[from, 0], [to, 0], [mid, tip]]);
      else if (side === 'up') draw.sheet([[to, V], [from, V], [mid, V - tip]]);
      else if (side === 'lo') draw.sheet([[0, to], [0, from], [tip, mid]]);
      else draw.sheet([[V, from], [V, to], [V - tip, mid]]);
    }
  }
}

// The glass in a square of columns as { panes, frames }, each { p, n } or null. `skip(gx, gy, gz)`: the cutaway.
export function buildGlass(vctx, gx0, gz0, size, skip = null) {
  const panes = { p: [], n: [] }, frames = { p: [], n: [] };
  for (const s of slotsIn(vctx, gx0, gz0, size)) {
    if (skip?.(s.gx, s.gy, s.gz)) continue;
    const sides = frameSides(vctx, s), glass = drawer(panes, s), wood = drawer(frames, s);
    if (s.state === INTACT) glass.sheet([[0, 0], [V, 0], [V, V], [0, V]]); else shards(glass, s, sides);
    const lo = sides.lo ? WIDE : 0, hi = V - (sides.hi ? WIDE : 0); // the bars above and below fit between the upright ones
    if (sides.lo) wood.bar(0, 0, WIDE, V);
    if (sides.hi) wood.bar(V - WIDE, 0, V, V);
    if (sides.down) wood.bar(lo, 0, hi, WIDE);
    if (sides.up) wood.bar(lo, V - WIDE, hi, V);
  }
  return { panes: panes.p.length ? panes : null, frames: frames.p.length ? frames : null };
}

// A pane with its frame, standing on y = 0 in the middle of its cell, for the ghost of build mode.
export function paneModel() {
  const g = new THREE.Group(), { pane, frame } = glassMaterials(), slot = { gx: 0, gy: 0, gz: 0, axis: 'x' }, p = { p: [], n: [] }, f = { p: [], n: [] };
  drawer(p, slot).sheet([[0, 0], [V, 0], [V, V], [0, V]]);
  for (const b of [[0, 0, WIDE, V], [V - WIDE, 0, V, V], [WIDE, 0, V - WIDE, WIDE], [WIDE, V - WIDE, V - WIDE, V]]) drawer(f, slot).bar(...b);
  for (const [b, m] of [[p, pane], [f, frame]]) { const mesh = new THREE.Mesh(geometryOf(b), m); mesh.position.set(-V / 2, 0, -V / 2); g.add(mesh); }
  return g;
}
export function geometryOf({ p, n }) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  return geo;
}

// Splinters: one mesh for all of them, the oldest are used again.
const COUNT = 48, LIFE = 0.8, EACH = 8;
export function splinters(scene) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.04, -0.03, 0, 0.05, -0.02, 0, 0, 0.05, 0], 3));
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xcfe6ec, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false }), COUNT);
  mesh.frustumCulled = false; mesh.visible = false;
  scene.add(mesh);
  const bits = Array.from({ length: COUNT }, () => ({ left: 0, at: new THREE.Vector3(), v: new THREE.Vector3(), rot: new THREE.Euler(), spin: 0 }));
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), rnd = (n) => (Math.random() - 0.5) * n;
  let next = 0;
  return {
    // `at`: [[x, y, z, axis], ...], as in the event glassBreak
    burst(at) {
      const each = Math.max(3, Math.min(EACH, Math.floor(COUNT / at.length)));
      for (const [x, y, z, axis] of at) for (let i = 0; i < each; i++) {
        const b = bits[next]; next = (next + 1) % COUNT;
        const along = rnd(V), out = rnd(2.4);
        b.left = LIFE; b.spin = rnd(16); b.rot.set(rnd(6), rnd(6), rnd(6));
        b.at.set(x + (axis === 'x' ? along : 0), y + rnd(V), z + (axis === 'x' ? 0 : along));
        b.v.set(axis === 'x' ? rnd(0.8) : out, rnd(1.5), axis === 'x' ? out : rnd(0.8));
      }
      mesh.visible = true;
    },
    update(dt) {
      if (!mesh.visible) return;
      let any = false;
      bits.forEach((b, i) => {
        b.left = Math.max(0, b.left - dt);
        if (b.left) { any = true; b.v.y -= 9.8 * dt; b.at.addScaledVector(b.v, dt); b.rot.x += b.spin * dt; b.rot.y += b.spin * 0.7 * dt; }
        mesh.setMatrixAt(i, M.compose(b.at, Q.setFromEuler(b.rot), S.setScalar(Math.min(1, b.left * 4))));
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = any;
    },
  };
}
