// Survivor test tab (/survivors): watch the survivors' behaviour, scene by scene, against
// the REAL server AI. The scenes themselves, and what counts as a pass, live in
// server/survivorScenes.js; this page only shows them and what everybody is thinking.

import * as THREE from 'three';
import { createScene } from '../render/scene.js';
import { WorldView } from '../render/world.js';
import { EntityView } from '../render/entities.js';
import { BuildCamera } from '../controls/buildCamera.js';
import { Net, S2C, C2S } from '../net.js';
import { loadAssetConfig } from '../render/assetConfig.js';
import { bugReport } from '../ui/devbar.js';
import { captureCanvas } from '../ui/bugreport.js';

const TABS = {
  approach: 'Approach', alone: 'Alone', help: 'Help!', horde: 'Horde', follow: 'Follow', loot: 'Loot', craft: 'Workbench',
};
const wanted = new URLSearchParams(location.search).get('scene');
const scene_ = TABS[wanted] ? wanted : 'approach';
document.body.dataset.scenario = scene_; // net.js sends it along
const el = (id) => document.getElementById(id);
for (const [id, label] of Object.entries(TABS)) {
  const a = document.createElement('a');
  a.href = `?scene=${id}`;
  a.textContent = label;
  if (id === scene_) a.classList.add('active');
  el('scenarios').appendChild(a);
}

const canvas = el('game');
const { renderer, scene, camera, sun } = createScene(canvas);
const sky = scene.getObjectByName('sky');
const worldView = new WorldView(scene);
worldView.setRoofless(true); // look into the house
const entityView = new EntityView(scene, worldView);
const buildCam = new BuildCamera(canvas, camera);
buildCam.height = { horde: 30, help: 22, follow: 26, loot: 24 }[scene_] || 19;
// aim left of the action: the panel covers that side of the screen
buildCam.enter({ x: (scene_ === 'help' ? 5 : 0) - buildCam.height * 0.2, z: scene_ === 'follow' || scene_ === 'loot' ? 4 : 0 });
sun.position.set(60, 100, 40);
bugReport.setScreenshotSource(() => { renderer.render(scene, camera); return captureCanvas(canvas); });

// ---- what everybody is thinking ----
function thought(p, all) {
  const name = (id) => all.find((x) => x.id === id)?.name || 'someone';
  if (p.you) return 'a player';
  const doing = {
    idle: 'nothing to do', talk: 'listening to you', fight: 'fighting a zombie', angry: 'defending against a player', down: 'knocked over', flee: 'badly hurt, falling back',
    help: p.helping ? `helping ${name(p.helping)}` : 'helping', follow: 'following you', stay: 'holding position',
    patrol: 'patrolling', loot: 'looking for loot', guard: 'guarding the building', tower: 'manning the tower', bench: 'working at the bench', mend: 'repairing', garden: 'tending the garden',
  }[p.mind] || p.mind;
  return (p.call ? 'calling for help, ' : '') + doing + (p.reload ? ', reloading' : '');
}

const lines = new THREE.Group();
scene.add(lines);
const MAT = {
  foe: new THREE.LineBasicMaterial({ color: 0xff5a4d }), help: new THREE.LineBasicMaterial({ color: 0x3fb950 }),
  path: new THREE.LineBasicMaterial({ color: 0xf1c40f }),
};
let pool = [];
let used = 0;
function line(kind, pts) {
  let l = pool[used++];
  if (!l) { l = new THREE.Line(new THREE.BufferGeometry(), MAT.path); l.frustumCulled = false; pool.push(l); lines.add(l); }
  l.material = MAT[kind];
  l.visible = true;
  l.geometry.setFromPoints(pts);
}
const up = (x, z, y = 0.35) => new THREE.Vector3(x, worldView.groundY(x, z) + y, z);

const labels = new Map(); // id -> element
let people = [], benches = [];
net_();

function show(m) {
  people = m.people;
  used = 0;
  for (const p of people) {
    const foe = p.foe && entityView.zombies.get(p.foe)?.group.position;
    if (foe) line('foe', [up(p.x, p.z, 1.2), up(foe.x, foe.z, 1.2)]);
    const f = p.helping && people.find((x) => x.id === p.helping);
    if (f) line('help', [up(p.x, p.z, 0.8), up(f.x, f.z, 0.8)]);
    if (p.path.length) line('path', [up(p.x, p.z), ...p.path.map(([x, z]) => up(x, z))]);
  }
  for (const l of pool.slice(used)) l.visible = false;

  const r = m.run;
  el('about').textContent = r.about;
  const total = r.passed + r.failed;
  const res = el('result');
  res.textContent = '';
  const b = document.createElement('b');
  if (r.state === 'result' && r.last) { b.className = r.last.pass ? 'pass' : 'fail'; b.textContent = r.last.pass ? `✓ Passed in ${r.last.t} s` : `✗ Failed: ${r.last.why}`; } else b.textContent = `Running, ${r.t.toFixed(0)} of ${r.limit} s`;
  res.append(b, document.createElement('br'), total ? `${r.passed} of ${total} runs passed` : 'first run');

  const list = el('people');
  list.textContent = '';
  for (const p of people) {
    if (p.you) continue;
    const row = document.createElement('div');
    row.className = `p${p.call ? ' call' : ''}`;
    const n = document.createElement('b');
    n.textContent = p.name;
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('i');
    fill.style.width = `${(100 * p.hp) / p.maxHp}%`;
    if (p.hp < p.maxHp * 0.3) fill.style.background = '#ff5a4d';
    bar.append(fill);
    row.append(n, ` ${thought(p, people)}`, bar);
    list.append(row);
  }
}

function net_() {
  const net = new Net();
  const conn = el('conn');
  net.on('open', () => { conn.textContent = '● connected'; conn.style.color = '#2ecc71'; });
  net.on('close', () => { conn.textContent = 'reconnecting…'; conn.style.color = '#e74c3c'; });
  net.on(S2C.WELCOME, (m) => {
    entityView.setLocalId(m.id);
    entityView.setSeed(m.seed);
    if (!worldView.buildingList.length && !worldView.vctx) worldView.buildLayout(m.layout);
    worldView.setDrawDistance(110);
    entityView.setCullDistance(110);
    worldView.applyWorld(m.world);
  });
  net.on(S2C.STATE, (m) => {
    m.players = m.players.filter((p) => p.name !== 'Beobachter' && Math.abs(p.hp) < 1e8); // the observers themselves
    entityView.applyState(m);
    benches = m.benches || [];
    for (const e of m.events || []) {
      if (e.kind === 'say') entityView.say(e.id, e.text);
      if (e.kind === 'zombieDie') entityView.spawnCorpse(e.x, e.z, e.y, 'zombie', e.id, e.push);
      if (e.kind === 'humanDie') entityView.spawnCorpse(e.x, e.z, e.y, 'human', e.id, e.push);
    }
  });
  net.on(S2C.WORLD, (m) => worldView.applyWorld(m));
  net.on(S2C.SURVIVORS, show);
  el('btn-restart').addEventListener('click', () => net.send(C2S.PATHDEBUG, { action: 'restart' }));
  for (const btn of document.querySelectorAll('[data-speed]')) {
    btn.addEventListener('click', () => {
      net.send(C2S.PATHDEBUG, { action: 'speed', value: +btn.dataset.speed });
      for (const o of document.querySelectorAll('[data-speed]')) o.classList.toggle('on', o === btn);
    });
  }
  const rand = Math.random().toString(36).slice(2, 8);
  loadAssetConfig().finally(() => net.connect(`sv-${rand}`, `sv-${rand}`));
}

const v = new THREE.Vector3();
function placeLabels() {
  const seen = new Set();
  for (const p of people) {
    const e = entityView.humans.get(p.id);
    if (!e) continue;
    seen.add(p.id);
    let d = labels.get(p.id);
    if (!d) { d = document.createElement('div'); el('labels').append(d); labels.set(p.id, d); }
    const text = `${p.name}: ${thought(p, people)}`;
    if (d.textContent !== text) d.textContent = text;
    v.copy(e.group.position).project(camera);
    d.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
    d.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
  }
  for (const b of benches) { // what is being made, over the bench
    const m = worldView.structures[b.id];
    if (!m) continue;
    seen.add(b.id);
    let d = labels.get(b.id);
    if (!d) { d = document.createElement('div'); el('labels').append(d); labels.set(b.id, d); }
    const text = b.name ? `${b.name}: ${b.n} of ${b.count}, ${Math.floor(b.points)} / ${b.work}` : `finished: ${b.out.map(([id, n]) => `${n} ${id}`).join(', ')}`;
    if (d.textContent !== text) d.textContent = text;
    v.copy(m.position).project(camera);
    d.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
    d.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
  }
  for (const [id, d] of labels) if (!seen.has(id)) { d.remove(); labels.delete(id); }
}

let last = performance.now();
let frameNo = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  buildCam.update(dt);
  entityView.interpolate(dt, camera.position);
  worldView.update(camera.position, dt);
  if (sky) sky.position.copy(camera.position);
  if (++frameNo % 3 === 0) renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, camera);
  placeLabels();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.__dbg = { worldView, entityView, camera };
