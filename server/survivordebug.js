// Runs one scene of the /survivors test tab over and over in its own room: set up,
// play until the scene judges itself, show the result, start again.

import { SCENES } from './survivorScenes.js';

const SHOW_RESULT = 3; // s between runs
const SPEEDS = [1, 0.5, 0.25];

export class SurvivorSceneController {
  constructor(world, id) {
    this.world = world;
    this.id = id;
    this.scene = SCENES[id];
    this.passed = 0;
    this.failed = 0;
    this.last = null;
    this.speed = 1;
    this._start();
  }

  _start() {
    const w = this.world;
    for (const h of [...w.humans.values()]) if (!h.spectator) w.humans.delete(h.id);
    for (const m of [w.zombies, w.projectiles, w.droppedItems, w.searches, w.containerItems]) m.clear();
    for (const b of Object.values(w.buildings)) for (const c of b.containers) c.searched = false;
    for (const d of w.doors.values()) { d.open = false; d.broken = false; }
    w.dirty = true;
    this.c = {};
    this.t = 0;
    this.state = 'running';
    this.scene.setup(w, this.c);
  }

  handle(h, msg) {
    if (msg.action === 'restart') this._start();
    if (msg.action === 'speed' && SPEEDS.includes(msg.value)) this.speed = msg.value;
  }

  before(dt) { if (this.state === 'running') this.scene.step?.(this.world, this.c, dt); }

  after(dt) {
    this.t += dt;
    if (this.state === 'result') { if (this.t > SHOW_RESULT) this._start(); return; }
    const v = this.scene.judge(this.world, this.c, this.t) || (this.t > this.scene.limit ? 'fail: out of time' : null);
    if (!v) return;
    if (v === 'pass') this.passed++; else this.failed++;
    this.last = { pass: v === 'pass', why: v.replace(/^fail: /, ''), t: +this.t.toFixed(1) };
    this.state = 'result';
    this.t = 0;
  }

  telemetry() {
    const w = this.world, r = (n) => +n.toFixed(2);
    return {
      run: {
        scene: this.id, about: this.scene.about, limit: this.scene.limit, state: this.state, speed: this.speed,
        t: r(this.t), passed: this.passed, failed: this.failed, last: this.last,
      },
      people: [...w.humans.values()].filter((h) => !h.spectator && !h.dead).map((h) => ({
        id: h.id, name: h.username || h.name, you: !!h.controller, x: r(h.x), z: r(h.z), hp: Math.round(h.hp), maxHp: h.maxHp,
        mind: h.mind || 'idle', order: h.order?.type || null, helping: h.helping || null,
        foe: w.zombies.has(h.foe) ? h.foe : null, call: h.callUntil > w.time,
        reload: !!h.reload, path: (h.nav?.path || []).slice(0, 60).map((p) => [r(p.x), r(p.z)]),
      })),
    };
  }
}
