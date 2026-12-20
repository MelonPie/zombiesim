// Controller for the /pathdebug page: runs a scripted zombie (or six, in the
// funnel) against the scenario course over and over, restores the course
// between runs, and publishes per-tick telemetry (paths, stuck time, A* stats)
// so the client can draw overlays and record runs.

import { DOOR } from '../shared/constants.js';
import { courseWallStructures } from '../shared/worldgen.js';
import { spawnZombie } from './Zombie.js';
import { makeHuman } from './Survivor.js';
import { pathStats } from './path.js';
import { dist2 } from './combat.js';

const RUN_TIMEOUT = 120; // s before a run is declared failed
const RUN_PAUSE = 2; // s between runs
const GOAL_RADIUS2 = 2 * 2; // a zombie this close to the goal has solved it

export class PathDebugController {
  constructor(world) {
    this.world = world;
    this.course = world.layout.course;
    this.scenario = world.layout.scenario;
    this.runs = 0;
    this.last = null; // result of the previous run
    this.state = 'pause';
    this.pause = 0.5; // brief beat before the first run
    this._resetCounters();

    // Course extent, so the page can frame its camera on it: the courses are
    // neither the same size nor all centred on the origin.
    const pts = [this.course.spawn, this.course.goal, ...(this.course.walls || [])];
    for (const b of Object.values(world.buildings)) {
      pts.push({ x: b.pos.x - b.size.w / 2, z: b.pos.z - b.size.d / 2 });
      pts.push({ x: b.pos.x + b.size.w / 2, z: b.pos.z + b.size.d / 2 });
    }
    this.bounds = {
      x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)),
      z0: Math.min(...pts.map((p) => p.z)), z1: Math.max(...pts.map((p) => p.z)),
    };

    // the unkillable, motionless target the zombies hunt
    this.dummy = makeHuman(world, {
      x: this.course.goal.x, z: this.course.goal.z,
      faction: true, hp: 1e9, name: 'Ziel',
    });
    this.dummy.maxHp = 1e9;
    this.dummy.frozen = true;
  }

  _resetCounters() {
    this._bites = 0;
    this._stuck = 0;
    this._statsBase = { ...pathStats };
  }

  // Restore the course to pristine: full walls, closed unbroken doors, no
  // voxel damage — every run starts from the same world state.
  _restoreCourse() {
    const w = this.world;
    for (const s of courseWallStructures(this.course)) w.structures.set(s.id, s);
    for (const d of w.doors.values()) {
      d.hp = DOOR.HP;
      d.broken = false;
      d.open = false;
    }
    w.destroyed.clear(); // in place — vctx holds the Set by reference
    for (const k of this.course.holes || []) w.destroyed.add(k); // authored holes stay
    w.voxHealth.clear();
    w.dirty = true;
  }

  _startRun() {
    const w = this.world;
    this._restoreCourse();
    for (const z of [...w.zombies.keys()]) w.zombies.delete(z);
    const n = this.course.zombies || 1;
    for (let i = 0; i < n; i++) {
      const z = spawnZombie(w, null, this.course.spawn.x + (i - (n - 1) / 2) * 2, this.course.spawn.z);
      z.relentless = true;
      w.groundEntity(z);
    }
    this._resetCounters();
    this.runStart = w.time;
    this.state = 'running';
  }

  _finishRun(outcome) {
    const w = this.world;
    this.runs++;
    this.last = {
      scenario: this.scenario,
      outcome, // 'solved' | 'timeout'
      timeMs: Math.round((w.time - this.runStart) * 1000),
      bites: this._bites,
      stuckSeconds: +this._stuck.toFixed(1),
      searches: pathStats.searches - this._statsBase.searches,
      expansions: pathStats.expansions - this._statsBase.expansions,
    };
    for (const z of [...w.zombies.keys()]) w.zombies.delete(z);
    this.state = 'pause';
    this.pause = RUN_PAUSE;
  }

  handle(h, msg) {
    if (msg.action === 'reset') this._finishRun('reset');
  }

  tick(dt) {
    const w = this.world;
    this.dummy.hp = 1e9; // zombies gnaw on it — never let it die

    if (this.state === 'pause') {
      this.pause -= dt;
      if (this.pause <= 0) this._startRun();
      return;
    }

    for (const e of w.events) if (e.kind === 'dig') this._bites++;
    for (const z of w.zombies.values()) if ((z.stuckTime || 0) > 0.2) this._stuck += dt;

    const t = w.time - this.runStart;
    const allArrived = w.zombies.size > 0 &&
      [...w.zombies.values()].every((z) => dist2(z.x, z.z, this.course.goal.x, this.course.goal.z) < GOAL_RADIUS2);
    if (allArrived) this._finishRun('solved');
    else if (t > RUN_TIMEOUT) this._finishRun('timeout');
  }

  // The per-tick S2C.PATHDEBUG payload.
  telemetry() {
    const w = this.world;
    const zombies = [];
    for (const z of w.zombies.values()) {
      zombies.push({
        id: z.id,
        x: +z.x.toFixed(2), z: +z.z.toFixed(2),
        stuck: +(z.stuckTime || 0).toFixed(2),
        crawl: z.crawl ? 1 : 0,
        path: (z.path || []).map((wp) => [+wp.x.toFixed(2), +wp.z.toFixed(2), wp.chew ? 1 : 0, wp.crawl ? 1 : 0]),
      });
    }
    return {
      run: {
        scenario: this.scenario,
        state: this.state,
        t: this.state === 'running' ? +(w.time - this.runStart).toFixed(1) : 0,
        runs: this.runs,
        last: this.last,
        bites: this._bites,
        stuckSeconds: +this._stuck.toFixed(1),
        searches: pathStats.searches - this._statsBase.searches,
        expansions: pathStats.expansions - this._statsBase.expansions,
      },
      zombies,
      goal: this.course.goal,
      spawn: this.course.spawn,
      bounds: this.bounds,
    };
  }
}
