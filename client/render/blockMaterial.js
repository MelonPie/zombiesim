import * as THREE from 'three';
import { layerOf, tileTexture } from './tiles.js';

// The material of all blocks: a MeshStandardMaterial whose colour comes from the layers of tiles.js by the
// place in the world. What the mesher (voxelworld.js) hands it per corner, the same for a whole face but
// for the distances:
//   lay   bottom layer and up to two over it, -1 for none; the fourth is 1 where a kerb stands (slabMesh.js):
//         no edge frays there, and a tuft of grass grows here and there at its foot
//   edge  how deep the corner lies inside those two, in metres (shared/covers.js)
//   (the normal decides from which side the picture is laid on: a slope of the smooth ground lies between two)
//   mark  distance across and along the middle line of a road marking, half its width (0: none) and length
const is = (l, ...names) => names.map((n) => `${l} == ${layerOf(n)}.`).join(' || ');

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
// textureGrad throughout: inside of a branch there are no derivatives
vec3 layer(float l, highp vec2 p, highp vec2 dx, highp vec2 dy, float big) {
  vec3 c = textureGrad(tiles, vec3(p / 2., l), dx / 2., dy / 2.).rgb;
  if (${is('l', 'grass', 'earth', 'asphalt', 'gravel', 'rock', 'mud')}) { // no pattern in it: a second look, turned and scaled, hides the repeat
    float k = smoothstep(.35, .65, soft(p * .55 + 7.));
    mat2 r = mat2(.8, .6, -.6, .8) * .365;
    if (k > 0.) c = mix(c, textureGrad(tiles, vec3(r * p + .37, l), r * dx, r * dy).rgb, k);
  }
  if (${is('l', 'asphalt', 'concrete')}) {
    float k = smoothstep(.3, .5, soft(p * .13 + 3.));
    if (k > 0.) c *= mix(1., textureGrad(tiles, vec3(p / 7., ${layerOf('cracks')}.), dx / 7., dy / 7.).r, k);
  }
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
  if (side.y > 0.) c += side.y * layer(l, vAt.xz, atX.xz, atY.xz, bigAt(vAt.xz));
  if (side.x > 0.) c += side.x * layer(l, vAt.zy, atX.zy, atY.zy, bigAt(vAt.zy));
  if (side.z > 0.) c += side.z * layer(l, vAt.xy, atX.xy, atY.xy, bigAt(vAt.xy));
  return c;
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
  float a1 = 0., a2 = 0.;
  if (vLay.y >= 0.) {
    // frayed by a hand's width, less where that is finer than the pixels and would only flicker
    float fray = vLay.w > .5 ? .015 : (soft(vPlace * 7.) - .5) * .22 * (1. - smoothstep(.07, .2, px)) + (soft(vPlace * 23.) - .5) * .12 * (1. - smoothstep(.02, .06, px));
    bool kerb = vLay.w > .5; // then the road reaches a little under the stone, or a line of light stands at its foot
    a1 = inside(vEdge.x + (kerb || loose(under) || loose(vLay.y) ? fray : 0.), we.x);
    if (a1 > .5) under = vLay.y;
    if (vLay.z >= 0.) a2 = inside(vEdge.y + (kerb || loose(under) || loose(vLay.z) ? fray : 0.), we.y);
  }
  if (a1 < 1. && a2 < 1.) c = look(vLay.x);
  if (a1 > 0. && a2 < 1.) c = mix(c, look(vLay.y), a1);
  if (a2 > 0.) c = mix(c, look(vLay.z), a2);
  if (vLay.w > .5) {
    // about one metre in five, in no rhythm: a hill of the noise is a tuft, the higher the wider
    float d = ${is('vLay.y', 'asphalt')} ? vEdge.x : ${is('vLay.z', 'asphalt')} ? vEdge.y : -1.;
    float wide = ${TUFT.wide} * smoothstep(${TUFT.from}, ${TUFT.full}, soft(vPlace * ${TUFT.often} + 31.)) * (.45 + 1.1 * soft(vPlace * 19.));
    if (d > 0. && wide > 0.) c = mix(look(${layerOf('grass')}.) * .85, c, smoothstep(-px, px, d - wide));
  }
  if (vMark.z > 0.) {
    // far away it is narrower than a pixel and covers only part of it
    float a = inside(vMark.z - abs(vMark.x), wm.x) * inside(vMark.w - abs(vMark.y), wm.y) * min(1., 2. * vMark.z / wm.x);
    if (a > 0.) c = mix(c, look(${layerOf('line')}.), a);
  }
  diffuseColor.rgb *= c;
}`;

export function blockMaterial(params) {
  const mat = new THREE.MeshStandardMaterial(params);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tiles = { value: tileTexture() };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>${VERTEX}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  vLay = lay; vEdge = edge; vMark = mark;
  vAt = position; vFace = normal; // chunks stand at the origin`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>${FRAGMENT}`).replace('#include <map_fragment>', COLOUR);
  };
  mat.customProgramCacheKey = () => 'blocks';
  return mat;
}
