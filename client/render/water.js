import * as THREE from 'three';

// The water of every mode: a flat sheet (voxelworld.js) whose ripples are only light (#86). Two sizes of them
// cross each other, laid on by the place in the world, so nothing has a seam. The mesher hands over per corner,
// in uv.x, how lively the water is there.

export const SIZE = 128; // points to a side of the tile
const LAYERS = [ // metres the tile is wide, how it is turned, where it wanders (tiles a second)
  { wide: 7.3, turn: 0.45, go: [0.052, 0.031] },
  { wide: 2.6, turn: -1.05, go: [0.083, -0.061] },
  { wide: 47, turn: 0.2, go: [0.009, 0.006] }, // gusts: where the ripples are stronger for a while
];
const CALM = 0.5; // how much of the ripples a pond has
const POND = 11, LAKE = 20, OUT = 5; // m: up to this mean radius it is a pond, from that on a lake; how far a lake reaches past its ellipse

// Slopes along x and y in red and green, long soft patches in blue. Whole waves only, so it runs on into itself.
export function rippleTile() {
  let s = 86;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const waves = (n, lo, hi) => Array.from({ length: n }, () => {
    const a = rnd() * Math.PI * 2, k = lo + rnd() * (hi - lo), x = Math.round(Math.cos(a) * k), y = Math.round(Math.sin(a) * k);
    return { x: x || +!y, y, at: rnd() * Math.PI * 2 };
  });
  const fine = waves(26, 2.5, 9), soft = waves(9, 1, 3.4), sum = [0, 1, 2].map(() => new Float32Array(SIZE * SIZE));
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = y * SIZE + x, of = (w) => Math.sin(((w.x * x + w.y * y) / SIZE) * Math.PI * 2 + w.at);
    for (const w of fine) { const v = of(w), l = Math.hypot(w.x, w.y); sum[0][i] += (v * w.x) / l; sum[1][i] += (v * w.y) / l; }
    for (const w of soft) sum[2][i] += of(w);
  }
  const data = new Uint8Array(SIZE * SIZE * 4).fill(255);
  sum.forEach((a, c) => { const most = a.reduce((m, v) => Math.max(m, Math.abs(v)), 0); a.forEach((v, i) => { data[i * 4 + c] = Math.round(128 + (v / most) * 127); }); });
  return data;
}

let tile = null;
function rippleTexture() {
  if (tile) return tile;
  tile = new THREE.DataTexture(rippleTile(), SIZE, SIZE, THREE.RGBAFormat);
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  tile.magFilter = THREE.LinearFilter; tile.minFilter = THREE.LinearMipmapLinearFilter; // far away the tile is flat by itself
  tile.generateMipmaps = true; tile.anisotropy = 4; tile.needsUpdate = true;
  return tile;
}

// How lively the water is at a place, 0 (pond, flooded pit) to 1 (lake). Changes over OUT metres, never at once.
const ramp = (t) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };
export function livelyIn(terrain) {
  const lakes = [...(terrain?.basins || []), ...(terrain?.land?.lakes || [])]
    .map((w) => ({ ...w, big: ramp((Math.sqrt(w.rx * w.rz) - POND) / (LAKE - POND)) })).filter((w) => w.big > 0);
  return (x, z) => {
    let most = 0;
    for (const w of lakes) {
      const past = (Math.hypot((x - w.x) / w.rx, (z - w.z) / w.rz) - 1) * Math.min(w.rx, w.rz); // m past the shore
      if (past < 2 * OUT) most = Math.max(most, w.big * ramp(2 - past / OUT));
    }
    return most;
  };
}

export const drift = LAYERS.map(() => new THREE.Vector2());
export function tickRipples(dt) {
  LAYERS.forEach(({ go }, i) => { const d = drift[i]; d.set((((d.x + go[0] * dt) % 1) + 1) % 1, (((d.y + go[1] * dt) % 1) + 1) % 1); }); // whole tiles do not count
}

const num = (v) => v.toFixed(5);
const turned = ({ turn }) => `mat2(${num(Math.cos(turn))}, ${num(Math.sin(turn))}, ${num(-Math.sin(turn))}, ${num(Math.cos(turn))})`;
const look = (i) => `texture2D(ripples, ${turned(LAYERS[i])} * vOver.xz / ${num(LAYERS[i].wide)} + drift[${i}]).rgb * 2. - 1.`;
const back = (i, v) => `${v} * ${turned(LAYERS[i])}`; // a slope of the turned tile, in the world

const FRAGMENT = `
uniform sampler2D ripples; uniform vec2 drift[${LAYERS.length}];
in highp vec3 vOver; in float vLively; in float vTop;
float sheen; // how much of the sky lies on the water`;

const BEND = `{
  float away = length(vViewPosition), near = 1. - smoothstep(18., 75., away);
  vec3 gust = ${look(2)};
  float strong = mix(${num(CALM)}, 1., vLively) * (.8 + .6 * gust.b) * vTop;
  vec3 wide = ${look(0)}, fine = ${look(1)};
  vec2 lean = (${back(0, 'wide.xy')} * .26 + ${back(1, 'fine.xy')} * .22 * near) * strong * mix(.35, 1., near);
  if (vTop > .5) normal = normalize((viewMatrix * vec4(-lean.x, 1., -lean.y, 0.)).xyz);
  roughnessFactor = mix(.34, .2, near); // what is too small to be seen out there still scatters the sun
  diffuseColor.rgb *= 1. + (lean.x + lean.y) * .9 + gust.b * .12 * vTop;
  sheen = vTop * pow(1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.), 4.);
}`;

const SKY = `#ifdef USE_FOG
gl_FragColor = mix(gl_FragColor, vec4(fogColor, 1.), sheen * .5);
#endif`;

export function shaderOf(sh) {
  sh.uniforms.ripples = { value: rippleTexture() };
  sh.uniforms.drift = { value: drift };
  sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
out highp vec3 vOver; out float vLively; out float vTop;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
  vOver = position; vLively = uv.x; vTop = step(.5, normal.y); // chunks stand at the origin`);
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>${FRAGMENT}`)
    .replace('#include <normal_fragment_maps>', BEND)
    .replace('#include <fog_fragment>', `${SKY}\n#include <fog_fragment>`);
}

let mat = null;
export function waterMaterial() {
  if (mat) return mat;
  mat = new THREE.MeshStandardMaterial({ color: 0x3f6fae, transparent: true, opacity: 0.55, roughness: 0.2, metalness: 0, depthWrite: false });
  mat.onBeforeCompile = shaderOf;
  mat.customProgramCacheKey = () => 'water';
  return mat;
}
