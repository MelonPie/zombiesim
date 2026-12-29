// What lies on a cell of ground and how deep its corners are inside it (#34): the picture has to say
// the same as the blocks (paintLanes), only with the true lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { coverIndex, coverField, cellStrokes, bedOf, withBed } from '../shared/covers.js';
import { paintCells, paintLanes, makeVoxContext, V } from '../shared/voxel.js';
import { terrainHeight } from '../shared/terrain.js';
import { LIFT } from '../shared/smooth.js';
import { LEVEL_VY } from '../shared/lakes.js';
import { generateWorld } from '../shared/survival.js';
import { generateVillageWorld, generateHordeWorld } from '../shared/worldgen.js';

const N = 16;
const near = (a, b, what) => { assert.equal(a.length, b.length); a.forEach((n, i) => assert.ok(Math.abs(n - b[i]) < 1e-6, `${what || ''} ${a} is not ${b}`)); };
const cellAt = (index, gx, gz) => coverField(index, gx, gz, 1)(0, 0);
const WORLDS = [['Survival 31802', generateWorld(31802)], ['Survival 7', generateWorld(7)], ['village 5', generateVillageWorld(5)], ['horde 7331', generateHordeWorld(7331)]];
// every chunk with something on it
function chunksOf(L) {
  const all = paintLanes(paintCells(L.paint), L.lanes), out = new Set();
  for (const k of all.keys()) { const gx = Math.round(k / 131071), gz = k - gx * 131071; out.add(`${Math.floor(gx / N)},${Math.floor(gz / N)}`); }
  return [...out].map((s) => s.split(',').map(Number));
}

test('no lanes, no paint: grass everywhere', () => {
  for (const index of [coverIndex(), coverIndex([], []), coverIndex(undefined, null)]) {
    const f = coverField(index, -8, -8, N);
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) assert.deepEqual(f(x, z), { base: 'grass', over: [], mark: null });
  }
});

test('a straight road', () => {
  const road = (z) => coverIndex([], [{ kind: 'asphalt', w: 6, walk: 2, p: [[-20, z], [20, z]] }]);
  assert.deepEqual(cellAt(road(0), 0, 0), { base: 'asphalt', over: [], mark: null });
  const c = cellAt(road(0.25), 0, 6); // z 3..3.5
  assert.equal(c.base, 'paving'); assert.equal(c.over.length, 1); assert.equal(c.over[0].kind, 'asphalt');
  near(c.over[0].d, [0.25, 0.25, -0.25, -0.25]);
});

test('painted rectangles are the whole blocks they touch', () => {
  const f = (...p) => coverIndex([p]);
  const edge = cellAt(f(0.1, 0.1, 2.2, 2.2, 'paving'), 0, 2); // becomes 0..2.5
  assert.equal(edge.base, 'grass'); assert.equal(edge.over[0].kind, 'paving'); near(edge.over[0].d, [0, 0.5, 0, 0.5]);
  const thin = f(0, 0, 0.5, 5, 'line'); // no corner of it is inside, and still it is all line
  assert.deepEqual(cellAt(thin, 0, 4), { base: 'line', over: [], mark: null });
  assert.equal(cellAt(thin, 1, 4).over[0].kind, 'line');
  assert.deepEqual(cellAt(f(3, 0, 1, 5, 'paving'), 4, 4), { base: 'grass', over: [], mark: null }, 'turned inside out it covers no block');
});

test('painted rectangles that touch are one surface', () => {
  // the strips of a field, and a third one across their ends
  const index = coverIndex([[0, 0, 10, 2, 'soil'], [0, 2, 10, 4, 'soil'], [10, 0, 12, 4, 'soil']]);
  for (let gz = 1; gz < 7; gz++) for (let gx = 1; gx < 23; gx++) assert.deepEqual(cellAt(index, gx, gz), { base: 'soil', over: [], mark: null }, `${gx},${gz}`);
  assert.equal(cellAt(index, 5, 7).over.length, 1, 'the border round it stays');
  assert.equal(cellAt(index, 23, 3).over.length, 1);
});

test('a strip one block wide between two painted rectangles stays what it is', () => {
  const index = coverIndex([[0, 0, 10, 2, 'paving'], [0, 2.5, 10, 4, 'paving']], [{ kind: 'asphalt', w: 20, walk: 0, p: [[-20, 0], [20, 0]] }]);
  assert.deepEqual(cellAt(index, 8, 4), { base: 'asphalt', over: [], mark: null });
});

test('two roads that meet are one surface', () => {
  const index = coverIndex([], [{ kind: 'asphalt', w: 6, walk: 2, p: [[-20, 0.2], [20, 0.2]] }, { kind: 'asphalt', w: 4, walk: 2, p: [[0.2, 0], [0.2, 30]] }]);
  for (let gz = -14; gz < 30; gz++) for (let gx = -20; gx < 20; gx++) {
    const c = cellAt(index, gx, gz), kinds = [c.base, ...c.over.map((o) => o.kind)];
    assert.equal(new Set(kinds).size, kinds.length, `${gx},${gz}: ${kinds}`);
  }
});

test('picture and block agree, and two layers are enough', () => {
  for (const [name, L] of WORLDS) {
    const cells = paintLanes(paintCells(L.paint), (L.lanes || []).filter((l) => l.kind !== 'line')), index = coverIndex(L.paint, L.lanes);
    let n = 0, same = 0, most = 0;
    for (const [cx, cz] of chunksOf(L)) {
      const f = coverField(index, cx * N, cz * N, N), all = cellStrokes(index, cx * N, cz * N, N);
      for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
        const c = f(x, z), block = cells.get((cx * N + x) * 131071 + cz * N + z) || 'grass';
        most = Math.max(most, all(x, z).over.length);
        const top = [...c.over].reverse().find((o) => o.d.reduce((a, b) => a + b) > 0)?.kind || c.base;
        if (c.over.length) { n++; same += top === block; } else assert.equal(top, block, `${name}: ${cx * N + x},${cz * N + z} away from any border`);
      }
    }
    assert.ok(n > 100, name); assert.ok(same / n >= 0.995, `${name}: ${same} of ${n}`); assert.ok(most <= 2, `${name}: ${most} layers`);
  }
});

test('corners agree between neighbours, also from chunk to chunk and left of zero', () => {
  for (const [name, L] of WORLDS) {
    const index = coverIndex(L.paint, L.lanes);
    let n = 0;
    for (const [cx, cz] of chunksOf(L).filter((_, i) => i % 5 === 0)) {
      const fields = [0, 1].map((j) => [0, 1].map((i) => coverField(index, (cx + i) * N, (cz + j) * N, N)));
      const at = (x, z) => fields[z >> 4][x >> 4](x & 15, z & 15);
      for (let z = 0; z < 2 * N - 1; z++) for (let x = 0; x < 2 * N - 1; x++) {
        const c = at(x, z);
        for (const [o, mine, its] of [[at(x + 1, z), [1, 3], [0, 2]], [at(x, z + 1), [2, 3], [0, 1]]]) for (const a of c.over) {
          const b = o.over.find((q) => q.kind === a.kind);
          if (b) { n++; near(mine.map((i) => a.d[i]), its.map((i) => b.d[i]), `${name} ${cx},${cz} ${x},${z} ${a.kind}`); }
        }
      }
    }
    assert.ok(n > 100, `${name}: ${n}`);
  }
});

// ---- the bed of ponds and lakes (#73) ----
const POND = { basins: [{ x: 0, z: 0, rx: 8, rz: 5 }] };
const bedAt = (index, bed, gx, gz) => withBed(coverField(index, gx, gz, 1), bed, gx, gz)(0, 0);
const cornersOf = (bed, gx, gz) => [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => bed((gx + i) * V, (gz + j) * V));

test('the bed of a pond is mud', () => {
  const bed = bedOf(POND), none = coverIndex();
  assert.equal(bedOf(undefined), null); assert.equal(bedOf({ basins: [], land: { lakes: [] } }), null);
  assert.ok(bedOf({ land: { lakes: POND.basins } })(0, 0) > 5, 'a lake as well');
  const cells = coverField(none, 0, 0, 1); assert.equal(withBed(cells, null, 0, 0), cells);
  assert.deepEqual(bedAt(none, bed, 0, 0), { base: 'mud', over: [], mark: null });
  assert.deepEqual(bedAt(none, bed, 0, 16), { base: 'grass', over: [], mark: null }, '3 m outside');
  assert.deepEqual(bedAt(none, bed, 22, 0), { base: 'grass', over: [], mark: null });
  const edge = bedAt(none, bed, 0, 10); // z 5..5.5: from half a metre inside to the border
  assert.equal(edge.base, 'grass'); assert.deepEqual(edge.over, [{ kind: 'mud', d: cornersOf(bed, 0, 10) }]);
});
test('a road over the shore stays on top', () => {
  const index = coverIndex([], [{ kind: 'asphalt', w: 4, walk: 0, p: [[0, -20], [0, 20]] }]), bed = bedOf(POND);
  for (const gz of [0, 9, 10, 11]) assert.deepEqual(bedAt(index, bed, 0, gz), cellAt(index, 0, gz));
  let both = 0;
  for (let gx = -8; gx < 8; gx++) for (let gz = -16; gz < 16; gz++) {
    const c = bedAt(index, bed, gx, gz), was = cellAt(index, gx, gz);
    assert.ok(c.over.length <= 2);
    if (was.over.length) { both += c.over.length === 2; assert.deepEqual(c.over.at(-1), was.over.at(-1), `${gx},${gz}`); }
  }
  assert.ok(both > 0, 'both borders in one cell');
});
test('no water of a lake stands on grass', () => {
  for (const seed of [1, 3, 31802]) {
    const L = generateWorld(seed), bed = bedOf(L.terrain);
    for (const l of L.terrain.land.lakes) for (let k = 0; k < 60; k++) {
      const c = Math.cos((k * Math.PI) / 30), s = Math.sin((k * Math.PI) / 30), at = (q) => [l.x + c * l.rx * q, l.z + s * l.rz * q];
      let q = 0.9; while (q < 1.4 && terrainHeight(...at(q), seed, L.terrain) + LIFT < (LEVEL_VY + 1) * V) q += 0.002; // the smooth ground comes out of the water
      assert.ok(q > 1 && bed(...at(q)) > 0.2, `${seed}: ${bed(...at(q))} at ${at(q)}`); assert.ok(bed(...at(q + 0.12)) < 0, 'and grass begins soon');
    }
  }
});
test('no seam in the bed', () => {
  for (const [name, L] of WORLDS.slice(0, 3)) {
    const index = coverIndex(L.paint, L.lanes), bed = bedOf(L.terrain), b = L.terrain.basins[0];
    for (const [mx, mz] of [[b.x, b.z], ...(L.terrain.land?.lakes || []).slice(0, 1).map((l) => [l.x - l.rx, l.z])]) {
      const c0 = Math.floor(mx / 8) - 2, d0 = Math.floor(mz / 8) - 2, fields = new Map();
      const at = (gx, gz) => { const cx = Math.floor(gx / N), cz = Math.floor(gz / N), k = `${cx},${cz}`; if (!fields.has(k)) fields.set(k, withBed(coverField(index, cx * N, cz * N, N), bed, cx * N, cz * N)); return fields.get(k)(gx - cx * N, gz - cz * N); };
      let n = 0;
      for (let gx = c0 * N; gx < (c0 + 4) * N; gx++) for (let gz = d0 * N; gz < (d0 + 4) * N; gz++) {
        const mine = at(gx, gz);
        for (const [o, i, j] of [[at(gx + 1, gz), [1, 3], [0, 2]], [at(gx, gz + 1), [2, 3], [0, 1]]]) {
          const a = mine.over.find((q) => q.kind === 'mud'), e = o.over.find((q) => q.kind === 'mud');
          if (a && e) { n++; near(i.map((k) => a.d[k]), j.map((k) => e.d[k]), `${name} ${gx},${gz}`); }
          // where the border ends on one side it is out of sight on the other
          else if (a && o.base === 'grass' && !o.over.length) assert.ok(Math.max(...i.map((k) => a.d[k])) <= -0.2 + 1e-9, `${name} ${gx},${gz}`);
        }
      }
      assert.ok(n > 20, `${name}: ${n}`);
    }
  }
});

test('a mark is exact', () => {
  const lanes = [{ kind: 'asphalt', w: 8, walk: 0, p: [[-10, -10], [10, 10]] }, { kind: 'line', w: 0.5, walk: 0, p: [[0, 0], [3, 3]] }];
  const index = coverIndex([], lanes), len = Math.hypot(3, 3), r = Math.SQRT1_2;
  let n = 0;
  for (const [ox, oz] of [[0, 0], [-16, 0], [0, -16], [-16, -16]]) {
    const f = coverField(index, ox, oz, N);
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const m = f(x, z).mark, c = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => [(ox + x + i) * V, (oz + z + j) * V]);
      const across = c.map(([a, b]) => (b - a) * r), along = c.map(([a, b]) => (a + b) * r - len / 2);
      const mid = [(ox + x + 0.5) * V, (oz + z + 0.5) * V], inside = Math.abs(mid[1] - mid[0]) * r < 0.25 && Math.abs((mid[0] + mid[1]) * r - len / 2) < len / 2;
      if (inside) assert.ok(m, `${mid} lies on it`);
      if (!m) continue;
      n++; near([m.halfW, m.halfLen], [0.25, len / 2]);
      const s = Math.sign(m.across[1] - m.across[0]) === Math.sign(across[1] - across[0]) ? 1 : -1;
      near(m.across.map((v) => v * s), across); near(m.along, along);
    }
  }
  assert.ok(n >= 12 && n < 40, `${n} cells`);
  assert.equal(cellAt(coverIndex([[0, 0, 5, 5, 'paving']], lanes), 2, 2).mark, null, 'none under a painted rectangle');
});

test('a voxel context keeps the lists it was made from', () => {
  const paint = [[0, 0, 1, 1, 'soil']], lanes = [{ kind: 'asphalt', w: 4, walk: 0, p: [[0, 0], [9, 0]] }];
  const c = makeVoxContext({ buildings: [], seed: 1, destroyed: new Set(), paint, lanes });
  assert.equal(c.paintList, paint); assert.equal(c.lanes, lanes);
});
