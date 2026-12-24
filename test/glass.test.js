// Glass (#33): which windows have panes, where a frame goes, what holds a pane.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld, generateHordeWorld, generateVillageWorld, generateBattleWorld } from '../shared/worldgen.js';
import { makeVoxContext, windowCell, solidVoxel, V } from '../shared/voxel.js';
import { slotAt, setSlot, slotsIn, panesOn, intactOn, held, placeSpot, frameSides, mayHaveGlass, CLEARED, INTACT, BROKEN } from '../shared/glass.js';
import { houseWorld, allSlots, front, clearAll } from './glassHelpers.js';

const ctxOf = (L) => makeVoxContext({ buildings: L.buildings, seed: L.seed, destroyed: new Set(), terrain: L.terrain });
const sides = (vctx, slots) => slots.reduce((n, s) => n + Object.values(frameSides(vctx, s)).filter(Boolean).length, 0);

test('the houses have panes in every window gap, and nothing else changed', () => {
  let windows = 0, damaged = 0, empty = 0;
  for (const make of [generateWorld, generateHordeWorld, generateVillageWorld]) for (let seed = 1; seed <= (make === generateHordeWorld ? 12 : 6); seed++) {
    const L = make(seed), ctx = ctxOf(L);
    let glazed = 0;
    for (const b of Object.values(L.buildings)) {
      const v = b.vox, own = [];
      if (b.glass) glazed++;
      for (let gx = v.gx0; gx < v.gx0 + v.nx; gx++) for (let gz = v.gz0; gz < v.gz0 + v.nz; gz++) for (let gy = v.baseVy; gy < v.baseVy + v.ny; gy++) {
        const axis = windowCell(b, gx, gy, gz), s = slotAt(ctx, gx, gy, gz);
        const door = v.doors.some((d) => (d.axis === 'z' ? gz === (d.side > 0 ? v.gz0 + v.nz - 1 : v.gz0) && gx >= d.c0 && gx <= d.c1 : gx === (d.side > 0 ? v.gx0 + v.nx - 1 : v.gx0) && gz >= d.c0 && gz <= d.c1));
        if (!b.glass || !axis || door) { assert.equal(s, null); continue; }
        assert.equal(s.axis, axis);
        assert.ok(!solidVoxel(ctx, gx, gy, gz) && mayHaveGlass(ctx, gx, gz));
        own.push({ gx, gy, gz, axis, state: s.state });
      }
      // by window: panes that hang together
      while (own.length) {
        const win = [own.pop()];
        for (let i = 0; i < win.length; i++) for (let j = own.length - 1; j >= 0; j--) if (own[j].axis === win[i].axis && Math.abs(own[j].gx - win[i].gx) + Math.abs(own[j].gy - win[i].gy) + Math.abs(own[j].gz - win[i].gz) === 1) win.push(...own.splice(j, 1));
        const out = win.filter((s) => s.state === BROKEN).length;
        windows++;
        if (out) damaged++;
        if (out === win.length) empty++; else assert.ok(out <= 3, `${out} of ${win.length}`);
      }
    }
    assert.ok(glazed > 5, `${make.name} ${seed}`);
    if (L.fortress) assert.ok(!L.buildings[L.fortress].glass);
  }
  assert.ok(damaged / windows > 0.2 && damaged / windows < 0.3, `${damaged} of ${windows}`);
  assert.ok(empty / damaged > 0.4 && empty / damaged < 0.6, `${empty} of ${damaged}`);
  assert.ok(Object.values(generateBattleWorld(3).buildings).every((b) => !b.glass));
});

test('frames: outside only', () => {
  const w = houseWorld(), win = allSlots(w.vctx).filter((s) => s.gz === w.buildings['g-b0'].vox.gz0).sort((a, b) => a.gx - b.gx).slice(0, 6);
  assert.equal(sides(w.vctx, win), 10);
  const one = front(w, 40, 40, 1, 1);
  assert.equal(sides(w.vctx, one), 4);
  const pair = front(w, 50, 40, 2, 1);
  assert.equal(sides(w.vctx, pair), 6);
  setSlot(w.vctx, 51, pair[1].gy, 40, 'x', BROKEN);
  assert.equal(sides(w.vctx, pair), 6, 'a broken pane is still a neighbour');
  setSlot(w.vctx, 51, pair[1].gy, 40, 'x', CLEARED);
  assert.equal(sides(w.vctx, [pair[0]]), 4);
  const L = [...front(w, 60, 40, 2, 1), ...front(w, 60, 40, 1, 2).slice(1)];
  assert.equal(L.length, 3);
  assert.equal(sides(w.vctx, L), 8);
  assert.equal(sides(w.vctx, [...front(w, 70, 40, 1, 1, 'x'), ...front(w, 71, 40, 1, 1, 'z')]), 8, 'a corner: a frame of its own for each side');
});

test('a segment crosses exactly the panes on its line', () => {
  const w = houseWorld(), y = w.surfaceY(20.25, 20.25), z = 40 * V + V / 2;
  front(w, 40, 40, 4, 2);
  assert.equal(panesOn(w.vctx, 20.7, y + 0.6, 18, 20.7, y + 0.6, 22).length, 1);
  assert.equal(panesOn(w.vctx, 20.7, y + 0.6, 22, 20.7, y + 0.6, 18).length, 1);
  assert.equal(panesOn(w.vctx, 20.7, y + 0.6, 18, 20.7, y + 0.6, z - 0.01).length, 0);
  assert.equal(panesOn(w.vctx, 19, y + 0.6, z + 0.1, 24, y + 0.6, z + 0.1).length, 0, 'along it');
  assert.equal(panesOn(w.vctx, 20.7, y + 1.6, 18, 20.7, y + 1.6, 22).length, 0, 'over it');
  front(w, 43, 41, 4, 2, 'z');
  const both = panesOn(w.vctx, 21.2, y + 0.6, 19.7, 22.2, y + 0.6, 21.2);
  assert.deepEqual(both.map((s) => s.axis), ['x', 'z']);
  assert.ok(both[0].t < both[1].t);
  setSlot(w.vctx, both[0].gx, both[0].gy, both[0].gz, 'x', BROKEN);
  assert.equal(panesOn(w.vctx, 21.2, y + 0.6, 19.7, 22.2, y + 0.6, 21.2).length, 2);
  assert.equal(intactOn(w.vctx, 21.2, y + 0.6, 19.7, 22.2, y + 0.6, 21.2).length, 1);
});

test('a shot from nowhere does not hang the server', async () => {
  const { spawnSync } = await import('node:child_process'), glass = new URL('../shared/glass.js', import.meta.url).href, vox = new URL('../shared/voxel.js', import.meta.url).href;
  const run = `import { panesOn } from '${glass}'; import { makeVoxContext } from '${vox}'; const c = makeVoxContext({ buildings: [], seed: 1, destroyed: new Set() });
    for (const n of [1e300, 1e17, Infinity, NaN, -1e300]) if (panesOn(c, n, 1, n, n + 4, 1, n * 2).length) process.exit(2);`;
  assert.equal(spawnSync(process.execPath, ['--input-type=module', '-e', run], { timeout: 5000 }).status, 0);
});

test('held by wall, floor or glass in the same line', () => {
  const w = houseWorld(), H = (s) => held(w.vctx, s.gx, s.gy, s.gz);
  assert.ok(allSlots(w.vctx).every(H));
  const [low, high] = front(w, 40, 40, 1, 2);
  assert.ok(H(low) && H(high));
  setSlot(w.vctx, low.gx, low.gy, low.gz, 'x', BROKEN);
  assert.ok(H(high), 'over an empty frame');
  setSlot(w.vctx, low.gx, low.gy, low.gz, 'x', CLEARED);
  assert.ok(!H(high));
  setSlot(w.vctx, low.gx, low.gy, low.gz, 'z', INTACT);
  assert.ok(!H(high), 'not on one that runs across');
});

test('where the next pane goes', () => {
  const w = houseWorld(), v = w.vctx, y = w.surfaceY(20.25, 20.25), g0 = Math.round(y / V);
  for (let k = 0; k < 6; k++) {
    const s = placeSpot(v, 40, 40, y, 'z');
    assert.deepEqual(s, { gx: 40, gy: g0 + k, gz: 40, axis: 'z' });
    setSlot(v, 40, s.gy, 40, 'z', INTACT);
  }
  assert.equal(placeSpot(v, 40, 40, y, 'z'), null);
  assert.equal(placeSpot(v, 40, 40, y, 'x'), null);
  const b = w.buildings['g-b0'].vox, col = allSlots(v).filter((s) => s.gz === b.gz0 && s.gx === b.gx0 + 3).sort((p, q) => p.gy - q.gy), at = col[0], floor = (b.baseVy + 1) * V;
  assert.equal(col.length, 3);
  assert.equal(placeSpot(v, at.gx, at.gz, floor, 'z'), null, 'both intact');
  setSlot(v, at.gx, col[0].gy, at.gz, 'x', CLEARED); setSlot(v, at.gx, col[2].gy, at.gz, 'x', BROKEN);
  assert.deepEqual(placeSpot(v, at.gx, at.gz, floor, 'z'), { gx: at.gx, gy: col[2].gy, gz: at.gz, axis: 'x' }, 'a broken one first, along the wall');
  setSlot(v, at.gx, col[2].gy, at.gz, 'x', INTACT);
  assert.equal(placeSpot(v, at.gx, at.gz, floor, 'z').gy, col[0].gy);
  const door = b.doors[0];
  assert.equal(placeSpot(v, door.c0, b.gz0 + b.nz - 1, floor, 'x'), null, 'a doorway');
  assert.equal(placeSpot(v, b.gx0, b.gz0, floor, 'x'), null, 'a solid column');
  front(w, 60, 40, 1, 1, 'z');
  assert.equal(placeSpot(v, 60, 40, y, 'x'), null, 'one that runs across');
  clearAll(v);
  assert.equal(slotsIn(v, -200, -200, 400).length, 0);
});
