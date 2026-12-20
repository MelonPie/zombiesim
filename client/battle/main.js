// Battle test tab (/battle): the horde's AI leaders against a survivor commander, seen
// from above into a house without a roof. Everything is decided and scored on the server
// (server/battle.js, obedience.js); this page shows it.

import * as THREE from 'three';
import { createScene } from '../render/scene.js';
import { WorldView } from '../render/world.js';
import { EntityView } from '../render/entities.js';
import { BuildCamera } from '../controls/buildCamera.js';
import { Net, S2C, C2S } from '../net.js';
import { loadAssetConfig } from '../render/assetConfig.js';
import { bugReport } from '../ui/devbar.js';
import { captureCanvas } from '../ui/bugreport.js';
import { factionColor } from '../ui/hordellm.js';

const el = (id) => document.getElementById(id);
const node = (tag, cls = '', text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };

const canvas = el('game');
const { renderer, scene, camera, sun } = createScene(canvas);
const sky = scene.getObjectByName('sky');
const worldView = new WorldView(scene);
worldView.setRoofless(true);
const entityView = new EntityView(scene, worldView);
const buildCam = new BuildCamera(canvas, camera);
buildCam.height = 44;
buildCam.enter({ x: 0, z: 1 });
sun.position.set(60, 100, 40);
bugReport.setScreenshotSource(() => { renderer.render(scene, camera); return captureCanvas(canvas); });

// ---- rings under everyone, lines to where they were sent ----
const overlay = new THREE.Group();
scene.add(overlay);
const ringGeo = new THREE.RingGeometry(0.5, 0.66, 20).rotateX(-Math.PI / 2);
const mats = new Map();
const mat = (color, line) => {
  const k = color + line;
  if (!mats.has(k)) mats.set(k, line ? new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55 }) : new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
  return mats.get(k);
};
const rings = [], lines = [];
let usedR = 0, usedL = 0;
function ring(x, y, z, color, size = 1) {
  const m = rings[usedR] || (rings[usedR] = overlay.add(new THREE.Mesh(ringGeo)).children.at(-1));
  usedR++;
  m.visible = true; m.material = mat(color, false); m.position.set(x, y + 0.08, z); m.scale.setScalar(size);
}
function line(a, b, color) {
  let l = lines[usedL];
  if (!l) {
    l = lines[usedL] = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)));
    l.frustumCulled = false; overlay.add(l);
  }
  usedL++;
  l.visible = true; l.material = mat(color, true);
  const p = l.geometry.attributes.position;
  p.setXYZ(0, ...a); p.setXYZ(1, ...b); p.needsUpdate = true;
}

const labels = new Map();
const v = new THREE.Vector3();
function label(id, group, text, cls, seen) {
  seen.add(id);
  let d = labels.get(id);
  if (!d) { d = node('div'); el('labels').append(d); labels.set(id, d); }
  if (d.textContent !== text) d.textContent = text;
  d.className = cls;
  v.copy(group.position).project(camera);
  d.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
  d.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
}

let now = null; // last telemetry
function drawOverlay() {
  usedR = usedL = 0;
  const seen = new Set();
  if (now) {
    for (const z of now.zombies) {
      const g = entityView.zombies.get(z.id)?.group;
      if (!g) continue;
      const { x, y, z: pz } = g.position;
      if (z.was) { ring(x, y, pz, '#b083f0', 1.1); label(z.id, g, `was ${z.was}`, 'was', seen); continue; }
      ring(x, y, pz, z.off ? '#ffffff' : factionColor(z.f), z.off ? 1.3 : 1);
      if (z.to) line([x, y + 0.3, pz], [z.to[0], y + 0.3, z.to[1]], factionColor(z.f));
      if (z.off) label(z.id, g, z.off, z.own ? 'z own' : 'z', seen);
    }
    for (const p of now.squad) {
      const g = p.hp > 0 && entityView.humans.get(p.id)?.group;
      if (!g) continue;
      const { x, y, z: pz } = g.position;
      ring(x, y, pz, p.leader ? '#f1c40f' : '#58a6ff', p.leader ? 1.2 : 1);
      if (p.to && !p.there) line([x, y + 0.3, pz], [p.to[0], y + 0.3, p.to[1]], '#58a6ff');
      label(p.id, g, `${p.leader ? '★ ' : ''}${p.name}${p.own ? ' (fell back)' : ''}`, '', seen);
    }
  }
  for (const r of rings.slice(usedR)) r.visible = false;
  for (const l of lines.slice(usedL)) l.visible = false;
  for (const [id, d] of labels) if (!seen.has(id)) { d.remove(); labels.delete(id); }
}

// ---- panels ----
const tone = (p) => (p >= 0.85 ? 'good' : p >= 0.6 ? 'mid' : 'bad');
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '–');
const VERDICT = {
  followed: 'got in as ordered', died: 'fell while obeying', 'own will': 'saw a human, forgot the plan', 'wrong way': 'right side, other way in',
  'wrong side': 'went in on another side', 'gave up': 'dropped the order', 'no arrival': 'never got there',
};
const row = (a, b, cls = '') => { const r = node('div', 'row'); r.append(node('span', cls, a), node('span', cls, String(b))); return r; };

function fillChat(box, rows, color) {
  const key = rows.at(-1)?.i ?? 0;
  if (box.dataset.key === String(key)) return;
  const end = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.dataset.key = key;
  box.replaceChildren(...rows.map((c) => {
    const p = node('p', c.kind || '');
    const b = node('b', '', `${c.leader ? '★ ' : ''}${c.name}: `);
    b.style.color = color(c);
    p.append(b, c.text);
    return p;
  }));
  if (end) box.scrollTop = box.scrollHeight;
}

function show(m) {
  now = m;
  const r = m.run, t = m.total, last = m.rounds.at(-1);
  el('top').textContent = {
    planning: `Round ${r.round} · the zombie leaders are planning…`,
    fight: `Round ${r.round} · ${r.t.toFixed(0)} s · ${m.zombies.length + r.toSpawn} zombies left`,
    result: last && `Round ${last.round}: ${last.winner === 'nobody' ? 'time is up' : `the ${last.winner} won`} · ${last.good} of ${last.n} zombies obeyed`,
    waiting: 'Paused after five rounds. "New round" runs five more.',
  }[r.state] || '';

  el('zn').textContent = t.n ? `${t.n} judged` : '';
  const zs = el('zscore');
  zs.replaceChildren(node('div', `big ${t.n ? tone(1 - t.lost / t.n) : 'dim'}`, t.n ? pct(t.good, t.n) : 'first round running'));
  for (const [k, n] of Object.entries(t.verdicts)) if (n) zs.append(row(VERDICT[k], n, ['followed', 'died'].includes(k) ? '' : k === 'own will' ? 'mid' : 'bad'));
  if (t.n) zs.append(row('mistakes', pct(t.lost, t.n), t.lost ? 'bad' : 'dim'));
  const why = Object.entries(t.why).sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (why.length) zs.append(node('div', 'dim', `Why not: ${why.map(([k, n]) => `${k} (${n})`).join(', ')}`));
  const tac = Object.entries(t.byTactic).map(([k, b]) => `${k} ${pct(b.good, b.n)}`);
  if (tac.length) zs.append(node('div', 'dim', tac.join(' · ')));

  el('plans').replaceChildren(...m.plans.map((p) => {
    const c = node('div', 'card'); c.style.borderColor = factionColor(p.id);
    const off = m.zombies.filter((z) => z.f === p.id && z.off).length;
    const b = node('b', '', p.leader); b.style.color = factionColor(p.id);
    const head = node('div', 'row'); head.append(b, node('span', off ? 'bad' : 'dim', `${p.followers} alive${off ? `, ${off} astray` : ''}${p.staged ? `, ${p.staged} gathered` : ''}`));
    c.append(head, node('div', 'tag', `${p.side} · ${p.tactic} · ${p.move}${p.offline ? ' · offline' : ''}`), node('div', '', p.text));
    return c;
  }));

  const post = t.on + t.off;
  el('sn').textContent = m.squad.length ? `${m.squad.filter((p) => p.hp > 0).length} of ${m.squad.length} alive` : '';
  el('sscore').replaceChildren(node('div', `big ${post ? tone(t.on / post) : 'dim'}`, post ? pct(t.on, post) : 'first round running'));
  el('brain').textContent = m.thinking ? 'commander is thinking…' : m.offline ? 'commander offline' : '';
  el('squad').replaceChildren(...m.squad.map((p) => {
    const c = node('div', 'card'); c.style.borderColor = p.hp <= 0 ? '#444' : p.leader ? '#f1c40f' : '#58a6ff';
    const head = node('div', 'row');
    head.append(node('b', p.hp <= 0 ? 'dim' : '', `${p.leader ? '★ ' : ''}${p.name}`), node('span', p.hp <= 0 ? 'bad' : p.own ? 'mid' : 'dim', p.hp <= 0 ? 'dead' : p.own ? 'fell back' : p.post ? `${p.post}${p.there ? '' : ', on the way'}` : 'no orders yet'));
    const bar = node('div', 'bar'), fill = node('i'); fill.style.width = `${(100 * p.hp) / p.maxHp}%`; if (p.hp < p.maxHp * 0.35) fill.style.background = '#ff5a4d';
    bar.append(fill); c.append(head, bar);
    return c;
  }));

  fillChat(el('zchat'), m.zchat, (c) => factionColor(c.faction));
  fillChat(el('schat'), m.schat, (c) => (c.leader ? '#f1c40f' : '#58a6ff'));
  el('roundsbox').style.display = m.rounds.length ? '' : 'none';
  el('rounds').replaceChildren(...m.rounds.slice(-4).reverse().map((x) =>
    row(`${x.round}. ${x.winner === 'nobody' ? 'no winner' : x.winner} (${x.t} s)`, `${pct(x.good, x.n)} obeyed`, 'dim')));
  for (const b of document.querySelectorAll('#controls [data-v]')) b.classList.toggle('on', +b.dataset.v === r[b.dataset.act]);
}

// ---- network ----
const net = new Net();
net.on('close', () => { el('top').textContent = 'reconnecting…'; });
net.on(S2C.WELCOME, (m) => {
  entityView.setLocalId(m.id);
  entityView.setSeed(m.seed);
  if (!worldView.vctx) worldView.buildLayout(m.layout);
  for (const b of Object.values(worldView.buildings)) b.marker.removeFromParent(); // the safe-house dot
  worldView.setDrawDistance(120);
  entityView.setCullDistance(120);
  scene.fog.near = 150; scene.fog.far = 400; // seen from above there is no horizon to hide
  worldView.applyWorld(m.world);
});
net.on(S2C.STATE, (m) => {
  m.players = m.players.filter((p) => p.name !== 'Beobachter' && Math.abs(p.hp) < 1e8);
  entityView.applyState(m);
  for (const e of m.events || []) {
    if (e.kind === 'say') entityView.say(e.id, e.text);
    if (e.kind === 'zombieDie') entityView.spawnCorpse(e.x, e.z, e.y, 'zombie', e.id, e.push);
    if (e.kind === 'humanDie') entityView.spawnCorpse(e.x, e.z, e.y, 'human', e.id, e.push);
  }
});
net.on(S2C.WORLD, (m) => worldView.applyWorld(m));
net.on(S2C.BATTLE, show);
for (const b of document.querySelectorAll('#controls [data-act]')) {
  b.addEventListener('click', () => { b.blur(); net.send(C2S.PATHDEBUG, { action: b.dataset.act, value: b.dataset.v ? +b.dataset.v : undefined }); });
}
const rand = Math.random().toString(36).slice(2, 8);
loadAssetConfig().finally(() => net.connect(`bt-${rand}`, `bt-${rand}`));

let last = performance.now(), frameNo = 0;
function frame(t) {
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  buildCam.update(dt);
  entityView.interpolate(dt, camera.position);
  worldView.update(camera.position, dt);
  if (sky) sky.position.copy(camera.position);
  if (++frameNo % 3 === 0) renderer.shadowMap.needsUpdate = true;
  drawOverlay();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.__dbg = { worldView, entityView, camera, buildCam, net, get now() { return now; } };
