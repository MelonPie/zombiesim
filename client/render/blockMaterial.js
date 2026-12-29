import * as THREE from 'three';
import { layerOf, reliefTexture, tileTexture } from './tiles.js';
import { RELIEF } from './relief.js';
import { PATTERN, WOOD_FROM } from './pieces.js';

// The material of all blocks: a MeshStandardMaterial whose colour comes from the layers of tiles.js by the
// place in the world. What the mesher (voxelworld.js) hands it per corner, the same for a whole face but
// for the distances:
//   lay   bottom layer and up to two over it, -1 for none; the fourth is 1 where a kerb stands (slabMesh.js):
//         no edge frays there, and a tuft of grass grows here and there at its foot
//   edge  how deep the corner lies inside those two, in metres (shared/covers.js)
//   (the normal decides from which side the picture is laid on: a slope of the smooth ground lies between two)
//   mark  distance across and along the middle line of a road marking, half its width (0: none) and length
const is = (l, ...names) => names.map((n) => `${l} == ${layerOf(n)}.`).join(' || ');

const num = (v) => (Number.isInteger(v) ? `${v}.` : `${v}`);

// How strong the relief is, and tones and stains. Alex chose these from pictures (#81).
const DEEP = 0.55, VARY = 0.6;

const VERTEX = `
in vec4 lay; in vec2 edge; in vec4 mark;
flat out vec4 vLay; out highp vec2 vEdge; out highp vec4 vMark; out highp vec3 vAt; out vec3 vFace;`;

const FRAGMENT = `
precision highp sampler2DArray;
uniform sampler2DArray tiles;
flat in vec4 vLay; in highp vec2 vEdge; in highp vec4 vMark; in highp vec3 vAt; in vec3 vFace;
highp float hash2(highp vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
highp float soft(highp vec2 p) { // noise from 0 to 1, a hill or a hollow per unit
  highp vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}
#ifdef RELIEF
uniform sampler2DArray bumps; // relief.js: slope in red and green, joints in blue
float crisp; // 1 near by, 0 where the relief is finer than the pixels and would only flicker
vec3 bump;   // what layer() found: the slope along both axes of the picture, and 1 if it has a relief at all
vec4 slope;  // the same of look(), in the world
vec4 lean;   // and of all layers of this pixel
float bumpOf(float l) { return ${RELIEF.map((n, i) => `l == ${layerOf(n)}. ? ${i}. : `).join('')}-1.; }
vec2 slopeOf(vec2 rg) { return (rg * 255. - 128.) * ${num(DEEP / 60)}; }
#endif
const float FROM[14] = float[14](${WOOD_FROM.map(num).join(', ')});
// Which board, brick or slab this is (pieces.js). For wood it moves p onto some board of the photo, or the same
// ones came again every 2 m.
highp vec2 piece(float l, inout highp vec2 p) {
  highp float r;
  if (${is('l', 'wood')}) {
    r = floor(p.y * ${num(PATTERN.wood.rows)}); int k = int(mod(r, 14.));
    highp vec2 id = vec2(floor((p.x - FROM[k]) / ${num(PATTERN.wood.wide)}), r);
    int to = int(min(hash2(id * .37 + 3.1) * 14., 13.));
    p += vec2(FROM[to] - FROM[k] + floor(hash2(id * .71 + 9.) * 3.) * ${num(PATTERN.wood.wide)}, float(to - k) / ${num(PATTERN.wood.rows)});
    return id;
  }
  if (${is('l', 'brick')}) { r = floor(p.y * ${num(PATTERN.brick.rows)}); return vec2(floor(p.x / ${num(PATTERN.brick.wide)} - mod(r, 2.) * .5), r); }
  r = floor(p.y * ${num(PATTERN.paving.rows)}); return vec2(floor(p.x / ${num(PATTERN.paving.wide)} - mod(r, 2.) * .5), r);
}
// textureGrad throughout: inside of a branch there are no derivatives, and where p has moved they would be wrong
vec3 layer(float l, highp vec2 p, highp vec2 dx, highp vec2 dy, float big) {
  highp vec2 at = p, id = vec2(0.);
  bool pieces = ${is('l', 'wood', 'brick', 'paving')}, rock = ${is('l', 'rock')}, concrete = ${is('l', 'concrete')};
  if (pieces) id = piece(l, at);
  vec3 c = textureGrad(tiles, vec3(at / 2., l), dx / 2., dy / 2.).rgb;
#ifdef RELIEF
  float b = bumpOf(l);
  bump = vec3(0., 0., b < 0. ? 0. : 1.);
  if (b >= 0. && crisp > 0.) {
    vec3 t = textureGrad(bumps, vec3(at / 2., b), dx / 2., dy / 2.).rgb;
    bump.xy = slopeOf(t.rg);
    c *= 1. - ${num(DEEP / 2)} * crisp * (1. - t.b); // a joint is darker
  }
#endif
  bool asphalt = ${is('l', 'asphalt')}, turned = ${is('l', 'grass', 'earth', 'asphalt', 'gravel', 'rock', 'mud')};
  if (turned || concrete) { // no pattern in it: a second, larger look in patches hides the repeat. That of concrete is not turned, its streaks lie level
    float k = turned ? smoothstep(.35, .65, soft(p * .55 + 7.)) : smoothstep(.42, .58, soft(p * .6 + 21.) * .7 + soft(p * 3.1) * .3);
    mat2 turn = turned ? mat2(.8, .6, -.6, .8) : mat2(1.), r = turn * (turned ? .365 : .31);
    if (k > 0.) {
      highp vec2 q = r * p + (turned ? .37 : .43);
      c = mix(c, textureGrad(tiles, vec3(q, l), r * dx, r * dy).rgb, k);
#ifdef RELIEF
      if (rock && crisp > 0.) bump.xy = mix(bump.xy, slopeOf(textureGrad(bumps, vec3(q, b), r * dx, r * dy).rg) * turn, k); // turned back
#endif
    }
  }
  if (asphalt || concrete) { // cracks, on concrete rare and faint
    float n = soft(p * (asphalt ? .13 : .23) + 3.), k = asphalt ? smoothstep(.3, .5, n) : smoothstep(.62, .72, n) * .55 * soft(p * 2.3), wide = asphalt ? 7. : 5.;
    if (k > 0.) c *= 1. - k * (1. - textureGrad(tiles, vec3(p / wide, ${layerOf('cracks')}.), dx / wide, dy / wide).r);
  }
  if (pieces) { // a tone for each, a little warmer or colder; one in seven is older and darker
    float some = ${num(VARY)} * (${is('l', 'paving')} ? .6 : 1.), rows = ${is('l', 'wood')} ? ${num(PATTERN.wood.rows)} : ${is('l', 'brick')} ? ${num(PATTERN.brick.rows)} : ${num(PATTERN.paving.rows)};
    float seen = 1. - smoothstep(.25, 1., max(length(dx), length(dy)) * rows); // finer than the pixels it would flicker
    float tone = (hash2(id * .53 + 17.) - .5) * .34 - step(.86, hash2(id * .83 + 2.)) * .2;
    c *= 1. + some * mix(-.028, tone, seen);
    c *= 1. + some * seen * (hash2(id * .29 + 5.) - .5) * vec3(.10, 0., -.14);
  }
  if (pieces || rock || concrete) c *= 1. - ${num(VARY * 0.32)} * smoothstep(.52, .8, soft(p * .45 + 40.) * .7 + soft(p * 1.9 + 11.) * .3); // stains
  return c * (${is('l', 'brick', 'wood')} ? mix(.93, 1.07, big) : mix(.82, 1.16, big));
}
// The same on any face: laid on from the side it looks at, on a slope from the two it lies between. Which one hardly
// counts any more is left out, or each pixel of the ground would cost three times as much.
highp vec3 atX, atY; // how the place changes from pixel to pixel
vec3 side;           // how much each of the three sides counts, 1 in all
float bigAt(highp vec2 p) { return soft(p * .21) * .65 + soft(p * .7 + 9.) * .35; }
void sides(vec3 n) {
  vec3 a = abs(normalize(n));
  float hi = max(a.x, max(a.y, a.z)), lo = min(a.x, min(a.y, a.z));
  vec3 most = step(vec3(hi), a);
  most /= most.x + most.y + most.z;
  side = mix(max(a - lo, 0.), most, smoothstep(.7, .8, hi));
  side /= side.x + side.y + side.z;
}
vec3 look(float l) {
  vec3 c = vec3(0.);
#ifdef RELIEF
  slope = vec4(0.);
#endif
  if (side.y > 0.) {
    c += side.y * layer(l, vAt.xz, atX.xz, atY.xz, bigAt(vAt.xz));
#ifdef RELIEF
    slope += side.y * vec4(bump.x, 0., bump.y, bump.z);
#endif
  }
  if (side.x > 0.) {
    c += side.x * layer(l, vAt.zy, atX.zy, atY.zy, bigAt(vAt.zy));
#ifdef RELIEF
    slope += side.x * vec4(0., bump.y, bump.x, bump.z);
#endif
  }
  if (side.z > 0.) {
    c += side.z * layer(l, vAt.xy, atX.xy, atY.xy, bigAt(vAt.xy));
#ifdef RELIEF
    slope += side.z * vec4(bump.xy, 0., bump.z);
#endif
  }
  return c;
}
// layer l over what is there, a of it: colour and relief with the same weight, or a slab went on under the road
void cover(inout vec3 c, float l, float a, float shade) {
  c = mix(c, look(l) * shade, a);
#ifdef RELIEF
  lean = mix(lean, slope, a);
#endif
}
// hard things keep a crisp edge, what grows or rolls about does not
bool loose(float l) { return ${is('l', 'grass', 'earth', 'gravel', 'soil', 'mud')}; }
// how much of the pixel is inside, by the depth and how much that changes from pixel to pixel
float inside(highp float d, highp float w) { return smoothstep(-w, w, d); }`;

const TUFT = { wide: '.12', from: '.68', full: '.8', often: '1.7' }; // metres into the road; where they begin in the noise, and are full
const COLOUR = `{
  atX = dFdx(vAt); atY = dFdy(vAt); sides(vFace);
  highp vec2 vPlace = vAt.xz, we = max(fwidth(vEdge), vec2(1e-4)), wm = max(fwidth(vMark.xy), vec2(1e-4));
  float px = max(length(atX.xz), length(atY.xz)), under = vLay.x;
  vec3 c = vec3(0.);
#ifdef RELIEF
  lean = vec4(0.);
  crisp = 1. - smoothstep(.008, .04, max(length(atX), length(atY)));
#endif
  float a1 = 0., a2 = 0.;
  if (vLay.y >= 0.) {
    // frayed by a hand's width, less where that is finer than the pixels and would only flicker
    float fray = vLay.w > .5 ? .015 : (soft(vPlace * 7.) - .5) * .22 * (1. - smoothstep(.07, .2, px)) + (soft(vPlace * 23.) - .5) * .12 * (1. - smoothstep(.02, .06, px));
    bool kerb = vLay.w > .5; // then the road reaches a little under the stone, or a line of light stands at its foot
    a1 = inside(vEdge.x + (kerb || loose(under) || loose(vLay.y) ? fray : 0.), we.x);
    if (a1 > .5) under = vLay.y;
    if (vLay.z >= 0.) a2 = inside(vEdge.y + (kerb || loose(under) || loose(vLay.z) ? fray : 0.), we.y);
  }
  if (a1 < 1. && a2 < 1.) cover(c, vLay.x, 1., 1.);
  if (a1 > 0. && a2 < 1.) cover(c, vLay.y, a1, 1.);
  if (a2 > 0.) cover(c, vLay.z, a2, 1.);
  if (vLay.w > .5) {
    // about one metre in five, in no rhythm: a hill of the noise is a tuft, the higher the wider
    float d = ${is('vLay.y', 'asphalt')} ? vEdge.x : ${is('vLay.z', 'asphalt')} ? vEdge.y : -1.;
    float wide = ${TUFT.wide} * smoothstep(${TUFT.from}, ${TUFT.full}, soft(vPlace * ${TUFT.often} + 31.)) * (.45 + 1.1 * soft(vPlace * 19.));
    if (d > 0. && wide > 0.) cover(c, ${layerOf('grass')}., 1. - smoothstep(-px, px, d - wide), .85);
  }
  if (vMark.z > 0.) {
    // far away it is narrower than a pixel and covers only part of it
    float a = inside(vMark.z - abs(vMark.x), wm.x) * inside(vMark.w - abs(vMark.y), wm.y) * min(1., 2. * vMark.z / wm.x);
    if (a > 0.) cover(c, ${layerOf('line')}., a, 1.);
  }
  diffuseColor.rgb *= c;
}`;

// The slope is that of the height over the face: without its part along the normal it is taken off the normal.
const BEND = `
#ifdef RELIEF
if (crisp > 0. && lean.w > 0.) {
  vec3 n = normalize(vFace), g = lean.xyz * crisp;
  normal = normalize((viewMatrix * vec4(n - g + n * dot(g, n), 0.)).xyz);
}
#endif`;
// A bent normal may face a light that the wall itself turns its back on: joints glowed on the dark side.
const BEHIND = `
#ifdef RELIEF
directLight.color *= mix( 1., smoothstep( 0., .08, dot( nonPerturbedNormal, directLight.direction ) ), lean.w * crisp );
#endif
`;
// Even at the roughness of 1 a wall seen along its face had a sheen.
const DULL = `
material.specularColor = vec3( 0. ); material.specularF90 = 0.;`;

// Puts all of it into the shader of a MeshStandardMaterial (test/blockShader.test.js).
export function shaderOf(sh) {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>${VERTEX}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
  vLay = lay; vEdge = edge; vMark = mark;
  vAt = position; vFace = normal; // chunks stand at the origin`);
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>${FRAGMENT}`)
    .replace('#include <map_fragment>', COLOUR)
    .replace('#include <normal_fragment_maps>', BEND)
    .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>${DULL}`)
    .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replaceAll('RE_Direct( directLight,', `${BEHIND}RE_Direct( directLight,`));
}

const made = [];
let relief = true; // pages without the setting have it
const bend = (mat) => { if (relief) mat.defines.RELIEF = ''; else delete mat.defines.RELIEF; };
// With shadows on Full only: without the define the lookup is not in the program at all. Compiles the blocks
// again, so for the setting alone and never from frame to frame.
export function setBlockRelief(on) {
  if (on === relief) return;
  relief = on;
  for (const mat of made) { bend(mat); mat.needsUpdate = true; }
}

export function blockMaterial(params) {
  const mat = new THREE.MeshStandardMaterial(params);
  made.push(mat); // two for the whole page (voxelworld.js)
  bend(mat);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tiles = { value: tileTexture() };
    sh.uniforms.bumps = { value: reliefTexture() };
    shaderOf(sh);
  };
  mat.customProgramCacheKey = () => 'blocks'; // three adds the defines by itself
  return mat;
}
