// The long time simulation (/longsim). The run lives on the server (server/longsim/) and
// goes on without this page; here one watches it, reads what they decided, looks into their
// chests and lets inventions in or takes them back. Every text from a model is added as a
// text node, never as HTML.

import * as THREE from 'three';
import { createScene } from '../render/scene.js';
import { WorldView } from '../render/world.js';
import { EntityView } from '../render/entities.js';
import { Net, S2C, C2S } from '../net.js';
import { loadAssetConfig } from '../render/assetConfig.js';
import { bugReport } from '../ui/devbar.js';
import { captureCanvas } from '../ui/bugreport.js';
import { GROUPS } from '@shared/longsimDefs.js';
import { SettlementCamera, daylight } from './view.js';
import { relationsView } from './relations.js';

const el = (id) => document.getElementById(id);
const node = (tag, cls = '', text = null, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; e.append(...kids); return e; };
const row = (a, b, cls = '') => node('div', `row ${cls}`, null, node('span', '', a), node('span', '', String(b)));

// ---- the scene ----
const canvas = el('game');
const { renderer, scene, camera, sun, hemi } = createScene(canvas);
scene.getObjectByName('sky')?.removeFromParent(); // seen from above there is none
const worldView = new WorldView(scene);
worldView.setRoofless(true);
worldView.nearShadows = 0; // two lamps stand right at the house: their shadows only take turns
const entityView = new EntityView(scene, worldView);
const cam = new SettlementCamera(canvas, camera);
camera.fov = 45; camera.updateProjectionMatrix();
bugReport.setScreenshotSource(() => { renderer.render(scene, camera); return captureCanvas(canvas); });

let now = { run: null, people: [], stock: {} }, slow = { ideas: [], past: [], chests: [], history: [], names: {} }, rows = [], seed = null, phase = 0.3, followed = null, connected = false;
let tab = localStorage.getItem('longsim-tab') || 'log', filter = localStorage.getItem('longsim-filter') || 'all';

// Rings under everybody: red zombies, yellow runners, big purple brutes, blue people: at night one sees little else.
const ringGeo = new THREE.RingGeometry(0.5, 0.68, 20).rotateX(-Math.PI / 2);
const ringsOf = (color, n) => { const m = new THREE.InstancedMesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false }), n); m.frustumCulled = false; m.count = 0; scene.add(m); return m; };
const RED = new THREE.Color(0xff4a3d), WHITE = new THREE.Color(0xffffff), RING = { brute: new THREE.Color(0xc04dff), runner: new THREE.Color(0xffd23d) };
const zombieRings = ringsOf(0xffffff, 160), peopleRings = ringsOf(0x58a6ff, 24), animalRings = ringsOf(0xb58455, 60), at = new THREE.Matrix4();
function drawRings() {
  for (const [rings, map] of [[zombieRings, entityView.zombies], [peopleRings, entityView.humans]]) {
    let n = 0;
    for (const e of map.values()) if (n < rings.instanceMatrix.count && e.data.hp < 1e8) {
      const size = e.data.type === 'brute' ? 1.7 : e.data.type === 'runner' ? 0.85 : 1;
      at.makeScale(size, 1, size).setPosition(e.group.position.x, e.group.position.y + 0.07, e.group.position.z);
      rings.setColorAt(n, map === entityView.zombies ? RING[e.data.type] || RED : WHITE);
      rings.setMatrixAt(n++, at);
    }
    rings.count = n; rings.instanceMatrix.needsUpdate = true;
    if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
  }
  let n = 0; // deer and rabbits: small brown ones, for those that live
  for (const e of entityView.animals.values()) if (!e.dead && n < animalRings.instanceMatrix.count) { const size = e.type === 'd' ? 0.75 : 0.45; at.makeScale(size, 1, size).setPosition(e.group.position.x, e.group.position.y + 0.07, e.group.position.z); animalRings.setMatrixAt(n++, at); }
  animalRings.count = n; animalRings.instanceMatrix.needsUpdate = true;
}
// the middle of the picture is the middle between the panels
const centre = () => { const off = (el('right').offsetWidth - el('left').offsetWidth) / 2; camera.setViewOffset(innerWidth, innerHeight, off, -14, innerWidth, innerHeight); };
centre(); addEventListener('resize', centre);

// ---- labels over people and places ----
const labels = new Map(), v = new THREE.Vector3();
function label(id, x, y, z, text, cls, seen) {
  v.set(x, y, z).project(camera);
  if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) return;
  seen.add(id);
  let d = labels.get(id);
  if (!d) { d = node('div'); el('labels').append(d); labels.set(id, d); }
  if (d.textContent !== text) d.textContent = text;
  if (d.className !== cls) d.className = cls;
  d.style.transform = `translate(${((v.x * 0.5 + 0.5) * innerWidth).toFixed(1)}px, ${((-v.y * 0.5 + 0.5) * innerHeight).toFixed(1)}px) translate(-50%, -50%)`;
}
function drawLabels() {
  const seen = new Set(), near = cam.dist < 34;
  for (const p of now.people || []) {
    const g = entityView.humans.get(p.id)?.group;
    if (g) label(p.id, g.position.x, g.position.y + (p.asleep ? 0.9 : -0.35), // at the feet: speech bubbles are above
      g.position.z, `${p.boss ? '★ ' : ''}${p.name}${p.bleeding ? ' 🩸' : ''}${p.asleep ? ' 💤' : ''}${near && !p.asleep ? ` · ${p.doing}` : ''}`, p.hp < p.maxHp * 0.4 ? 'hurt' : p.boss ? 'boss' : '', seen);
  }
  const cap = (s) => s.replace(/^./, (c) => c.toUpperCase());
  for (const h of slow.houses || []) label(`h${h.n}`, h.x, h.top + 0.5, h.z, h.ours ? `${cap(h.ours)}${h.family ? ` (${h.family})` : h.n ? ` (${h.n})` : ''}` : `${h.kind && h.kind !== 'house' ? h.name.replace(/^the /, '').replace(/^./, (c) => c.toUpperCase()) : 'House'} ${h.n} · ${h.left ? `${h.left} unopened` : 'empty'}`, 'place', seen);
  if (near) {
    for (const c of slow.chests || []) label(c.id, c.x, 4.4, c.z, `${c.label || c.name} ${c.fill}%`, 'place', seen);
    for (const s of Object.values(worldView.structures)) if (s.userData.type === 'idea') label(s.userData.id, s.position.x, s.position.y + 1.9, s.position.z, ideaName(s.userData.id), 'place', seen);
      else if (s.userData.type === 'grave') label(s.userData.id, s.position.x, s.position.y + 1.2, s.position.z, `✝ ${worldView.structureData[s.userData.id]?.name || ''}`, 'place', seen);
  }
  for (const [id, d] of labels) if (!seen.has(id)) { d.remove(); labels.delete(id); }
}
const ideaName = (id) => worldView.structureData[id]?.name || 'own invention';

// ---- left: time and people ----
const STATE = { calm: 'quiet', alarm: 'ALARM', fight: 'ATTACK' };
const span = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);
function showStatus() {
  const r = now.run, running = r && !r.over;
  el('start').style.display = connected && !running ? 'flex' : 'none';
  if (!r) el('startwhy').textContent = 'Four survivors, one house, zombies every night. It runs on the server until you stop it or nobody is left, also when you close this page.';
  else if (r.over) el('startwhy').textContent = `The last run ended on day ${r.day}: ${r.over.why}. ${r.wave} attacks, ${r.kills} zombies killed. Approved ideas will be in the next one.`;
  for (const b of document.querySelectorAll('#controls [data-act=start]')) b.style.display = running ? 'none' : '';
  for (const b of document.querySelectorAll('[data-act=stop]')) b.style.display = running ? '' : 'none';
  for (const b of document.querySelectorAll('[data-act=speed]')) { b.classList.toggle('on', r?.speed === +b.dataset.v); b.disabled = !running; }
  if (!r) { el('clock').textContent = connected ? 'No run yet' : 'connecting…'; el('status').replaceChildren(); el('goal').replaceChildren(); return; }
  el('clock').textContent = `${r.night ? '🌙' : '☀️'} Day ${r.day}, ${r.clock}`;
  el('status').replaceChildren(
    node('div', r.state === 'calm' ? 'dim' : r.state === 'unseen' ? 'mid' : 'bad', r.over ? 'over' : r.state === 'unseen' ? `zombies are coming from the ${r.sides.join(' + ')} · nobody has noticed yet` : r.state === 'fight' ? `ATTACK ${r.wave} from the ${r.sides.join(' + ')} · ${r.left} zombies left` : r.state === 'alarm' ? 'ALARM: they are coming' : `quiet · attack ${r.wave + 1} in about ${span(r.next / r.speed)}`),
    node('div', 'dim', `${now.people.length} people · ${r.kills} zombies killed · ${r.shot?.deer || r.shot?.rabbit ? `${r.shot.deer} deer and ${r.shot.rabbit} rabbits shot · ` : ''}running for ${span(r.t)}`),
    node('div', r.leader ? 'k-decision' : 'mid', r.leader ? `★ ${r.leader} leads${r.election ? ` · they vote again in ${span(r.election.in / r.speed)}` : ''}` : r.election ? `nobody leads yet · election in ${span(r.election.in / r.speed)}` : 'nobody leads'),
    ...(r.takeover ? [node('div', 'k-decision', r.takeover)] : []),
    node('div', r.offline ? 'mid' : 'dim', r.offline ? 'models offline: they go by instinct' : `${r.thinking ? 'the leader is thinking… · ' : ''}${r.calls}/${r.cap} model calls in the last hour`),
  );
  el('goal').replaceChildren(...(r.goal ? [node('div', 'k-decision', `Goal: ${r.goal}`)] : []));
}
const color = (p) => (p < 25 ? '#ff5a4d' : p < 50 ? '#d29922' : '#3fb950');
const bar = (name, p) => { const i = node('i'); i.style.width = `${Math.max(0, Math.min(100, p))}%`; i.style.background = color(p); return [node('span', '', name), node('div', 'bar', null, i)]; };
let peopleKey = '';
function showPeople() {
  const list = now.people || [], key = JSON.stringify([list.map((p) => [p.name, p.hp, p.hunger, p.thirst, p.rest, p.mood, p.weighs, p.bleeding, p.asleep, p.doing, p.thought, p.role, p.boss, p.rounds, p.todo, p.trust, p.sulk, p.punished, p.refused, p.group, p.house]), followed, slow.dead?.length]);
  if (key === peopleKey) return;
  peopleKey = key;
  el('people').replaceChildren(...list.map((p) => {
    const d = node('div', `person${p.boss ? ' boss' : ''}${followed === p.id ? ' on' : ''}`);
    d.title = `${p.model ? `Thinks with ${p.model}. ` : ''}${p.trait}. Character: ${p.character}.${p.trust != null ? ` Trust in the leader: ${p.trust}.` : ''}${p.memory?.length ? ` Remembers: ${p.memory.join('; ')}.` : ''} ${p.days} days here, ${p.kills} kills.${p.worn.length ? ` Wears: ${p.worn.join(', ')}.` : ''} Click to follow them and see what the models were asked for them.`;
    d.append(
      node('div', 'row', null, node('b', '', `${p.boss ? '★ ' : ''}${p.name}${p.bleeding ? ' 🩸' : ''}`), node('span', 'dim', `${p.role} · ${p.gun ? `${p.gun} ${p.rounds}` : 'no gun'}`)),
      ...(p.model ? [node('div', 'dim model', `🧠 ${p.model}`)] : []),
      node('div', p.asleep ? 'dim' : '', p.asleep ? 'asleep 💤' : p.doing), ...(p.todo.length ? [node('div', 'dim', `next: ${p.todo.join(', ')}`)] : []),
      node('div', 'bars', null, ...bar('health', (100 * p.hp) / 100), ...bar('food', p.hunger), ...bar('water', p.thirst), ...bar('sleep', p.rest), ...bar('mood', p.mood ?? 50), ...(p.trust != null ? bar('trust', p.trust) : [])),
      ...(p.house ? [node('div', 'dim', `lives in ${p.house}`)] : []),
      ...(p.weighs ? [node('div', 'k-feeling', p.weighs)] : []),
      ...(p.group ? [node('div', '', null, node('span', 'tag group', `stands with others against: ${p.group}`))] : []),
      ...(p.sulk ? [node('div', 'mid', `sulks: refused to ${p.sulk}`)] : []),
      ...(p.punished ? [node('div', 'bad', `punished: ${p.punished}`)] : p.refused ? [node('div', 'mid', `refused ${p.refused}× lately`)] : []),
      ...(p.thought ? [node('div', 'say', `“${p.thought}”`)] : []));
    d.onclick = () => follow(followed === p.id ? null : p.id);
    return d;
  }), ...((slow.dead || []).length ? [node('h3', '', 'Lost'), ...slow.dead.slice().reverse().map((d) => row(`✝ ${d.name}`, `day ${d.day}, ${d.how}`, 'dim'))] : []));
}
function follow(id) {
  followed = id; peopleKey = '';
  cam.follow = id ? () => entityView.humans.get(id)?.group.position || null : null;
  if (id) cam.dist = Math.min(cam.dist, 20);
  showPeople();
  askMind();
}

// ---- beside the cards: what the models were asked for the one followed, and what they said ----
let mindT = 0, mindKey = '';
function askMind() {
  clearTimeout(mindT);
  el('mind').classList.toggle('open', !!followed);
  if (!followed) return;
  if (connected) net.send(C2S.LONGSIM, { action: 'mind', id: followed });
  mindT = setTimeout(askMind, 4000);
}
const ROLE = { leader: 'as the leader: the plan for everybody', survivor: 'choosing the next job', evening: 'by the fire in the evening', vote: 'voting on a wish', diary: 'writing the diary', battle: 'leading the fight', talk: 'talking to somebody', witness: 'saw something: what to do with it', conviction: 'lying awake, making up their mind' };
function showMind(m) {
  if (m.id !== followed) return;
  const key = JSON.stringify(m);
  if (key === mindKey) return;
  mindKey = key;
  const y = el('mind').scrollTop;
  const calls = m.calls.slice().reverse().map((c) => node('div', 'call', null,
    node('div', 'row', null, node('b', '', ROLE[c.role] || c.role), node('span', 'dim', `day ${c.day} ${c.at}`)),
    node('div', 'dim', `${c.model || 'no model'}${c.ms ? ` · ${(c.ms / 1000).toFixed(1)} s` : ''}`),
    ...(c.err ? [node('div', 'err', `no answer: ${c.err}`)] : []),
    ...(c.raw ? [node('div', 'dim', 'answer'), node('pre', 'answer', c.raw)] : c.err ? [] : [node('div', 'dim', 'waiting for the answer…')]),
    ...(c.came ? [node('div', 'dim', 'what came of it'), node('pre', 'came', c.came)] : []),
    node('details', '', null, node('summary', '', 'what it was asked'), node('pre', '', c.user)),
    node('details', '', null, node('summary', '', 'the instructions (system prompt)'), node('pre', '', c.system))));
  el('mind').replaceChildren(
    node('h2', '', null, node('span', '', `🧠 ${m.name}`), node('small', '', m.model || '')),
    node('p', 'dim', m.offline ? 'The models are offline: they go by instinct, nothing is asked.' : 'The last calls made for them, newest first. The answer is what the model wrote, below it what the simulation made of it.'),
    ...(calls.length ? calls : [node('p', 'dim', 'Nothing asked for them yet. Most of what they do comes from instinct (autopilot); the model is asked when there is a real choice.')]));
  el('mind').scrollTop = y;
}

// ---- right: the four tabs ----
const FILTERS = { all: null, decisions: ['decision', 'choice', 'talk', 'order', 'idea', 'vote', 'diary', 'politics'], people: ['talk', 'feeling', 'politics', 'death'], politics: ['politics', 'decision'],
  votes: ['vote', 'idea'], fights: ['wave', 'alarm', 'damage', 'death', 'order', 'repair', 'health'], work: ['build', 'craft', 'farm', 'loot', 'hunt', 'repair', 'milestone'], story: ['diary', 'feeling', 'life', 'death', 'milestone', 'day', 'wave', 'idea', 'end'] };
const ICON = { politics: '🗳', feeling: '💔', decision: '★', choice: '💬', talk: '💬', order: '📣', wave: '🧟', alarm: '🔔', damage: '💥', repair: '🔧', death: '✝', build: '🔨', craft: '🛠', farm: '🍓', hunt: '🦌', loot: '🎒', idea: '💡', vote: '✋', diary: '📖', health: '❤', life: '👤', milestone: '🏁', day: '☀', trouble: '⚠', run: '▶', end: '■' };
const voteRows = (list) => list.map((v) => node('div', v.yes ? 'good' : v.silent ? 'dim' : 'mid', `${v.yes ? '✓' : '✗'} ${v.who}${v.model ? ` (${v.model})` : ''}: ${v.why}`));
// Names of places in a line of the log can be clicked: the camera goes there.
function goTo(x, z, dist = 45) { follow(null); cam.at.set(x, 3, z); cam.dist = Math.min(cam.dist, dist); }
function placesIn(text) {
  const known = new Map((slow.houses || []).flatMap((h) => [...(h.ours ? [[h.ours, h]] : []), [`house ${h.n}`, h], ...(h.kind !== 'house' ? [[h.name, h]] : [])]));
  for (const a of worldView.areas || []) known.set(a.name, a);
  if (!known.size) return [text];
  const names = [...known.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return text.split(new RegExp(`\\b(${names.join('|')})(?!\\w)`)).map((part) => { const p = known.get(part); if (!p) return part; const a = node('span', 'place-link', part); a.onclick = () => goTo(p.x, p.z, p.rx ? 90 : 45); return a; });
}
function logLine(r) {
  const p = node('p', `k-${r.kind}`);
  p.append(node('time', '', `D${r.day} ${r.clock}`), `${ICON[r.kind] || '·'} `, ...(r.who && !r.text.includes(r.who) ? [node('b', '', `${r.who}: `)] : []), ...placesIn(r.text));
  const m = r.more;
  if (m?.lines) p.append(...m.lines.map((l) => node('div', 'line', null, node('b', '', `${l.who}: `), l.text)));
  if (m?.jobs?.length || m?.thinking || m?.refused?.length) {
    p.append(node('details', '', null, node('summary', '', m.jobs?.length ? `${m.jobs.length} order${m.jobs.length > 1 ? 's' : ''}` : 'why'),
      ...(m.thinking ? [node('div', '', m.thinking)] : []), ...(m.focus?.length ? [node('div', '', `Focus: ${m.focus.join(', ')}`)] : []), ...(m.jobs || []).map((j) => node('div', '', `→ ${j}`)), ...(m.refused || []).map((j) => node('div', 'mid', `✗ ${j}`))));
  } else if (m?.votes) p.append(node('details', '', null, node('summary', '', 'who voted how'), ...voteRows(m.votes)));
  else if (m?.cost) p.append(node('div', 'dim', `Costs ${Object.entries(m.cost).map(([k, n]) => `${n} ${k}`).join(', ')}`));
  return p;
}
const passes = (r) => !FILTERS[filter] || FILTERS[filter].includes(r.kind);
function showLog(fresh = null) {
  const box = el('panel');
  let log = el('log');
  if (!log || !fresh) {
    log = node('div'); log.id = 'log';
    const chips = node('div', 'chips', null, ...Object.keys(FILTERS).map((f) => { const b = node('button', f === filter ? 'on' : '', f); b.onclick = () => { filter = f; localStorage.setItem('longsim-filter', f); showLog(); }; return b; }));
    if (now.run) { const a = node('button', '', 'whole log ↗'); a.onclick = () => open(`${import.meta.env.BASE_URL}longsim-data/log?run=${encodeURIComponent(now.run.id)}&n=20000`); chips.append(a); }
    log.append(...rows.filter(passes).map(logLine));
    if (!log.children.length) log.append(node('p', 'dim', 'Nothing here yet.'));
    box.replaceChildren(chips, log);
    box.scrollTop = box.scrollHeight;
    return;
  }
  const end = box.scrollHeight - box.scrollTop - box.clientHeight < 50;
  log.append(...fresh.filter(passes).map(logLine));
  while (log.children.length > 600) log.firstChild.remove();
  if (end) box.scrollTop = box.scrollHeight;
}

function chart(key, name, c) {
  const h = slow.history || [], s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('class', 'chart'); s.setAttribute('viewBox', '0 0 300 60'); s.setAttribute('preserveAspectRatio', 'none');
  const top = Math.max(1, ...h.map((x) => x[key] || 0)), t0 = h[0]?.t || 0, t1 = Math.max(t0 + 1, h.at(-1)?.t || 1);
  const line = document.createElementNS(s.namespaceURI, 'polyline');
  line.setAttribute('points', h.map((x) => `${(((x.t - t0) / (t1 - t0)) * 300).toFixed(1)},${(57 - ((x[key] || 0) / top) * 52).toFixed(1)}`).join(' '));
  line.setAttribute('fill', 'none'); line.setAttribute('stroke', c); line.setAttribute('stroke-width', '1.6'); line.setAttribute('vector-effect', 'non-scaling-stroke');
  s.append(line);
  return [node('div', 'row legend', null, node('span', '', name), node('span', '', `now ${h.at(-1)?.[key] ?? 0} · most ${h.length ? top : 0}`)), s];
}
const nameOf = (id) => slow.names?.[id] || id;
const items = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([id, n]) => node('span', 'item', null, node('span', '', nameOf(id)), node('b', '', String(n))));
function showStores() {
  const all = now.stock || {}, left = new Set(Object.keys(all)), out = [node('h2', '', 'Everything they own', node('small', '', `${(slow.chests || []).length} chests`))];
  if (now.water?.length) out.push(node('h3', '', 'water'), node('div', '', null, ...now.water.map((n, i) => node('span', 'item', null, node('span', '', `barrel ${i + 1}`), node('b', '', `${n}/10`))), ...(now.jars ? [node('span', 'item', null, node('span', '', 'in jars'), node('b', '', `${now.jars[0]}/${now.jars[1]}`))] : [])));
  for (const [g, ids] of Object.entries(GROUPS)) {
    const mine = Object.fromEntries(ids.filter((i) => all[i]).map((i) => [i, all[i]]));
    for (const i of ids) left.delete(i);
    if (Object.keys(mine).length) out.push(node('h3', '', g), node('div', '', null, ...items(mine)));
  }
  if (left.size) out.push(node('h3', '', 'own inventions'), node('div', '', null, ...items(Object.fromEntries([...left].map((i) => [i, all[i]])))));
  out.push(node('h3', '', 'Over time'), ...chart('food', 'Food (meals)', '#7ee787'), ...chart('water', 'Water (cups in the rain barrels)', '#58a6ff'), ...chart('ammo', 'Ammunition, carried and stored', '#f1d77a'), ...chart('wood', 'Wood', '#c69c6d'), ...chart('metal', 'Metal', '#9aa7b0'), ...chart('wall', 'Outer wall (percent)', '#a5d6ff'), ...chart('crew', 'People', '#ff9c8f'));
  out.push(node('h3', '', 'Chest by chest'));
  for (const c of slow.chests || []) out.push(node('div', 'idea', null, node('div', 'row', null, node('b', '', `${c.name}${c.label ? `: ${c.label}` : ''}`), node('span', c.fill > 100 ? 'bad' : 'dim', `${c.fill}% full`)), node('div', '', null, ...(Object.keys(c.items).length ? items(c.items) : [node('span', 'dim', 'empty')]))));
  el('panel').replaceChildren(...out);
}

const WHAT = { 'built-in': 'in the simulation', approved: 'comes with the next run', rejected: 'not built', reverted: 'taken back' };
function showIdeas() {
  const send = (b, action, id) => { b.disabled = true; net.send(C2S.LONGSIM, { action, id }); };
  const button = (text, action, e, cls = '', title = '') => { const b = node('button', cls, text); b.title = title; b.onclick = () => send(b, action, e.id); return b; };
  const card = (e) => {
    const d = e.def, inside = ['built-in', 'approved'].includes(e.status);
    // the 17 that were taken over by hand are in the normal game anyway
    const everywhere = e.everywhere ? node('span', 'tag built-in', 'in every mode')
      : e.global === 'on' ? button('In every mode ✓ (remove)', 'global', e, 'on', 'Not offered in the other modes any more. What was built stays.')
        : e.global === 'noted' ? button('Noted for the next run ✓ (undo)', 'global', e, 'on', 'Can be built or crafted in every mode as soon as the next run starts.')
          : button('Apply globally', 'global', e, 'go', `From the next run on it can be ${d?.kind === 'item' ? 'crafted' : 'built'} in every mode${e.inGame ? `: ${e.inGame}` : ''}.`);
    return node('div', 'idea', null,
      node('div', 'row', null, node('b', '', e.name), node('span', `tag ${e.status}`, e.banned ? 'taken back: never again' : WHAT[e.status])),
      node('div', '', d?.about || e.wish?.purpose || ''),
      ...(d ? [node('div', 'dim', `${d.kind === 'item' ? 'Item' : 'Structure'}: ${e.does} (${d.num}). Costs ${Object.entries(d.cost).map(([k, n]) => `${n} ${k}`).join(', ')}.${e.made ? ` Made ${e.made}×.` : ''}`)] : []),
      ...(d && e.inGame && (e.global || e.everywhere) ? [node('div', 'dim', `In the normal game: ${e.inGame}.`)] : []),
      ...(e.verdict === 'fits' && e.status !== 'rejected' ? [] : [node('div', 'mid', `${e.verdict}: ${e.reason}`)]),
      ...(e.votes ? [node('details', 'dim', null, node('summary', '', `${e.votes.yes} of ${e.votes.of} voted for it (${Math.round((100 * e.votes.yes) / e.votes.of)}%)`), ...voteRows(e.votes.list))] : []),
      node('div', 'dim', `proposed by ${e.by}${e.model ? ` (${e.model})` : ''}, day ${e.day}${e.asked > 1 ? `, asked ${e.asked}×` : ''}`),
      node('div', 'foot', null, inside ? button(e.status === 'approved' ? 'Cancel' : 'Take it back', 'revert', e) : button('Allow in the next run', 'approve', e), everywhere));
  };
  const l = slow.ideas || [], part = (t, f, none) => { const x = l.filter(f); return [node('h3', '', `${t} (${x.length})`), ...(x.length ? x.map(card) : [node('p', 'dim', none)])]; };
  el('panel').replaceChildren(node('h2', '', 'Ideas with a majority'), node('p', 'dim', 'Everybody votes on what somebody proposes. Below 75 percent it only appears in the log (filter "votes").'),
    ...(slow.base?.length ? [node('p', 'dim', `Part of the game already, and built by them too: ${slow.base.join(', ')}.`)] : []),
    ...part('Built in', (e) => e.status === 'built-in', 'Nothing yet.'), ...part('Coming with the next run', (e) => e.status === 'approved', 'Allow something below and it will be there when you start again.'),
    ...part('Wanted, but not built', (e) => e.status === 'rejected' && !e.banned, 'Nothing was turned down yet.'),
    ...part('Taken back (never again, in no run)', (e) => e.status === 'reverted' || e.banned, 'Nothing.'));
}

function showPlan() {
  const r = now.run, out = [];
  if (r) {
    out.push(node('h2', '', 'What the leader has in mind'), node('p', '', r.plan || 'Still thinking.'), ...(r.focus?.length ? [node('div', 'dim', `Focus: ${r.focus.join(', ')}`)] : []));
    out.push(node('h3', '', 'Who does what'), ...(now.people || []).map((p) => row(`${p.name}: ${p.asleep ? 'asleep' : p.doing}`, { leader: 'ordered', choice: 'own choice', self: 'routine' }[p.by] || '', p.by === 'leader' ? 'k-decision' : '')));
    const D = slow.defence;
    if (D) out.push(node('h3', '', `The defence plan · ${D.how === 'voted' ? `${D.by}'s, voted for` : `${D.by}'s, agreed on before anybody led`} (day ${D.day})`), node('div', '', D.text), ...(D.why ? [node('div', 'dim', `“${D.why}”`)] : []),
      node('div', 'dim', null, ...D.order.map((o, i) => { const on = r.step && o.startsWith(r.step.step) && (!r.step.side || o.endsWith(r.step.side)); return node('span', on ? 'tag built-in' : 'tag', `${i + 1}. ${o}${on ? ' ← now' : ''}`); })));
    if (slow.groups?.length) out.push(node('h3', '', 'Standing together'), ...slow.groups.map((g) => node('div', 'idea', null, row(g.members.join(', '), `since day ${g.day}`), node('div', 'dim', `against: ${g.cause} · ${g.speaker} speaks for them`), ...(g.demand ? [node('div', 'k-politics', `They demand: “${g.demand}”`)] : []))));
    if (slow.politics?.history?.length) out.push(node('h3', '', 'Leaders'), ...slow.politics.history.slice().reverse().map((x) => row(`day ${x.day}`, x.who, 'dim')), ...(slow.politics.banished?.length ? [row('banished', slow.politics.banished.map((b) => `${b.name} (day ${b.day})`).join(', '), 'bad')] : []));
    out.push(node('h3', '', 'The wall'), ...(slow.sides || []).map((s) => row(s.side, `${s.walled === false ? 'no wall planned' : `${s.share}% built · ${s.hp}% intact`} · ${s.traps} traps${s.outer != null ? ` · outer ring ${s.outer}%` : ''}`, s.walled !== false && s.share < 100 ? 'mid' : '')));
    out.push(node('h3', '', 'Standing'), node('div', '', null, ...Object.entries(slow.built || {}).map(([k, n]) => node('span', 'item', null, node('span', '', k), node('b', '', String(n))))));
    out.push(node('h3', '', 'Attacks, newest first'), ...((slow.waves || []).length ? slow.waves.map((w) => node('div', 'idea', null, row(`${w.n}. ${w.sides.join(' + ')} · ${w.tactic}`, `${w.size} zombies`), node('div', 'k-wave', `“${w.text}”`), node('div', 'dim', w.result || 'going on'))) : [node('p', 'dim', 'None yet.')]));
  }
  if (slow.past?.length) out.push(node('h3', '', 'Earlier runs'), ...slow.past.map((p) => row(`day ${p.day}, ${p.waves} attacks, ${p.kills} kills`, p.why, 'dim')));
  el('panel').replaceChildren(...(out.length ? out : [node('p', 'dim', 'No run yet.')]));
}
// The rules they gave themselves: what holds now, what they are talking about, round by round.
function showRules() {
  const R = slow.rules, out = [];
  if (!R) { el('panel').replaceChildren(node('p', 'dim', 'No run yet.')); return; }
  out.push(node('h2', '', 'Our rules', node('small', '', `${R.list.length} of ${R.max}`)));
  out.push(...(R.list.length ? R.list.map((r) => node('div', 'rule', null, node('div', '', null, node('b', '', `${r.n}. `), node('span', '', r.text)),
    node('div', r.reads ? 'reads' : 'dim', r.reads ? `the game holds them to it: ${r.reads}` : 'words only: the models read it, the game cannot check it'),
    node('div', 'dim', `proposed by ${r.by}, agreed by everybody on day ${r.day}${r.rounds > 1 ? ` after ${r.rounds} rounds` : ''}`))) : [node('p', 'dim', 'None yet. Anybody may propose one; it only counts when everybody agrees.')]));
  const t = R.talk;
  if (t) {
    out.push(node('h3', '', `Being talked over · round ${t.round} of ${R.rounds}`), node('div', 'rule', null, node('div', '', `“${t.text}”`), node('div', 'dim', `proposed by ${t.by}${t.replace ? `, instead of rule ${t.replace}` : ''}`)));
    for (const h of t.history) out.push(node('div', 'round', null, node('div', 'dim', `round ${h.round}: “${h.text}”`), ...h.answers.map((a) => node('div', a.agree ? 'agree' : 'object', `${a.agree ? '✓' : '✗'} ${a.who}: ${a.text}`))));
  }
  if (R.done.length) out.push(node('h3', '', 'Changed or dropped'), ...R.done.map((r) => row(`“${r.text}”`, `${r.how} on day ${r.ended}`, 'dim')));
  if (R.failed.length) out.push(node('h3', '', 'No agreement'), ...R.failed.map((f) => row(`“${f.text}”`, `day ${f.day}`, 'dim')));
  el('panel').replaceChildren(...out);
}
let related = null; // whoever is picked on the Relations tab
function showRelations() { el('panel').replaceChildren(...relationsView(slow.relations, { picked: related, onPick: (n) => { related = n; showRelations(); } })); }
const SHOW = { relations: showRelations, log: showLog, stores: showStores, ideas: showIdeas, plan: showPlan, rules: showRules };
function openTab(t) { tab = SHOW[t] ? t : 'log'; localStorage.setItem('longsim-tab', tab); for (const b of document.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === tab); SHOW[tab](); if (tab !== 'log') el('panel').scrollTop = 0; }
for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => openTab(b.dataset.tab);
// rebuilt only when something changed, and where it was scrolled to
let tabKey = '';
function refreshTab() {
  if (tab === 'log') return;
  const key = JSON.stringify(tab === 'relations' ? [tab, slow.relations] : [tab, slow.ideas, tab === 'ideas' ? 0 : [slow.history?.length, slow.chests, now.stock, slow.waves, slow.sides, now.run?.plan, tab === 'plan' && now.people?.map((p) => p.doing), slow.rules, slow.groups, slow.defence, slow.politics]]);
  if (key === tabKey) return;
  tabKey = key;
  const y = el('panel').scrollTop; SHOW[tab](); el('panel').scrollTop = y;
}

// ---- the defence plan, drawn on the ground: where the wall is to run, the barricades, the gates ----
let outline = null, outlineKey = '';
function showOutline(D) {
  const key = JSON.stringify(D && [D.corners, D.edges, D.outer, D.gates]);
  if (key === outlineKey || !worldView.vctx) return;
  outlineKey = key;
  if (outline) { scene.remove(outline); outline.traverse((o) => o.geometry?.dispose()); }
  outline = null;
  if (!D) return;
  outline = new THREE.Group();
  const line = (pts, color, dash, opacity = dash ? 0.8 : 0.75) => {
    const g = new THREE.BufferGeometry().setFromPoints(pts.map(([x, z]) => new THREE.Vector3(x, worldView.groundY(x, z) + 0.06, z)));
    const l = new THREE.Line(g, dash ? new THREE.LineDashedMaterial({ color, dashSize: 0.8, gapSize: 0.6, transparent: true, opacity }) : new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
    if (dash) l.computeLineDistances();
    outline.add(l);
  };
  const loop = (pts, color, dash) => line([...pts, pts[0]], color, dash);
  // the outline of the yard: solid where a wall is to run, faint and dashed where none is
  if (D.edges) for (const e of D.edges) line([e.a, e.b], e.walled ? 0xf1d77a : 0x8b949e, !e.walled, e.walled ? 0.75 : 0.4);
  else loop(D.corners, 0xf1d77a, false);
  if (D.outer) loop(D.outer, 0xd29922, true);
  for (const [x, z] of D.gates) { const m = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.85, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x7ee787, transparent: true, opacity: 0.8 })); m.position.set(x, worldView.groundY(x, z) + 0.07, z); outline.add(m); }
  scene.add(outline);
}

// ---- network ----
const net = new Net();
net.on('close', () => { connected = false; el('clock').textContent = 'reconnecting…'; });
net.on(S2C.WELCOME, (m) => {
  if (seed !== null && seed !== m.seed) { location.reload(); return; } // a new run is a new village
  connected = true; seed = m.seed;
  entityView.setLocalId(m.id);
  entityView.setSeed(m.seed);
  if (!worldView.vctx) worldView.buildLayout(m.layout);
  for (const b of Object.values(worldView.buildings)) b.marker.removeFromParent();
  worldView.setDrawDistance(140); // the whole town, out to the woods round it
  entityView.setCullDistance(140);
  scene.fog.near = 170; scene.fog.far = 420;
  worldView.applyWorld(m.world);
  worldView.setWater(m.water);
});
net.on(S2C.WATER, (m) => worldView.applyWaterChanges(m.changes));
net.on(S2C.STATE, (m) => {
  m.players = m.players.filter((p) => Math.abs(p.hp) < 1e8); // not the ones who only watch
  entityView.pace = now.run?.speed || 1;
  entityView.applyState(m);
  for (const e of m.events || []) {
    if (e.kind === 'say') entityView.say(e.id, e.text);
    if (e.kind === 'towerFire') worldView.aimTower(e.from, e.to);
    if (e.kind === 'zombieDie') entityView.spawnCorpse(e.x, e.z, e.y, 'zombie', e.id, e.push);
    if (e.kind === 'humanDie') entityView.spawnCorpse(e.x, e.z, e.y, 'human', e.id, e.push);
  }
});
net.on(S2C.WORLD, (m) => worldView.applyWorld(m));
let noticeT = 0;
net.on(S2C.LONGSIM, (m) => {
  if (m.mind) { showMind(m.mind); return; }
  if (m.notice) { el('notice').textContent = m.notice; el('notice').style.display = 'block'; clearTimeout(noticeT); noticeT = setTimeout(() => { el('notice').style.display = 'none'; }, 3500); return; }
  if ('run' in m) { now = { people: [], stock: {}, ...m }; if (m.run) phase = m.run.phase; }
  if (m.ideas) { slow = { names: {}, ...m }; showOutline(slow.defence); }
  if (m.full) { rows = m.rows || []; showStatus(); showPeople(); openTab(tab); return; }
  if (m.rows?.length) { const last = rows.at(-1)?.i || 0, fresh = m.rows.filter((r) => r.i > last); rows.push(...fresh); if (rows.length > 900) rows.splice(0, 300); if (tab === 'log' && fresh.length) showLog(fresh); }
  showStatus(); showPeople(); refreshTab();
});
for (const b of document.querySelectorAll('[data-act]')) {
  b.addEventListener('click', () => {
    b.blur();
    const act = b.dataset.act;
    if (act === 'home') { follow(null); cam.at.set(0, 3, 1); cam.dist = 45; cam.turn = 0; cam.tilt = 1.08; return; }
    if (act === 'stop' && b.dataset.sure !== '1') { // twice, instead of a dialog
      b.dataset.sure = '1'; b.textContent = 'Really stop?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Stop run'; }, 3000); return;
    }
    net.send(C2S.LONGSIM, { action: act, value: b.dataset.v ? +b.dataset.v : undefined });
  });
}
const rand = Math.random().toString(36).slice(2, 8);
loadAssetConfig().finally(() => net.connect(`ls-${rand}`, `ls-${rand}`));

let last = performance.now(), frameNo = 0;
const focus = new THREE.Vector3();
function frame(t) {
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  cam.update(dt);
  focus.copy(cam.at);
  entityView.interpolate(dt, focus);
  const seen = Math.ceil(cam.reach() / 5) * 5; // nothing is drawn where the picture does not reach
  worldView.setDetailDistance(seen); entityView.setCullDistance(seen);
  { const p = window.__phase ?? phase; worldView.setDark(p < 0.28 || p > 0.72); }
  worldView.update(focus, dt);
  if (now.run && !now.run.over) phase = (phase + (dt * now.run.speed) / 900) % 1;
  daylight({ scene, sun, hemi }, window.__phase ?? phase, focus); // __phase: a fixed time of day, for screenshots
  if (++frameNo % 3 === 0) renderer.shadowMap.needsUpdate = true;
  drawRings();
  drawLabels();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.__dbg = { worldView, entityView, camera, cam, net, follow, get now() { return now; }, get slow() { return slow; }, get rows() { return rows; } };
