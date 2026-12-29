// Organized horde: three LLM-backed leaders write an attack plan each wave,
// every zombie picks one as it spawns, and the resulting factions attack the
// fortress from different sides.
//
// Follows the PathDebugController pattern (server/pathdebug.js): an external
// controller that steers zombies by setting fields and publishes its own
// telemetry, ticked from tickRoom. The hard rule here is that NO LLM call is
// ever awaited inside tick() — calls are fired off and their answers land in
// controller state whenever they arrive. A wave runs at full speed whether the
// model answers in 300 ms, in 30 s, or never.

import { HORDE_LLM, ZOMBIE } from '../shared/constants.js';
import { V, blockGroundY } from '../shared/voxel.js';
import { zombieName, leaderName } from '../shared/zombieNames.js';
import { makeRng } from '../shared/worldgen.js';
import { DEFAULT_MOVE } from './moveStyle.js';
import { chat, setConcurrency } from './llm.js';
import { EMPTY_CONFIG } from './llmConfig.js';
import {
  buildRecon, leaderPrompt, LEADER_SYSTEM, LEADER_PERSONAS, parseLeader, dedupePlans,
  zombiePrompt, ZOMBIE_SYSTEM, parseVote, fallbackShout, FALLBACK_PLANS,
  chatterPrompt, CHATTER_SYSTEM, parseChatter, cannedChatter, stripName, wallOpenings, fortressOf,
  sideOfDoor, sideVec,
} from './hordePlans.js';

const ORDER_EVERY = 0.5; // s between order refreshes (cheap: it writes a field)

// Which shout wins the turn when several zombies have something to say —
// roughly "how interesting is this to the player watching".
const CHATTER_RANK = { close: 5, inside: 4, door: 3, breaching: 2, hurt: 1, alone: 1 };

// spread canned lines across the horde (character sum, order-independent is fine)
function strSeed(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) n = (n * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(n);
}

export class HordeBrain {
  // readCfg() — async, returns the live LLM config, so edits in /llm take
  // effect on the next wave without restarting the server.
  constructor(world, { readCfg }) {
    this.world = world;
    this.readCfg = readCfg;
    this.wave = 0;
    this.plans = [];      // [{ id, leader, side, tactic, text, offline, pending }]
    this.chat = [];       // [{ i, name, faction, text, leader }]
    this.pending = [];    // chat rows not yet broadcast
    this.factions = [];   // [{ released, since, staged }]
    this.dirty = false;
    this._prepared = 0;   // highest wave whose planning has been kicked off
    this.obeyMin = HORDE_LLM.OBEY_MIN;
    this._orderT = 0;
    this._chatterT = 0;
    this._doorHp = new Map(); // door hp last scan, to spot one being chewed
    this.history = [];        // what past waves tried and how it went (this run only)
    this._bites = new Map();  // zombie id -> bites counted so far
    this._bitesFaction = new Map();
    this._cfgT = 0;
    this._cfg = null;     // last config read, for the synchronous planLead()
    this._seq = 0;
    setConcurrency(HORDE_LLM.MAX_CONCURRENT);
  }

  // How early (s) in the intermission the leaders start planning. Read from the
  // cached config: the wave controller needs it synchronously every tick.
  planLead() {
    return this._cfg?.planLead ?? EMPTY_CONFIG.planLead;
  }

  // ---- chat ----

  _say(name, faction, text, leader = false) {
    const row = { i: ++this._seq, name, faction, text, leader };
    this.chat.push(row);
    if (this.chat.length > HORDE_LLM.CHAT_MAX) this.chat.splice(0, this.chat.length - HORDE_LLM.CHAT_MAX);
    this.pending.push(row);
    this.dirty = true;
    return row;
  }

  // ---- planning ----

  _fallbackPlan(i) {
    const f = FALLBACK_PLANS[i % FALLBACK_PLANS.length];
    return { id: i, leader: leaderName(`${this.wave}:${i}`), ...f, offline: true, pending: false };
  }

  // Kicked off during the intermission (planLead seconds before the wave) so
  // survivors have time to read the plans and fortify accordingly.
  prepareWave(wave) {
    if (this._prepared >= wave) return;
    this._prepared = wave;
    this.wave = wave;
    this.chat = [];
    this.pending = [];
    this.dirty = true;

    const leaders = Array.from({ length: HORDE_LLM.PLANS }, (_, i) => leaderName(`${wave}:${i}`));
    // Placeholders so the panel shows all three leaders thinking immediately.
    this.plans = leaders.map((leader, i) => ({
      id: i, leader, side: FALLBACK_PLANS[i % FALLBACK_PLANS.length].side,
      tactic: FALLBACK_PLANS[i % FALLBACK_PLANS.length].tactic,
      move: FALLBACK_PLANS[i % FALLBACK_PLANS.length].move,
      text: 'thinking…', offline: false, pending: true,
    }));
    this.factions = this.plans.map(() => ({ released: false, since: this.world.time, staged: 0 }));

    this._plan(wave, leaders).catch((e) => console.warn('[horde] planning failed:', e?.message || e));
  }

  async _plan(wave, leaders) {
    const cfg = await this.readCfg();
    const recon = buildRecon(this.world, wave);

    if (!cfg.enabled) {
      this._settlePlans(wave, leaders.map((leader, i) => ({ ...this._fallbackPlan(i), leader })));
      return;
    }

    // Leaders plan independently — three parallel calls, none of them told what
    // the others chose (dedupePlans separates identical picks afterwards).
    const results = await Promise.all(leaders.map(async (leader, i) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const r = await chat(cfg, {
          system: LEADER_SYSTEM,
          user: leaderPrompt(recon, leader, LEADER_PERSONAS[i % LEADER_PERSONAS.length], this.historyText()),
          model: cfg.leaderModel,
          // a retry after a starved call gets room for the thinking trace
          numPredict: HORDE_LLM.LEADER_TOKENS * (attempt + 1),
          timeoutMs: HORDE_LLM.CALL_TIMEOUT,
          tag: 'leader',
        });
        if (!r.ok && !r.starved) break; // a real transport/auth error won't fix itself
        const parsed = parseLeader(r.raw);
        if (parsed) return { id: i, leader, ...parsed, offline: false, pending: false };
      }
      return { ...this._fallbackPlan(i), leader };
    }));

    if (this._prepared !== wave) return; // a newer wave overtook us
    this._settlePlans(wave, results);
  }

  _settlePlans(wave, plans) {
    // seeded per wave: the spread is random but reproducible for a given run
    this.plans = dedupePlans(plans, makeRng((this.world.seed ^ 0x5eed) + wave * 7919));
    this.factions = this.plans.map(() => ({ released: false, since: this.world.time, staged: 0 }));
    for (const p of this.plans) this._say(p.leader, p.id, `${p.side} ${p.tactic} — ${p.text}`, true);
    // Zombies that spawned before the plans landed re-vote against the real ones.
    for (const z of this.world.zombies.values()) {
      if (z.faction == null || z.voted) continue;
      z.order = null; // what it set out for was only a placeholder
      z.orderDone = false;
      z.move = this.plans[z.faction]?.move || DEFAULT_MOVE;
      this._queueVote(z);
    }
    this.dirty = true;
  }

  startWave(wave) {
    this.wave = wave;
    if (this._prepared < wave) this.prepareWave(wave); // e.g. a very short intermission
    // The staging clock starts when the wave does, not when the plans were
    // written — otherwise a swarm faction "releases" during the intermission,
    // before a single one of its zombies has spawned.
    for (const f of this.factions) f.since = this.world.time;
    this.dirty = true;
  }

  endWave() {
    this._tally();
    this._recordWave();
    const counts = this.plans.map((_, i) =>
      [...this.world.zombies.values()].filter((z) => z.faction === i).length);
    this.plans.forEach((p, i) => {
      if (counts[i] === 0) this._say(p.leader, i, 'All mine are gone. Next time.', true);
    });
    this.dirty = true;
  }

  // ---- per-zombie votes ----

  // Least-populated faction, so the horde still splits three ways when the
  // model is unavailable or still thinking.
  _provisional() {
    if (!this.plans.length) return 0;
    const counts = this.plans.map(() => 0);
    for (const z of this.world.zombies.values()) if (z.faction != null) counts[z.faction]++;
    let best = 0;
    for (let i = 1; i < counts.length; i++) if (counts[i] < counts[best]) best = i;
    return best;
  }

  // Called for every zombie the wave spawner creates.
  assignZombie(z) {
    if (!this.plans.length) return;
    z.zname = zombieName(z.id);
    z.obey = this.obeyMin + Math.random() * (1 - this.obeyMin);
    z.faction = this._provisional(); // never blocks: it can move when the vote lands
    z.move = this.plans[z.faction]?.move || DEFAULT_MOVE; // its leader's doctrine
    z.voted = false;
    this.dirty = true;
    this._queueVote(z);
  }

  _queueVote(z) {
    z.voted = true; // "a vote is in flight", so it is queued at most once
    this._vote(z).catch((e) => console.warn('[horde] vote failed:', e?.message || e));
  }

  async _vote(z) {
    const cfg = await this.readCfg();
    const plans = this.plans;
    const wave = this.wave;
    if (!cfg.enabled || plans.some((p) => p.pending)) {
      z.voted = false; // nothing to choose from yet: asked again once the plans are in
      this._say(z.zname, z.faction, fallbackShout(z.id.length + (z.faction || 0) * 7));
      return;
    }
    const r = await chat(cfg, {
      system: ZOMBIE_SYSTEM,
      user: zombiePrompt(plans, z.zname),
      model: cfg.zombieModel,
      numPredict: HORDE_LLM.ZOMBIE_TOKENS,
      timeoutMs: HORDE_LLM.CALL_TIMEOUT,
      tag: 'zombie',
    });
    if (z.dead || z.hp <= 0 || this.wave !== wave) return; // it died mid-thought
    const parsed = r.ok ? parseVote(r.raw, plans.length) : null;
    if (parsed) {
      z.faction = parsed.choice;
      // its new leader's doctrine, unless it fancied its own way across
      z.move = parsed.move || this.plans[z.faction]?.move || DEFAULT_MOVE;
      z.orderDone = false; // re-order it under its new leader
      z.orderSince = undefined;
      z.order = null;
      // same self-introduction habit as the battle chatter
      this._say(z.zname, z.faction, stripName(parsed.text, z.zname));
    } else {
      this._say(z.zname, z.faction, fallbackShout(z.id.length + (z.faction || 0) * 7));
    }
  }

  // ---- what happened last time ----
  // Tallied from simulation state alone, so nothing else has to know the brain
  // exists: zombies count their own bites, and a zombie that vanishes from the
  // world between scans died. Lives and dies with the arena.

  _tally() {
    if (!this.factions.length) return;
    const seen = new Set();
    for (const z of this.world.zombies.values()) {
      if (z.faction == null || !this.factions[z.faction]) continue;
      const f = this.factions[z.faction];
      seen.add(z.id);
      const prev = this._bites.get(z.id) || 0;
      if ((z.bites || 0) > prev) {
        f.damage = (f.damage || 0) + ((z.bites || 0) - prev);
        this._bites.set(z.id, z.bites || 0);
      } else if (!this._bites.has(z.id)) {
        this._bites.set(z.id, z.bites || 0);
        f.spawned = (f.spawned || 0) + 1;
      }
    }
    // anyone we were tracking who is no longer in the world is a loss
    for (const [id, bites] of this._bites) {
      if (seen.has(id)) continue;
      this._bites.delete(id);
      const fi = this._bitesFaction.get(id);
      this._bitesFaction.delete(id);
      const f = this.factions[fi];
      if (f) f.losses = (f.losses || 0) + 1;
    }
    for (const z of this.world.zombies.values()) {
      if (z.faction != null) this._bitesFaction.set(z.id, z.faction);
    }
  }

  // Wave outcomes in words. A model handed raw counts quotes them straight back
  // onto the players' screen (the "chews hp 150 door" lesson), so the history
  // is qualitative on purpose.
  _recordWave() {
    if (!this.plans.length) return;
    const rows = this.plans.map((p, i) => {
      const f = this.factions[i] || {};
      const spawned = f.spawned || 0;
      const damage = f.damage || 0;
      const losses = f.losses || 0;
      const result = !f.gotIn ? 'never got in'
        : damage === 0 ? 'got in but drew no blood'
        : damage > spawned ? 'got in and fed well'
        : 'got in and bit them';
      const cost = spawned && losses >= spawned ? 'wiped out'
        : losses > spawned / 2 ? 'lost most of us'
        : 'held together';
      return { wave: this.wave, side: p.side, tactic: p.tactic, move: p.move, result, cost };
    });
    this.history.push(...rows);
    const keep = HORDE_LLM.HISTORY_WAVES * HORDE_LLM.PLANS;
    if (this.history.length > keep) this.history.splice(0, this.history.length - keep);
  }

  historyText() {
    if (!this.history.length) return '';
    return ['LAST WAVES (what your horde tried and how it went):']
      .concat(this.history.map((h) =>
        `w${h.wave} ${h.side} ${h.tactic} ${h.move}: ${h.result}, ${h.cost}`))
      .join('\n');
  }

  // ---- battle chatter ----

  // What this zombie would say something about right now, or null. Ordered by
  // how interesting it is to a player watching: reaching them beats being hurt
  // beats still gnawing. Each situation is read straight off simulation state,
  // so a shout always matches what is happening on screen.
  _situationOf(z, humans, inside) {
    if (z.said?.size >= HORDE_LLM.CHATTER_PER_ZOMBIE) return null;
    const seen = z.said || (z.said = new Set());

    let near = Infinity;
    for (const h of humans) {
      const d = (z.x - h.x) ** 2 + (z.z - h.z) ** 2;
      if (d < near) near = d;
    }
    if (near <= HORDE_LLM.CHATTER_CLOSE ** 2 && !seen.has('close')) return 'close';
    if (inside && !seen.has('inside')) return 'inside';

    // chewing a door: next to one that lost health since the last check
    for (const [id, d] of this.world.doors) {
      const prev = this._doorHp.get(id);
      if (prev == null || d.hp >= prev || d.buildingId !== this._fortress()?.id) continue;
      if ((z.x - d.x) ** 2 + (z.z - d.z) ** 2 > 9) continue;
      if (!seen.has('door')) return 'door';
    }
    if (z.order?.chew && z.state === 'plan' && !seen.has('breaching')) return 'breaching';
    if (z.hp <= ZOMBIE.MAX_HEALTH * HORDE_LLM.CHATTER_HURT && !seen.has('hurt')) return 'hurt';

    if (z.faction != null && !seen.has('alone')) {
      let mates = 0;
      for (const o of this.world.zombies.values()) if (o.faction === z.faction) mates++;
      if (mates === 1 && this.world.zombies.size > 1) return 'alone';
    }
    return null;
  }

  // One line at a time, horde-wide: when a wave reaches the walls every zombie
  // has something to say at once, and twenty shouts in one second is noise.
  // Scanning on the beat (rather than queueing as things happen) means a line
  // is always about what the zombie is doing NOW — a queued "I am chewing"
  // would arrive after it was already inside.
  _scanChatter(dt) {
    this._chatterT -= dt;
    if (this._chatterT > 0) return;
    this._chatterT = HORDE_LLM.CHATTER_EVERY;
    if (!this.plans.length) return;

    this._tally();

    const b = this._fortress();
    const half = (b?.size?.w ?? 22) / 2;
    const humans = [...this.world.humans.values()].filter((h) => !h.dead && h.hp > 0 && !h.spectator && !h.fly && !h.arriving);

    let best = null;
    for (const z of this.world.zombies.values()) {
      if (z.dead || z.hp <= 0 || z.faction == null || z.chatting) continue;
      const inside = !!b && Math.abs(z.x - b.pos.x) < half && Math.abs(z.z - b.pos.z) < half;
      if (inside && this.factions[z.faction]) this.factions[z.faction].gotIn = true;
      const situation = this._situationOf(z, humans, inside);
      if (!situation) continue;
      const rank = CHATTER_RANK[situation] ?? 0;
      if (!best || rank > best.rank) best = { z, situation, rank };
    }

    // health snapshot for the next scan's "is chewing a door" test
    this._doorHp.clear();
    for (const [id, d] of this.world.doors) this._doorHp.set(id, d.hp);

    if (!best) return;
    best.z.said.add(best.situation); // never twice for the same zombie
    best.z.chatting = true;
    this._chatter(best.z, best.situation).catch(() => { best.z.chatting = false; });
  }

  async _chatter(z, situation) {
    const cfg = await this.readCfg();
    const wave = this.wave;
    // seed off the name, not the id: ids are all "z0".."z23" and length-derived
    // seeds hand every zombie in the wave the same canned line
    const seed = strSeed(`${z.zname}:${situation}`);
    try {
      if (z.dead || z.hp <= 0) return;
      if (!cfg.enabled) {
        this._say(z.zname, z.faction, cannedChatter(situation, seed));
        return;
      }
      const r = await chat(cfg, {
        system: CHATTER_SYSTEM,
        user: chatterPrompt(z.zname, this.plans[z.faction], situation),
        model: cfg.zombieModel,
        numPredict: HORDE_LLM.CHATTER_TOKENS,
        timeoutMs: HORDE_LLM.CALL_TIMEOUT,
        tag: 'chatter',
      });
      if (this.wave !== wave) return; // the wave moved on while it was thinking
      const line = r.ok ? parseChatter(r.raw) : null;
      this._say(z.zname, z.faction, stripName(line, z.zname) || cannedChatter(situation, seed));
    } finally {
      z.chatting = false;
    }
  }

  // ---- orders ----

  _fortress() {
    return fortressOf(this.world);
  }

  _doorOn(side) {
    const id = this._fortress()?.id;
    for (const d of this.world.doors.values()) {
      if (d.buildingId === id && sideOfDoor(d) === side) return d;
    }
    return null;
  }

  // Where a faction is heading right now. 'hold' orders make a zombie stage and
  // wait; the rest release it into the normal chase once it arrives.
  _orderFor(idx) {
    const plan = this.plans[idx];
    const b = this._fortress();
    if (!plan || !b) return null;
    const c = { x: b.pos.x, z: b.pos.z };
    const half = (b.size?.w ?? 22) / 2;
    const v = sideVec(plan.side);
    const door = this._doorOn(plan.side);
    const doorPt = door
      ? { x: door.x + v.x * 1.5, z: door.z + v.z * 1.5 } // just outside the doorway
      : { x: c.x + v.x * (half + 1.5), z: c.z + v.z * (half + 1.5) };
    // This door, not any door: without a way `through` the order was over on arrival and
    // the zombie went off to whichever opening was cheapest by then. Same machinery as a
    // breach, only that the thing to bite is the door.
    const shut = door && !door.broken && !door.open, gap = shut ? 1.3 : 1; // another spot: a new order
    const rush = door
      ? { x: door.x + v.x * gap, z: door.z + v.z * gap, chew: shut ? { x: door.x, z: door.z } : null,
        through: { x: door.x - v.x * 1.5, z: door.z - v.z * 1.5 }, hold: false }
      : { ...doorPt, hold: false };

    if (plan.tactic === 'door') return rush;
    if (plan.tactic === 'dig') {
      // One tunnel per faction: the first digger carves it, the rest walk the
      // finished corridor. That keeps the excavation to a single shared route
      // rather than one per zombie, which also caps how fast the destroyed-voxel
      // set (and with it the whole structural broadcast) grows.
      const along = { x: -v.z, z: v.x };
      const lateral = HORDE_LLM.BREACH_OFFSET * (idx % 2 ? -1 : 1);
      const at = (dist) => ({
        x: c.x + v.x * dist + along.x * lateral,
        z: c.z + v.z * dist + along.z * lateral,
      });
      const from = at(half + HORDE_LLM.DIG_REACH);
      const to = at(half - HORDE_LLM.DIG_REACH);
      return {
        ...from,
        dig: true,
        from,
        to,
        surfaceFrom: blockGroundY(this.world.vctx, from.x, from.z),
        surfaceTo: blockGroundY(this.world.vctx, to.x, to.z),
        hold: false,
      };
    }
    if (plan.tactic === 'breach' || plan.tactic === 'tunnel') {
      // A tunneller squeezes through a low gap: two rows of wall instead of
      // three, so roughly a third less gnawing — paid for by crawling, which is
      // slow and keeps its head down while it wriggles in.
      const lowGap = plan.tactic === 'tunnel';
      // Along the same wall but well clear of the doorway, so they chew a
      // second entrance instead of queueing behind the first.
      //
      // Standing outside the wall is NOT the goal — reaching that spot and
      // releasing the zombie just hands it back to the stock chase, which
      // pathfinds to the cheapest way in (the door) and the plan means
      // nothing. So a breach order also carries where to bite (`chew`) and a
      // point on the far side (`through`) that tells us when the hole is open.
      // Reuse an opening this side already has rather than gnawing a second
      // one beside it — the play-tested absurdity. Informing the leader (the
      // recon line) is not enough on its own: a plan written before a hole
      // appeared would still send them at solid wall.
      // Only a STANDING hole is a way in for a breacher. Counting the
      // crawl-height gap it opens halfway through its own work would abandon
      // the half-finished hole and send the faction back round to the door.
      // A crawler fits either kind of gap; a breacher needs a standing one.
      const open = (wallOpenings(this.world)[plan.side]?.points || [])
        .find((p) => lowGap || !p.crawl);
      const along = { x: -v.z, z: v.x };
      const off = HORDE_LLM.BREACH_OFFSET * (idx % 2 ? -1 : 1);
      const at = (dist, lateral = off) => ({
        x: c.x + v.x * dist + along.x * lateral,
        z: c.z + v.z * dist + along.z * lateral,
      });
      if (open) {
        // stand off the hole, aim through it; nothing left to chew, so the
        // order releases as soon as they arrive and they simply walk in
        const lateral = (open.x - c.x) * along.x + (open.z - c.z) * along.z;
        return {
          ...at(half + 0.8, lateral),
          chew: null,
          through: at(half - 2, lateral),
          crawl: lowGap && open.crawl, // a low gap still has to be crawled
          hold: false,
        };
      }
      // Widen to a body-width gap: aim at the nearest column along this wall
      // that still blocks, so as each one falls the whole order (stand-off
      // point included) steps sideways and the zombie repositions to eat the
      // next. One cleared 0.5 m column is narrower than a 0.7 m body, so
      // without this a lone breacher opens a slot it cannot fit through.
      let bite = off;
      for (const cand of [off, off + 0.5, off - 0.5, off + 1, off - 1]) {
        // the middle of the wall's thickness: half - 0.5 is the voxel boundary on its
        // inner face, which on the north and west walls rounds into the room behind, so
        // the brain never saw a column left to bite there and a breach stopped for good
        // after the first one
        const p = at(half - V / 2, cand);
        if (this.world.isSolid(p.x, p.z, lowGap)) { bite = cand; break; }
      }
      // Snap to the CENTRE of that column and hang the stand-off point off it.
      // An order landing on a voxel boundary is half a metre from being wrong:
      // the zombie settles a couple of centimetres to one side, bites the
      // neighbouring column, and the brain — still watching the intended one —
      // never sees progress and gives up.
      const raw = at(half - V / 2, bite);
      const chew = { x: (Math.floor(raw.x / V) + 0.5) * V, z: (Math.floor(raw.z / V) + 0.5) * V };
      return {
        x: chew.x + v.x * 1.3, // just outside, inside ZOMBIE.CHEW_RANGE of the wall
        z: chew.z + v.z * 1.3,
        chew,
        through: { x: chew.x - v.x * 1.5, z: chew.z - v.z * 1.5 }, // clear air inside
        crawl: lowGap,
        hold: false,
      };
    }
    // swarm: gather out of reach, then charge the door together
    const f = this.factions[idx];
    if (f && f.released) return rush;
    return { x: c.x + v.x * HORDE_LLM.RALLY_DIST, z: c.z + v.z * HORDE_LLM.RALLY_DIST, hold: true };
  }

  tick(dt) {
    // Keep a config copy fresh so planLead() can answer synchronously and an
    // edit in /llm takes effect without a restart.
    this._cfgT -= dt;
    if (this._cfgT <= 0) {
      this._cfgT = 5;
      this.readCfg().then((c) => { this._cfg = c; }).catch(() => {});
    }

    this._scanChatter(dt);

    this._orderT -= dt;
    if (this._orderT > 0) return;
    this._orderT = ORDER_EVERY;
    if (!this.plans.length) return;

    const pts = this.plans.map((_, i) => this._orderFor(i));
    const staged = this.plans.map(() => 0);
    const members = this.plans.map(() => 0);

    for (const z of this.world.zombies.values()) {
      const i = z.faction;
      if (i == null || !pts[i]) continue;
      members[i]++;
      const p = pts[i];
      if (p.hold) {
        const dx = z.x - p.x, dz = z.z - p.z;
        if (dx * dx + dz * dz <= (HORDE_LLM.ORDER_RADIUS * 2) ** 2) staged[i]++;
      }
      if (z.orderDone) continue; // it broke off for prey, or its order expired
      if (z.digging) continue; // never re-issue under a zombie mid-excavation
      if (!z.order || z.order.x !== p.x || z.order.z !== p.z) {
        z.order = { x: p.x, z: p.z, hold: p.hold, chew: p.chew, through: p.through, crawl: p.crawl,
          dig: p.dig, from: p.from, to: p.to, surfaceFrom: p.surfaceFrom, surfaceTo: p.surfaceTo };
        z.orderUntil = this.world.time + HORDE_LLM.ORDER_TIMEOUT;
        z.orderBest = Infinity;
        z.orderSince ??= this.world.time;
      }
    }

    // release a staged swarm once enough of it has gathered (or it has waited
    // long enough that stragglers are clearly not coming)
    this.factions.forEach((f, i) => {
      if (!f || f.released || this.plans[i]?.tactic !== 'swarm') return;
      if (!members[i]) return; // nobody has spawned yet — nothing to release
      f.staged = staged[i];
      // The wait counts from the first one to arrive. It used to count from the start of
      // the wave, and as the walk alone takes longer than that, nobody ever gathered.
      if (staged[i] && f.first == null) f.first = this.world.time;
      const enough = staged[i] >= Math.min(members[i], Math.max(HORDE_LLM.SWARM_MIN, Math.ceil(members[i] * 0.6)));
      if (enough || (f.first != null && this.world.time - f.first > HORDE_LLM.SWARM_WAIT)) {
        f.released = true;
        this.dirty = true;
        const p = this.plans[i];
        this._say(p.leader, i, 'Enough of us. GO.', true);
      }
    });
  }

  // ---- telemetry ----

  _planPayload() {
    const counts = this.plans.map(() => 0);
    for (const z of this.world.zombies.values()) if (z.faction != null && counts[z.faction] != null) counts[z.faction]++;
    return this.plans.map((p, i) => ({
      id: i, leader: p.leader, side: p.side, tactic: p.tactic, move: p.move || DEFAULT_MOVE, text: p.text,
      offline: !!p.offline, pending: !!p.pending,
      followers: counts[i], staged: this.factions[i]?.released ? 0 : (this.factions[i]?.staged || 0),
    }));
  }

  // Incremental: only chat rows added since the last call. Clears `dirty`.
  drain() {
    const chat = this.pending;
    this.pending = [];
    this.dirty = false;
    return { wave: this.wave, plans: this._planPayload(), chat };
  }

  // Everything, for a joining client (or one that just reloaded after a reset).
  snapshot() {
    return { wave: this.wave, plans: this._planPayload(), chat: this.chat, full: true };
  }
}
