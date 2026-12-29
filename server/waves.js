// Horde-mode wave controller: classic wave-survival pacing on top of a World.
// intermission (countdown) -> active (trickle-spawn a wave from the spawn ring,
// fight until every zombie is dead) -> reward -> next intermission. A team wipe
// ends the run (gameover) and asks the host to reset the room.
//
// The zombies themselves are ordinary shared zombies (see Zombie.js) with the
// `relentless` flag set so they hunt players across the whole arena instead of
// using the short AGGRO_RANGE.

import { HORDE } from '../shared/constants.js';
import { spawnZombie } from './Zombie.js';

export class WaveController {
  // hooks (provided by the host/index.js):
  //   respawn(connId) — give a downed client a fresh body (start of each wave)
  //   reset()         — rebuild the whole room after a game over
  constructor(world, room, hooks = {}) {
    this.world = world;
    this.room = room;
    this.hooks = hooks;
    this.brain = hooks.brain || null; // organized horde (HordeBrain), optional
    this.wave = 0;
    this.state = 'intermission'; // 'intermission' | 'active' | 'gameover'
    this.timer = HORDE.FIRST_INTERMISSION;
    this.toSpawn = 0;
    this.spawnTimer = 0;
  }

  countForWave(wave, players) {
    const raw = (HORDE.BASE + (wave - 1) * HORDE.PER_WAVE) *
      (1 + HORDE.PER_PLAYER * Math.max(0, players - 1));
    return Math.min(Math.round(raw), HORDE.MAX_TOTAL);
  }

  _anyPlayerAlive() {
    for (const h of this.world.humans.values()) {
      if (h.controller && !h.arriving && !h.dead && h.hp > 0) return true;
    }
    return false;
  }

  // Downed clients come back as soon as the arena is quiet, so they get the
  // whole intermission to prepare instead of spawning into the next wave.
  _respawnDowned() {
    for (const [connId, c] of this.room.clients) {
      if (c.pendingRespawn) {
        c.pendingRespawn = false;
        this.hooks.respawn?.(connId);
      }
    }
  }

  // A player joining mid-countdown would otherwise inherit whatever is left of
  // it, which can be a second or two. Guarantee them a minimum prep window —
  // never shortening a countdown that is already longer.
  onJoin() {
    if (this.state !== 'intermission') return;
    this.timer = Math.max(this.timer, HORDE.JOIN_PREP);
    this._publish();
  }

  _spawnOne() {
    const w = this.world;
    const ring = w.layout.spawnRing || { r: 72, count: 12 };
    const a = (Math.floor(Math.random() * ring.count) / ring.count) * Math.PI * 2;
    // between the houses at the foot of the hill only certain places are free (hordeHill.js)
    const at = ring.points?.[Math.floor(Math.random() * ring.points.length)];
    const x = at ? at[0] + (Math.random() - 0.5) * 4 : ring.r * Math.sin(a) + (Math.random() - 0.5) * 8;
    const z = at ? at[1] + (Math.random() - 0.5) * 4 : ring.r * Math.cos(a) + (Math.random() - 0.5) * 8;
    const zmb = spawnZombie(w, null, x, z); // no home building; groundEntity sets y
    zmb.relentless = true;
    this.brain?.assignZombie(zmb); // organized horde: name it and let it pick a plan
  }

  tick(dt) {
    const w = this.world;

    if (this.state === 'gameover') {
      this.timer -= dt;
      this._publish();
      if (this.timer <= 0 && !this._resetFired) {
        this._resetFired = true; // reset replaces this controller; fire once
        this.hooks.reset?.();
      }
      return;
    }

    // team wipe: clients are connected but nobody has a living body
    if (this.room.clients.size > 0 && !this._anyPlayerAlive()) {
      this.state = 'gameover';
      this.timer = HORDE.GAMEOVER_RESET;
      w.events.push({ kind: 'gameOver', wave: this.wave });
      this._publish();
      return;
    }

    if (this.state === 'intermission') {
      this.timer -= dt;
      // The leaders plan a little before the wave lands, so the survivors get
      // to read all three plans while they still have time to fortify.
      if (this.brain && this.timer <= this.brain.planLead()) this.brain.prepareWave(this.wave + 1);
      if (this.timer <= 0) {
        this.wave++;
        this.brain?.startWave(this.wave);
        this.toSpawn = this.countForWave(this.wave, Math.max(1, [...this.room.clients.values()].filter((c) => !c.arriving).length));
        this.state = 'active';
        this.spawnTimer = 0;
        this._respawnDowned(); // anyone who joined/downed mid-intermission
        w.events.push({ kind: 'waveStart', wave: this.wave, count: this.toSpawn });
      }
    } else if (this.state === 'active') {
      this.spawnTimer -= dt;
      if (this.toSpawn > 0 && this.spawnTimer <= 0 && w.zombies.size < HORDE.MAX_ALIVE) {
        this.spawnTimer = HORDE.SPAWN_EVERY;
        this._spawnOne();
        this.toSpawn--;
      }
      if (this.toSpawn === 0 && w.zombies.size === 0) {
        w.events.push({ kind: 'waveClear', wave: this.wave });
        this.brain?.endWave();
        // payout into the shared stash so players can fortify between waves
        for (const [id, qty] of Object.entries(HORDE.REWARD)) w.addMaterial(id, qty);
        this.state = 'intermission';
        this.timer = HORDE.INTERMISSION;
        this._respawnDowned();
      }
    }

    this._publish();
  }

  // Per-tick HUD state, rides on the STATE broadcast (World.netState).
  _publish() {
    this.world.waveInfo = {
      wave: this.wave,
      state: this.state,
      remaining: this.toSpawn + this.world.zombies.size,
      t: Math.max(0, Math.ceil(this.timer)),
    };
  }
}
