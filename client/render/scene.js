import * as THREE from 'three';
import { VIEWMODEL_LAYER } from './viewmodel.js';

// Builds the renderer, scene, lights and sky. Returns the core handles.
// The ground is voxel chunks streamed around the player (see voxelworld.js);
// fog must fully hide the chunk-radius edge (fog color == background color, so
// beyond fog.far the missing world blends seamlessly into the sky).
const FOG_COLOR = 0x9aa7b0; // overcast daytime horizon; fog + sky-dome bottom match this

// Day/night palette, lerped by sun elevation in the main loop (see main.js).
// Keeping the horizon/fog colors matched at each phase preserves the seamless
// chunk-edge dissolve.
export const DAYNIGHT = {
  // sky dome zenith (top) and horizon (bottom == fog) per key phase
  daySkyTop: 0x5b6b82, daySkyBottom: FOG_COLOR,
  duskSkyTop: 0x2c3550, duskSkyBottom: 0xd77a3a, // warm sunset band
  nightSkyTop: 0x070b14, nightSkyBottom: 0x0d1520,
  dayFog: FOG_COLOR, duskFog: 0xb5764a, nightFog: 0x0d1520,
  // key light (sun by day, moon by night)
  sunWarm: 0xffb066, sunNoon: 0xfff2dc, moon: 0x8095c0,
};

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // shadow maps are re-rendered only when the main loop flags needsUpdate (it
  // does so every 2nd-3rd frame) — halves the shadow-pass draw calls
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  // filmic tone mapping + sRGB for richer, less-washed-out color
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(FOG_COLOR, 32, 76);

  const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 1000);
  camera.position.set(0, 1.7, 0);

  // Gradient sky dome (deep blue-grey zenith → pale horizon that equals the fog
  // color, so the streamed-chunk edge dissolves into it). Rendered on the inside
  // of a big sphere with a vertex-driven gradient shader.
  scene.add(makeSkyDome());

  // Lighting — lights must also cover the viewmodel layer, or the weapon
  // renders black in the depth-cleared second pass (renderFrame in main.js).
  const hemi = new THREE.HemisphereLight(0xbcd0e0, 0x4a4438, 0.85);
  hemi.name = 'hemi';
  hemi.layers.enable(VIEWMODEL_LAYER);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2dc, 1.4);
  sun.name = 'sun';
  sun.layers.enable(VIEWMODEL_LAYER);
  sun.position.set(80, 120, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 250;
  sun.shadow.bias = -0.0004;
  // Frustum tightened to roughly the streamed-chunk radius (~56-80 m) so the
  // shadow map isn't wasted on far-off empty space — it follows the player each
  // frame (main.js), so it only needs to cover what's visible around them.
  const s = 70;
  sun.shadow.camera.left = -s;
  sun.shadow.camera.right = s;
  sun.shadow.camera.top = s;
  sun.shadow.camera.bottom = -s;
  scene.add(sun);
  // The target must be in the scene for the light to be re-aimed at the player.
  scene.add(sun.target);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  return { renderer, scene, camera, sun, hemi };
}

// A large inward-facing sphere: top→bottom gradient + drifting fbm clouds + a
// sun/moon disc. Not affected by fog (fog only touches the scene geometry
// between it and the camera); its bottom color matches FOG_COLOR so the horizon
// reads as continuous. `sunDir` is the SAME vector that positions the shadow
// light (main.js updateDayNight), so the visible disc always matches the ground
// shadows. At night the key light mirrors to the moon — same disc, cool + dim.
function makeSkyDome() {
  const top = new THREE.Color(0x5b6b82);
  const bottom = new THREE.Color(FOG_COLOR);
  const geo = new THREE.SphereGeometry(500, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: top },
      bottomColor: { value: bottom },
      offset: { value: 0.05 },
      exponent: { value: 0.9 },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunColor: { value: new THREE.Color(0xfff2dc) },
      dayF: { value: 1 }, // 0 night .. 1 day
      time: { value: 0 },
    },
    vertexShader: `
      varying vec3 vDir; // object space == direction from the camera (dome follows it)
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      uniform float offset;
      uniform float exponent;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float dayF;
      uniform float time;
      varying vec3 vDir;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) { v += a * vnoise(p); p *= 2.03; a *= 0.5; }
        return v;
      }

      void main() {
        vec3 dir = normalize(vDir);
        float t = max(pow(max(dir.y + offset, 0.0), exponent), 0.0);
        vec3 col = mix(bottomColor, topColor, t);

        // sun (day) / moon (night) disc + glow along the shadow-light direction
        float d = max(dot(dir, sunDir), 0.0);
        float disc = smoothstep(0.9995, 0.9999, d);
        float glow = pow(d, 300.0) * 0.5 + pow(d, 30.0) * 0.10;
        col += sunColor * (disc * mix(0.6, 1.7, dayF) + glow * mix(0.25, 1.0, dayF));

        // drifting clouds on a plane overhead (fade out toward the horizon);
        // drawn after the disc so clouds pass in front of the sun
        if (dir.y > 0.02) {
          vec2 uv = dir.xz / (dir.y + 0.35) * 1.4;
          uv += vec2(time * 0.010, time * 0.006);
          float cov = smoothstep(0.52, 0.74, fbm(uv));
          cov *= smoothstep(0.02, 0.16, dir.y);
          // white puffs by day, faintly lit silhouettes at night
          vec3 cloudCol = mix(vec3(0.10, 0.11, 0.15), vec3(1.0, 0.99, 0.96), dayF);
          col = mix(col, cloudCol, cov * mix(0.35, 0.8, dayF));
        }

        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const dome = new THREE.Mesh(geo, mat);
  dome.name = 'sky';
  return dome;
}
