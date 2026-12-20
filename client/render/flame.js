import * as THREE from 'three';

// A burning torch flame: one camera-facing quad with a small noise shader. Every
// flame shares the material (and so the program and the clock), which keeps a
// yard full of torches at one tiny draw each and no per-flame work per frame.

const time = { value: 0 };
export function tickFlames(dt) { time.value = (time.value + dt) % 1000; }

const material = new THREE.ShaderMaterial({
  uniforms: { time },
  transparent: true,
  depthWrite: false, // or it would cut holes into the water drawn after it
  side: THREE.DoubleSide,
  // premultiplied: bright enough to read in daylight, glowing at night
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  vertexShader: /* glsl */`
    varying vec2 vUv;
    varying float vSeed;
    void main() {
      vUv = uv;
      vec4 c = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      float s = length(modelMatrix[0].xyz);
      // whole metres only: a torch in the hand moves, its flame must not jump
      vSeed = fract(dot(floor(c.xz), vec2(0.371, 0.713))) * 10.0;
      vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
      vec3 p = c.xyz + right * position.x * s + vec3(0.0, position.y * s, 0.0);
      gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform float time;
    varying vec2 vUv;
    varying float vSeed;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    void main() {
      float y = vUv.y, t = time + vSeed;
      float n = noise(vec2(vUv.x * 3.0, y * 3.0 - t * 3.2)) * 0.65 + noise(vec2(vUv.x * 7.0, y * 6.0 - t * 5.0)) * 0.35;
      float tip = 0.72 + 0.28 * noise(vec2(t * 2.3, 1.7));      // the height flickers
      float x = clamp(y / tip, 0.001, 0.999);
      float width = 0.02 + 0.27 * pow(sin(3.14159 * pow(x, 0.55)), 0.9); // a belly low down, drawn out to a tip
      float d = abs(vUv.x - 0.5 + (n - 0.5) * 0.42 * y);        // the edges lick sideways
      float a = smoothstep(0.0, 0.08, y) * (1.0 - smoothstep(width * 0.35, width, d)) * (1.0 - smoothstep(tip - 0.25, tip, y + (n - 0.5) * 0.3));
      float heat = clamp(1.0 - d / max(width, 0.001), 0.0, 1.0) * (1.0 - y * 0.75);
      vec3 col = mix(vec3(0.85, 0.12, 0.01), vec3(1.0, 0.45, 0.06), smoothstep(0.05, 0.4, heat));
      col = mix(col, vec3(1.0, 0.86, 0.45), smoothstep(0.4, 0.85, heat));
      gl_FragColor = vec4(col * a * 1.25, a * 0.75);
      #include <colorspace_fragment>
    }`,
});

// `size` is the flame's height in metres; its foot sits at the object's origin.
export function makeFlame(size) {
  const geo = new THREE.PlaneGeometry(size * 0.75, size);
  geo.translate(0, size / 2, 0);
  const m = new THREE.Mesh(geo, material);
  m.name = 'flame';
  m.renderOrder = 4;
  m.userData.sharedMaterial = true; // cloning it would detach it from the clock
  return m;
}
