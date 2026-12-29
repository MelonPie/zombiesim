// What the game was doing when somebody pressed the bug button (#74): the world, the story, everybody nearby.
//
// It is taken at the press and kept here until the report is sent, because while somebody types everything
// moves on. /reports is public: no account tokens (the id of a story's room is made of one), and nothing that
// answers the story's trials (`state.secret`, the pitches; the notes and the desk's log name them as well).
// Every part is collected by itself: one that throws is named in `failed`, and the report goes on without it.

import { C2S } from '../shared/protocol.js';
import { recentFor } from './log.js';

export const NEAR = { RADIUS: 30, MOST: 30 }; // m, and how many at most; the story's cast always comes first
const KEEP = { MOST: 100, TIME: 3600e3 }; // situations waiting for their report, ms

const n2 = (v) => (Number.isFinite(v) ? +v.toFixed(2) : undefined);
const place = (p) => (p && Number.isFinite(p.x) && Number.isFinite(p.z) ? { x: n2(p.x), ...(Number.isFinite(p.y) ? { y: n2(p.y) } : {}), z: n2(p.z) } : undefined);
// (an object from a message can have a `toString` that throws)
export const words = (v, n) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).slice(0, n) : '');
const short = (v, n = 40) => (v === undefined || v === null ? undefined : words(v, n));

function part(out, name, collect) {
  try {
    const v = collect();
    if (v !== undefined && v !== null) out[name] = v;
  } catch (e) {
    console.warn(`[report] ${name} could not be collected:`, e?.message);
    (out.failed ||= {})[name] = String(e?.message || e).slice(0, 200);
  }
}

// ---- everybody nearby ----
const orderOf = (o) => (o ? { type: short(o.type), ...place(o), ...(o.leader ? { leader: short(o.leader) } : {}), ...(o.trip ? { trip: true } : {}), ...(o.hold ? { hold: true } : {}), ...(o.chew ? { chew: place(o.chew) || true } : {}), ...(o.through ? { through: place(o.through) } : {}) } : undefined);

function person(world, h) {
  return {
    kind: h.controller ? 'player' : 'survivor', name: short(h.username || h.name), cast: h.cast ? castOf(world, h) : undefined,
    ...(h.controller ? {} : { mind: short(h.mind) || 'idle', order: orderOf(h.order), to: place(h.nav?.goal), blocked: h.nav?.blocked || undefined, stuck: n2(h.nav?.stuck) || undefined, base: h.homeBase || undefined }),
    post: h.stationedStructure || h.stationedBuilding || undefined, seat: h.seat ? true : undefined, climbs: h.climb || h.mantle ? true : undefined,
    down: h.knocked || h.downUntil > world.time ? true : undefined, convoy: h.convoy || undefined, arriving: h.arriving || undefined,
  };
}
const castOf = (world, h) => Object.entries(world.story?.people || {}).find(([, p]) => p === h)?.[0];
function dead(world, z) {
  return {
    kind: 'zombie', type: short(z.type), state: short(z.state), order: orderOf(z.order), alarm: place(z.alarm), hunts: short(z.target),
    to: place(z.pathTarget) || place(z.migrateTo), steps: z.path ? z.path.length : undefined, stuck: n2(z.stuckTime) || undefined, crawls: z.crawl ? true : undefined, climbs: z.climb ? true : undefined,
    held: z.held || undefined, subject: z.subject || undefined, cave: z.cave || undefined, lane: z.lane || undefined,
  };
}
const animal = (world, a) => ({ kind: 'animal', type: short(a.type), state: short(a.state), alarm: a.alarm > 0 ? true : undefined, to: place(a.to), stuck: a.stuck || undefined });

function nearby(world, me) {
  const all = [];
  const add = (list, tell) => {
    for (const e of list?.values() || []) {
      if (e === me || e.id === me.id || e.spectator || !Number.isFinite(e.x)) continue;
      const dist = Math.hypot(e.x - me.x, (e.y || 0) - (me.y || 0), e.z - me.z), first = !!(e.cast && world.story);
      if (first || dist <= NEAR.RADIUS) all.push({ e, dist, first, tell });
    }
  };
  add(world.humans, person); add(world.zombies, dead); add(world.animals, animal);
  return all.sort((a, b) => b.first - a.first || a.dist - b.dist).slice(0, NEAR.MOST).sort((a, b) => a.dist - b.dist)
    .map(({ e, dist, tell }) => {
      const { kind, name, cast, ...more } = tell(world, e);
      return { id: e.id, kind, name, cast, ...place(e), dist: +dist.toFixed(1), hp: Math.round(e.hp), dead: e.dead || undefined, ...more };
    });
}

// ---- the story ----
function storyOf(r) {
  const s = r.state, g = r.goal, l = r.lock, t = r.trial, f = r.flight;
  const out = { id: s.story, chapter: { n: s.ch + 1, title: r.chapter?.title }, flags: Object.keys(s.flags).filter((k) => s.flags[k]) };
  if (r.ending) return { ...out, ending: r.ending.id };
  return {
    ...out,
    goal: g && { n: s.goal + 1, id: g.id, kind: g.kind, text: r._text() },
    bag: { ...s.bag }, tools: { ...s.tools }, deaths: r.deaths || 0,
    talk: r.talk ? { who: r.talk.who, node: r.talk.node } : undefined, using: r.using?.id,
    lift: { at: r.lift.at || `on its way ${r.lift.to}`, y: n2(r.lift.y), locked: !!r.lift.locked, power: !!r.lift.power(), shaftOpen: !!r.lift.open },
    gates: { outer: l.outer, inner: l.inner, cage: l.cage, cell: l.cell, lab: l.lab, horn: l.horn, closing: [...l.closing], ...l.count() },
    // how far they are, never at which pitch
    trial: t ? { kind: t.kind, rage: Math.round(t.rage), plays: t.log.length, found: Object.keys(t.seen).length, solved: t.solved, broke: t.broke } : undefined,
    lead: r.lead ? { phase: r.lead.phase, t: n2(r.lead.t), clock: n2(r.lead.clock) } : undefined,
    subject: r.subject?.id,
    waves: r.waves ? { wave: r.waves.i + 1, left: r.waves.left } : undefined,
    flight: f ? { step: r.player ? f.step : undefined, t: n2(f.t), came: f.came, crowd: f.crowd.size, broken: f.broken, through: f.through } : undefined,
  };
}

function clockOf(world) {
  const m = Math.floor(world.dayPhase() * 1440);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// `body`: whose report it is, or null. `room`: null for the pages without a game.
export function situationOf({ room, body, conn, commit, tickMs }) {
  const out = { at: new Date().toISOString() }, w = room?.world;
  if (commit) out.commit = commit;
  if (Number.isFinite(tickMs)) out.tickMs = n2(tickMs);
  part(out, 'actions', () => recentFor(conn));
  if (!w) return out;
  part(out, 'mode', () => String(room.id).split(':')[0]);
  part(out, 'seed', () => w.seed);
  part(out, 'born', () => w.born || undefined);
  part(out, 'clock', () => clockOf(w));
  part(out, 'online', () => room.clients.size);
  part(out, 'wave', () => w.waveInfo);
  if (room.story) part(out, 'story', () => storyOf(room.story));
  if (body) {
    part(out, 'player', () => ({ ...w.playerState(body), ...(body.dead ? { dead: true } : {}) }));
    part(out, 'nearby', () => nearby(w, body));
  }
  return out;
}

// Whose report it is, by the connection: it stays the same when a death brings another body with another id.
// The dead have no body in the world any more, `fell` is the one the connection last had.
// Whoever is not connected (any more) still gets the room of the page, where there is only one.
const ROOMS = ['survival', 'horde', 'longsim', 'battle'];
export function placeOf(rooms, { conn, page }) {
  for (const room of rooms.values()) {
    const c = room.clients.get(conn);
    if (c) return { room, body: room.world.humans.get(c.humanId) || c.fell || null };
  }
  return { room: (ROOMS.includes(page) && rooms.get(page)) || null, body: null };
}

// Situations taken at the press, until the report that belongs to them arrives.
export class Situations {
  constructor({ look, now = Date.now }) { Object.assign(this, { look, now, kept: new Map(), seq: 0 }); }

  _look(who) {
    try { return JSON.parse(JSON.stringify(this.look(who))); } // (a copy: the game goes on)
     catch (e) {
      console.warn('[report] nothing could be collected:', e?.message);
      return { at: new Date().toISOString(), failed: { all: String(e?.message || e).slice(0, 200) } };
    }
  }
  // `who`: { conn, page }
  take(who) {
    for (const [id, s] of this.kept) if (this.now() - s.t > KEEP.TIME || this.kept.size >= KEEP.MOST) this.kept.delete(id); else break; // the oldest are in front
    const id = `m${++this.seq}-${Math.random().toString(36).slice(2, 10)}`;
    this.kept.set(id, { t: this.now(), what: this._look(who) });
    return id;
  }
  // The one taken at the press; without it, as things are now (`late`).
  give(id, who) {
    const s = this.kept.get(id);
    this.kept.delete(id);
    return s && this.now() - s.t <= KEEP.TIME ? s.what : { ...this._look(who), late: true };
  }
}

// What the browser says about itself: a flat list of short values, whatever was sent.
export function clientFacts(facts) {
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(facts).slice(0, 20)) {
    if (typeof v === 'number') { if (Number.isFinite(v)) out[k.slice(0, 30)] = n2(v); }
    else if (typeof v === 'boolean') out[k.slice(0, 30)] = v;
    else if (typeof v === 'string') out[k.slice(0, 30)] = v.slice(0, 80);
  }
  return out;
}

// Compact, privacy-light summary of a client intent for the action log. `story`: the runner, asked before it
// has handled the message, because afterwards the answers are others.
export function actionDetail(msg, story = null) {
  switch (msg.t) {
    case C2S.SEARCH: return { buildingId: msg.buildingId, containerId: msg.containerId, quick: !!msg.quick };
    case C2S.TAKE: return { containerId: msg.containerId, itemId: msg.itemId, all: !!msg.all };
    case C2S.CREW_ORDER: return { survivorId: msg.survivorId, order: msg.order };
    case C2S.BELT_MOVE: return { from: msg.from, to: msg.to, qty: msg.qty };
    case C2S.CRAFT: return { recipeId: msg.recipeId, count: msg.count, benchId: msg.benchId };
    case C2S.BENCH_CANCEL: case C2S.BENCH_TAKE: return { id: msg.id };
    case C2S.PLACE: return { recipeId: msg.recipeId, x: msg.x, z: msg.z };
    case C2S.CHEAT: return { action: words(msg.action, 20), ...(msg.map ? { map: words(msg.map, 20) } : {}) };
    case C2S.EQUIP: return { slot: msg.slot };
    case C2S.GARRISON: return { structureId: msg.structureId, action: msg.action };
    case C2S.STATION: return { survivorId: msg.survivorId, buildingId: msg.buildingId };
    case C2S.RECRUIT: return { survivorId: msg.survivorId };
    case C2S.USE_DOOR: return { doorId: msg.doorId };
    case C2S.USE: case C2S.SIT: return { structureId: msg.structureId };
    case C2S.BASE_NAME: return { id: msg.id, name: words(msg.name, 40) };
    case C2S.EAT: return { id: msg.id, zone: msg.zone };
    case C2S.HOLD: return { what: msg.what, id: msg.id };
    case C2S.HARVEST: return { structureId: msg.structureId };
    case C2S.STORY: return storyAction(msg, story);
    default: return null;
  }
}

function storyAction(msg, story) {
  const out = { action: short(msg.action, 20) };
  for (const k of ['id', 'what', 'tool', 'speaker']) if (msg[k] !== undefined) out[k] = short(msg[k]);
  for (const k of ['n', 'loud']) if (msg[k] !== undefined) out[k] = msg[k] | 0;
  for (const k of ['dark', 'hush', 'thumper']) if (msg[k]) out[k] = true;
  // (the pitch played is left out: the last ones before the trial is solved are its answer)
  if (msg.action === 'answer') {
    try { const t = story?.answers()[msg.n | 0]?.t; if (t) out.choice = t.slice(0, 120); } catch { /* the number has to do */ }
  }
  return out;
}
