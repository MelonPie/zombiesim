#!/usr/bin/env node
// Pictures of what one can craft, for the crafting menu: each item as the game draws it, saved as
// client/public/icons/<itemId>.webp (96x96, transparent). Needs /usr/bin/google-chrome (or CHROME=...).
//   node scripts/item-icons.mjs [item...]     without names: everything in CRAFT_RECIPES
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';
import { CRAFT_RECIPES } from '../shared/recipes.js';

const root = fileURLToPath(new URL('..', import.meta.url)), out = `${root}client/public/icons/`;
const wanted = process.argv.slice(2), items = wanted.length ? wanted : [...new Set(Object.values(CRAFT_RECIPES).map((r) => r.output.item))];

// Runs in the page, through vite, so that it is the game's own loader and looks.
const PAGE = `
import * as THREE from 'three';
import { loadModel } from '/render/models.js';
import { modelFor } from '/render/assetConfig.js';
import { ITEM_MODELS } from '/render/entities.js';
const SIZE = 96, FIT = 88;
const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(SIZE * 4, SIZE * 4); renderer.outputColorSpace = THREE.SRGBColorSpace;
// What has no model of its own (the game shows a rod in flight), from a few simple bodies along y.
const part = (geo, color, y, metalness = 0.3) => { const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, metalness, roughness: 0.55 })); m.position.y = y; return m; };
const fins = (n, w, h, d, color, y, r) => Array.from({ length: n }, (_, i) => { const g = new THREE.Group(), f = part(new THREE.BoxGeometry(w, h, d), color, y, 0); f.position.x = r; g.add(f); g.rotation.y = (i * Math.PI * 2) / n; return g; });
const BUILT = {
  arrow: () => [part(new THREE.CylinderGeometry(0.011, 0.011, 0.7, 8), 0x9a6b3c, 0), part(new THREE.ConeGeometry(0.03, 0.1, 4), 0xb8bec4, 0.4, 0.6), ...fins(3, 0.05, 0.14, 0.006, 0xc0392b, -0.27, 0.03)],
  rocket: () => [part(new THREE.CylinderGeometry(0.06, 0.06, 0.34, 14), 0x5d6b3a, 0), part(new THREE.ConeGeometry(0.06, 0.16, 14), 0x8f3a2c, 0.25), part(new THREE.CylinderGeometry(0.025, 0.025, 0.24, 10), 0x6b6f73, -0.28), ...fins(4, 0.08, 0.1, 0.008, 0x3f4a28, -0.33, 0.055)],
  bullet: () => [-0.09, 0, 0.09].map((x, i) => { const g = new THREE.Group(); g.position.set(x, i === 1 ? 0.03 : 0, i === 1 ? 0.03 : 0); g.add(part(new THREE.CylinderGeometry(0.036, 0.036, 0.16, 16), 0xd9a53a, 0, 0.5), part(new THREE.CylinderGeometry(0.04, 0.04, 0.012, 16), 0xb98a2c, -0.085, 0.5), part(new THREE.SphereGeometry(0.034, 16, 10).scale(1, 2, 1), 0xb0683c, 0.08, 0.5)); return g; }),
};
window.shoot = async (id) => {
  if (!BUILT[id] && !ITEM_MODELS[id]) return null;
  const thing = BUILT[id] ? new THREE.Group().add(...BUILT[id]()) : (await loadModel(modelFor(ITEM_MODELS[id]) || ITEM_MODELS[id])).clone(true);
  const inner = new THREE.Group(), tilt = new THREE.Group(), scene = new THREE.Scene();
  inner.add(thing); tilt.add(inner); scene.add(tilt);
  const box = new THREE.Box3().setFromObject(inner), size = box.getSize(new THREE.Vector3()).toArray();
  thing.position.sub(box.getCenter(new THREE.Vector3()));
  // the longest side across the picture, the thinnest towards the viewer
  const order = [0, 1, 2].sort((a, b) => size[b] - size[a]), axis = (i) => new THREE.Vector3().setComponent(i, 1);
  const long = size[order[0]] > 1.5 * size[order[1]] && !['medkit', 'bullet'].includes(id); // a box is seen from above
  if (long) {
    const m = new THREE.Matrix4().makeBasis(axis(order[0]), axis(order[1]), axis(order[0]).cross(axis(order[1])));
    inner.quaternion.setFromRotationMatrix(m.transpose());
    tilt.rotation.set(0.25, -0.35, 0.5, 'ZXY');
  } else tilt.rotation.set(0.45, -0.6, 0, 'XYZ');
  scene.add(new THREE.HemisphereLight(0xffffff, 0x777788, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 3.2); sun.position.set(-2, 3, 3); scene.add(sun);
  scene.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(tilt, true), s = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3()), h = (Math.max(s.x, s.y) / 2) * (SIZE / FIT);
  const cam = new THREE.OrthographicCamera(-h, h, h, -h, 0.01, 50); cam.position.set(c.x, c.y, c.z + 20);
  renderer.render(scene, cam);
  const small = document.createElement('canvas'); small.width = small.height = SIZE;
  const ctx = small.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(renderer.domElement, 0, 0, SIZE, SIZE);
  return small.toDataURL('image/webp', 0.9);
};
window.ready = true;
`;
const virtual = {
  name: 'item-icons',
  resolveId: (id) => (id === '/__icons.js' ? id : null),
  load: (id) => (id === '/__icons.js' ? PAGE : null),
  configureServer: (s) => { s.middlewares.use('/__shoot', async (req, res) => { res.setHeader('content-type', 'text/html'); res.end(await s.transformIndexHtml('/__shoot', '<body><script type="module" src="/__icons.js"></script></body>')); }); },
};
const server = await createServer({ configFile: `${root}vite.config.js`, root: `${root}client`, plugins: [virtual], server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  page.on('requestfailed', (r) => console.error(`page: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('favicon')) console.error(`page: ${r.status()} ${r.url()}`); });
  page.on('console', (m) => { if (m.type() === 'error') console.error(`page: ${m.text()}`); });
  page.on('pageerror', (e) => console.error(`page: ${e.message}`));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__shoot`);
  await page.waitForFunction('window.ready', { timeout: 25000, polling: 200 });
  await mkdir(out, { recursive: true });
  for (const id of items) {
    const data = await page.evaluate((i) => window.shoot(i), id);
    if (!data) { console.log(`${id}: no model, the menu shows its colour`); continue; }
    const file = Buffer.from(data.split(',')[1], 'base64');
    await writeFile(`${out}${id}.webp`, file);
    console.log(`${id}: ${(file.length / 1024).toFixed(1)} kB`);
  }
} finally { await browser.close(); await server.close(); }
