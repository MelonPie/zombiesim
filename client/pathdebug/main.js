// Pathfinding debug level (/pathdebug): top-down spectator view of scripted
// zombies solving maze/wall/door challenges against the REAL server AI.
// Renders the course through the normal WorldView/EntityView pipeline and adds
// overlays from the S2C.PATHDEBUG telemetry: planned A* paths (chew targets
// marked), travelled trails and run statistics, with JSON run recording.

import * as THREE from 'three';
import { createScene } from '../render/scene.js';
import { WorldView } from '../render/world.js';
import { EntityView } from '../render/entities.js';
import { BuildCamera } from '../controls/buildCamera.js';
import { Net, S2C, C2S } from '../net.js';
import { loadAssetConfig } from '../render/assetConfig.js';
import { bugReport } from '../ui/devbar.js';
import { captureCanvas } from '../ui/bugreport.js';
import { PATHDEBUG_SCENARIOS } from '@shared/worldgen.js';

// ---- scenario from the URL ----
const params = new URLSearchParams(location.search);
const scenario = PATHDEBUG_SCENARIOS.includes(params.get('scenario'))
  ? params.get('scenario') : PATHDEBUG_SCENARIOS[0];
document.body.dataset.scenario = scenario;

const nav = document.getElementById('scenarios');
for (const s of PATHDEBUG_SCENARIOS) {
  const a = document.createElement('a');
  a.href = `?scenario=${s}`;
  a.textContent = s;
  if (s === scenario) a.classList.add('active');
  nav.appendChild(a);
}

// ---- scene ----
const canvas = document.getElementById('game');
const { renderer, scene, camera, sun } = createScene(canvas);
const sky = scene.getObjectByName('sky');
const worldView = new WorldView(scene);
// Top-down spectator view: the funnel/crawl courses put the goal INSIDE a
// building, whose roof slab hid the whole interior from this camera. Cut the
// roofs away (walls stay opaque — they are the obstacle under test).
worldView.setRoofless(true);
const entityView = new EntityView(scene);
const buildCam = new BuildCamera(canvas, camera);
buildCam.height = 45; // until the first telemetry reports the course bounds
buildCam.enter({ x: 0, z: 0 });
// The courses are neither the same size nor all centred on the origin (the maze
// one runs 48 m west to east), so the first telemetry centres the camera on the
// bounds it reports. WASD and the wheel take over from there.
//
// The camera is perspective, not orthographic: a 2.2 m wall `d` metres off-axis
// leans 2.2*d/height across the floor beside it, so framing the course TIGHT is
// what buries the outer corridors under wall sides. Hence FILL — the course is
// deliberately flown at under half the viewport, which keeps the lean at the
// far edges below a corridor width.
const FILL = 0.42;
let framed = false;
function frameCourse(b) {
  framed = true;
  buildCam.center.set((b.x0 + b.x1) / 2, 0, (b.z0 + b.z1) / 2);
  const halfFov = Math.tan((camera.fov / 2) * (Math.PI / 180));
  const fit = Math.max(
    (b.x1 - b.x0) / 2 / (halfFov * Math.max(1, camera.aspect)),
    (b.z1 - b.z0) / 2 / halfFov
  );
  // 45 is the old fixed height, kept as the ceiling: the breakwall/door courses
  // are one 100 m wall whose ends nobody needs to see.
  buildCam.height = Math.max(30, Math.min(45, fit / FILL));
}
sun.position.set(60, 100, 40); // static daylight — this is a lab, not a world

// the shared renderer clears its drawing buffer after each present, so a bug
// report screenshot needs a fresh frame drawn right before reading pixels
bugReport.setScreenshotSource(() => { renderer.render(scene, camera); return captureCanvas(canvas); });

// ---- overlays ----
const overlays = new THREE.Group();
scene.add(overlays);

function flagMarker(color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3, 6), mat);
  pole.position.y = 1.5;
  g.add(pole);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.05, 24), mat);
  disc.position.y = 0.05;
  g.add(disc);
  overlays.add(g);
  return g;
}
const goalMarker = flagMarker(0x2ecc71);
const spawnMarker = flagMarker(0x3498db);

const pathLines = new Map(); // zombie id -> THREE.Line (planned path)
const trailLines = new Map(); // zombie id -> { line, points }
const chewDots = []; // pooled red chew-target markers
let chewDotsUsed = 0;
const pathMat = new THREE.LineBasicMaterial({ color: 0xf1c40f });
const trailMat = new THREE.LineBasicMaterial({ color: 0x00e5ff });
const chewMat = new THREE.MeshBasicMaterial({ color: 0xff4136 });
const crawlMat = new THREE.MeshBasicMaterial({ color: 0xff9500 });
const chewGeo = new THREE.SphereGeometry(0.22, 10, 10);

function chewDot(crawl = false) {
  let m;
  if (chewDotsUsed < chewDots.length) {
    m = chewDots[chewDotsUsed++];
  } else {
    m = new THREE.Mesh(chewGeo, chewMat);
    overlays.add(m);
    chewDots.push(m);
    chewDotsUsed++;
  }
  m.material = crawl ? crawlMat : chewMat;
  return m;
}

const overlayY = (x, z) => worldView.groundY(x, z) + 0.3;

function clearRunOverlays() {
  for (const l of pathLines.values()) overlays.remove(l);
  pathLines.clear();
  for (const t of trailLines.values()) overlays.remove(t.line);
  trailLines.clear();
}

// ---- HUD ----
const el = (id) => document.getElementById(id);
const lastrunEl = el('lastrun');
let lastRuns = -1;

function updateHud(m) {
  el('s-run').textContent = `#${m.run.runs + 1} (${m.run.state})`;
  el('s-time').textContent = `${m.run.t.toFixed(1)} s`;
  el('s-bites').textContent = m.run.bites;
  el('s-stuck').textContent = `${m.run.stuckSeconds} s`;
  el('s-search').textContent = m.run.searches;
  el('s-exp').textContent = m.run.expansions;
  const last = m.run.last;
  if (last) {
    lastrunEl.innerHTML = `Last run: <b>${last.outcome}</b> in <b>${(last.timeMs / 1000).toFixed(1)} s</b>` +
      ` — ${last.bites} bites, ${last.stuckSeconds} s stuck,` +
      ` ${last.searches} searches / ${last.expansions} expansions`;
  }
}

// ---- telemetry ----
let recording = false;
let recorded = [];

function onTelemetry(m) {
  if (m.run.runs !== lastRuns) { // a new run started: wipe the old overlays
    lastRuns = m.run.runs;
    clearRunOverlays();
  }
  goalMarker.position.set(m.goal.x, worldView.groundY(m.goal.x, m.goal.z), m.goal.z);
  spawnMarker.position.set(m.spawn.x, worldView.groundY(m.spawn.x, m.spawn.z), m.spawn.z);
  if (!framed && m.bounds) frameCourse(m.bounds);

  chewDotsUsed = 0;
  const seen = new Set();
  for (const z of m.zombies) {
    seen.add(z.id);
    // planned path
    const pts = [new THREE.Vector3(z.x, overlayY(z.x, z.z), z.z)];
    for (const [x, zz, chew, crawl] of z.path) {
      pts.push(new THREE.Vector3(x, overlayY(x, zz), zz));
      if (chew) chewDot().position.set(x, overlayY(x, zz) + 0.2, zz);
      else if (crawl) chewDot(true).position.set(x, overlayY(x, zz) + 0.2, zz);
    }
    let line = pathLines.get(z.id);
    if (!line) {
      line = new THREE.Line(new THREE.BufferGeometry(), pathMat);
      overlays.add(line);
      pathLines.set(z.id, line);
    }
    line.geometry.setFromPoints(pts);
    line.visible = pts.length > 1;

    // travelled trail
    let trail = trailLines.get(z.id);
    if (!trail) {
      trail = { line: new THREE.Line(new THREE.BufferGeometry(), trailMat), points: [] };
      overlays.add(trail.line);
      trailLines.set(z.id, trail);
    }
    const lastPt = trail.points[trail.points.length - 1];
    if (!lastPt || Math.hypot(lastPt.x - z.x, lastPt.z - z.z) > 0.1) {
      trail.points.push(new THREE.Vector3(z.x, overlayY(z.x, z.z) - 0.1, z.z));
      if (trail.points.length > 5000) trail.points.shift();
      trail.line.geometry.setFromPoints(trail.points);
    }
  }
  for (const [id, line] of pathLines) if (!seen.has(id)) { overlays.remove(line); pathLines.delete(id); }
  for (const m2 of chewDots.slice(chewDotsUsed)) m2.position.set(0, -100, 0); // park unused dots

  updateHud(m);
  if (recording) {
    recorded.push({ t: Date.now(), run: m.run.runs, zombies: m.zombies });
    el('btn-rec').textContent = `■ Stop (${recorded.length})`;
  }
}

// ---- buttons ----
el('btn-reset').addEventListener('click', () => net.send(C2S.PATHDEBUG, { action: 'reset' }));
el('btn-rec').addEventListener('click', () => {
  recording = !recording;
  if (recording) recorded = [];
  el('btn-rec').textContent = recording ? '■ Stop (0)' : '● Record';
  el('btn-dl').disabled = recording || recorded.length === 0;
});
el('btn-dl').addEventListener('click', () => {
  const blob = new Blob(
    [JSON.stringify({ scenario, date: new Date().toISOString(), frames: recorded }, null, 1)],
    { type: 'application/json' }
  );
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `pathdebug-${scenario}-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---- network ----
const net = new Net();
const connEl = document.getElementById('conn');
net.on('open', () => { connEl.textContent = `● ${scenario}`; connEl.style.color = '#2ecc71'; });
net.on('close', () => { connEl.textContent = 'reconnecting…'; connEl.style.color = '#e74c3c'; });

net.on(S2C.WELCOME, (m) => {
  entityView.setLocalId(m.id);
  entityView.setSeed(m.seed);
  if (worldView.buildingList.length && worldView.seed !== m.seed) {
    location.reload();
    return;
  }
  if (!worldView.buildingList.length) worldView.buildLayout(m.layout);
  worldView.setDrawDistance(160); // the breakwall course spans ±40 m
  entityView.setCullDistance(160);
  worldView.applyWorld(m.world);
  worldView.setWater(m.water);
});
net.on(S2C.STATE, (m) => entityView.applyState(m));
net.on(S2C.WORLD, (m) => worldView.applyWorld(m));
net.on(S2C.PATHDEBUG, onTelemetry);

// spectator identity: random per visit — never collides with real accounts
const rand = Math.random().toString(36).slice(2, 8);
loadAssetConfig().finally(() => net.connect(`pd-${rand}`, `pd-${rand}`));

// ---- render loop ----
let last = performance.now();
let frameNo = 0;
function frame(now) {
  frameNo++;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  buildCam.update(dt);
  entityView.interpolate(dt, camera.position);
  worldView.update(camera.position, dt);
  if (sky) sky.position.copy(camera.position);
  if (frameNo % 3 === 0) renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
