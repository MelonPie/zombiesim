// The real StoryUI and sounds without a browser, on a loudspeaker that works out how loud what is
// playing comes out. Import this before anything of the client. How a sound sounds is not in here.
import { register } from 'node:module';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => s.endsWith('/publicUrl.js')
  ? { url: 'data:text/javascript,export const publicUrl = (p) => p;', shortCircuit: true }
  : next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);

const classes = () => { const on = new Set(); return { add: (c) => on.add(c), remove: (c) => on.delete(c), toggle: (c, yes = !on.has(c)) => { if (yes) on.add(c); else on.delete(c); }, contains: (c) => on.has(c) }; };
const node = () => {
  const n = { style: {}, classList: classes(), children: [], append(...e) { n.children.push(...e); }, appendChild(e) { n.children.push(e); return e; }, replaceChildren(...e) { n.children = e; }, addEventListener() {} };
  Object.defineProperty(n, 'className', { set(v) { for (const c of v.split(' ')) n.classList.add(c); } });
  return n;
};
globalThis.document = { createElement: node, createTextNode: (t) => t, getElementById: (id) => (id === 'uiroot' ? node() : null) };
globalThis.requestAnimationFrame = () => {};
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.fetch = async () => ({ ok: false });

// A value that was told what to be and when. Slides count as done at once.
class Param {
  constructor(v = 0) { this.value = v; this.plan = []; }
  cancelScheduledValues(t) { this.plan = this.plan.filter((p) => p[1] < t); }
  setValueAtTime(v, t) { this.plan.push([v, t]); }
  setTargetAtTime(v, t) { this.plan.push([v, t]); }
  linearRampToValueAtTime(v, t) { this.plan.push([v, t]); }
  exponentialRampToValueAtTime(v, t) { this.plan.push([v, t]); }
  at(t) { return this.plan.filter((p) => p[1] <= t).at(-1)?.[0] ?? this.value; }
}

export const speaker = {
  now: 0, sources: [],
  playing(t = speaker.now) { return speaker.sources.filter((s) => s.from <= t && t < s.to); },
  get running() { return speaker.playing().length; },
  // what comes out: every source, by every way to the loudspeaker, times the volumes on that way
  loud(after = 0) {
    const t = speaker.now + after;
    const out = (n, seen) => (n.end ? 1 : seen.includes(n) ? 0 : (n.gain ? n.gain.at(t) : 1) * n.to_.reduce((sum, m) => sum + out(m, [...seen, n]), 0));
    return speaker.playing(t).reduce((sum, s) => sum + out(s, []), 0);
  },
  // the same for each ear, [left, right], with the panners on the way as the browser does them for mono
  ears(after = 0) {
    const t = speaker.now + after, both = [0, 0];
    const walk = (n, l, r) => {
      if (n.end) { both[0] += l; both[1] += r; return; }
      const g = n.gain ? n.gain.at(t) : 1, x = n.pan ? (n.pan.at(t) + 1) * Math.PI / 4 : null;
      for (const m of n.to_) walk(m, l * g * (x === null ? 1 : Math.cos(x)), r * g * (x === null ? 1 : Math.sin(x)));
    };
    for (const s of speaker.playing(t)) walk(s, 1, 1);
    return both;
  },
};
const part = (more = {}) => { const n = { to_: [], connect(x) { if (!(x instanceof Param)) n.to_.push(x); return x; }, disconnect() { n.to_ = []; }, ...more }; return n; };
const source = (more) => {
  const s = part({ from: Infinity, to: Infinity, start(t = speaker.now) { s.from = t; }, stop(t = speaker.now) { s.to = t; }, ...more });
  speaker.sources.push(s); return s;
};
globalThis.window = { AudioContext: class {
  constructor() { this.state = 'running'; this.sampleRate = 8000; this.destination = { end: true }; }
  get currentTime() { return speaker.now; }
  createOscillator() { return source({ frequency: new Param(440), detune: new Param() }); }
  createBufferSource() { return source({ playbackRate: new Param(1) }); }
  createBuffer(_, n) { const data = new Float32Array(n); return { getChannelData: () => data }; }
  createBiquadFilter() { return part({ frequency: new Param(350), Q: new Param(1) }); }
  createDelay() { return part({ delayTime: new Param() }); }
  createGain() { return part({ gain: new Param(1) }); }
  createStereoPanner() { return part({ pan: new Param(0) }); }
  createMediaElementSource(el) { return source({ el, from: speaker.now }); }
} };

const { StoryUI } = await import('../client/story/ui.js');

// The page with a body at `me`: at() walks somewhere, frame() draws a picture; both say how loud it is.
export function story(home, hooks = {}) {
  const scene = { children: [], add(...o) { scene.children.push(...o); return scene; }, remove() {} };
  const s = { me: { ...home } };
  s.ui = new StoryUI({ send() {} }, scene, null, { grab() {}, release() {}, setDay() {}, me: () => s.me, ...hooks });
  s.ui.view = {};
  s.frame = (dt = 0.016) => { speaker.now += dt; s.ui._frame(speaker.now * 1000); return speaker.loud(); };
  s.at = (away, up = 0) => { s.me = { x: home.x + away, y: home.y + up, z: home.z }; return s.frame(); };
  return s;
}
