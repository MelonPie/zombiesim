// The sheet itself (client/ui/map.js) on a canvas that only writes down what is asked of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => next(s.startsWith('@shared/') ? '${new URL('../shared/', import.meta.url).href}' + s.slice(8) : s, c);`)}`);
const { generateWorld } = await import('../shared/worldgen.js');

class Canvas {
  constructor() { this.width = this.height = 300; this.style = {}; this.calls = []; this.classList = { add() {}, remove() {} }; }
  getContext() {
    return (this.g ??= new Proxy({}, {
      get: (o, k) => k in o ? o[k] : k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) })
        : k === 'createRadialGradient' || k === 'createLinearGradient' ? () => ({ addColorStop() {} })
          : (...a) => { this.calls.push([k, ...a]); },
      set: (o, k, v) => { o[k] = v; return true; },
    }));
  }
  querySelector() { return (this.inner ??= new Canvas()); }
}
globalThis.document = { createElement: () => new Canvas(), body: { appendChild() {} } };
globalThis.window = { addEventListener() {} };
globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
globalThis.innerWidth = globalThis.innerHeight = 400; globalThis.devicePixelRatio = 1;
const stored = new Map();
globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) };
const { MapView } = await import('../client/ui/map.js');

function sheet() {
  const layout = generateWorld(3), m = new MapView({ buildingList: Object.values(layout.buildings), buildings: {}, structureData: {}, treeView: { trees: layout.trees } }, { localId: null, humans: new Map() });
  m.setWorld(layout, 'a');
  m.show();
  // what a redraw puts on it: the names, and how many visited spots it uncovers
  m.look = (pos = null) => {
    m._drawnAt = -1e9;
    if (m.layer) m.layer.calls.length = m.ink.calls.length = 0;
    m.update(pos);
    const drawn = m.ink.calls, clean = m.ink.width;
    return {
      again: drawn.length > 0,
      names: m.layer.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]).filter((t) => t !== 'N').sort(),
      spots: drawn.filter((c) => c[0] === 'drawImage' && c[1] === m.tex.blob).length,
      full: drawn.some((c) => c[0] === 'fillRect' && c[1] === 0 && c[2] === 0 && c[3] === clean && c[4] === clean),
    };
  };
  return { m, layout };
}

test('the whole map draws the sheet in with every name, off it is what one explored', () => {
  const { m, layout } = sheet(), towns = layout.cities.map((c) => c.name).sort();
  const p = layout.cities[0].buildings[0].pos, before = m.look({ x: p.x, z: p.z });
  assert.deepEqual([before.names, before.spots, before.full], [[layout.cities[0].name], 1, false]);
  const cells = [...m.explored.cells];
  m.setWhole(true);
  const all = m.look({ x: p.x, z: p.z });
  assert.ok(all.again, 'an open map changes at once');
  assert.ok(all.full); assert.deepEqual(all.names, towns);
  assert.deepEqual([...m.explored.cells], cells, 'nothing is explored by it');
  m.look({ x: p.x + 40, z: p.z });
  assert.equal(m.explored.cells.size, cells.length + 1, 'walking goes on counting');
  m.setWhole(false);
  const after = m.look({ x: p.x + 40, z: p.z });
  assert.deepEqual([after.names, after.spots, after.full], [before.names, 2, false]);
});

test('told the same again it is not drawn again', () => {
  const { m } = sheet();
  m.look();
  m.setWhole(false);
  assert.ok(!m.look().again);
});
