// What they do that is not work: a grave for whoever died, and the things somebody does for
// themselves or for another. Made and carried out like the jobs in jobs.js, which reads PERSONAL and
// PERSONAL_DO inside its functions only (the two files know each other). No leader can order any of
// it: the parser goes by the kinds of jobs.js.

import { topMaterialAt } from '../../shared/voxel.js';
import { SIM, dayOf, isNight, pastOf } from '../../shared/longsimDefs.js';
import { HOME } from '../../shared/homeplan.js';
import { dist } from '../combat.js';
import { foodDays } from './politics.js';
import { standBy, cellFor, makeJob, pay } from './jobs.js';

const no = (why) => ({ no: why });
const HALF = 0.3, APART = 1.6; // m: half a cross, between two graves

// ---- graves ----

// Where the next grave goes: on their own ground behind the house, in earth, where nothing is
// planned and nothing is shut off, beside the ones that are there. { x, z, rot, wall }: `wall`
// for a cross at the wall of the house, when the gardens have no room.
export function graveSpot(sim) {
  const P = sim.plans, w = sim.world, g = P.yard.garden === 'north' ? -1 : 1, rot = g > 0 ? Math.PI : 0; // the mound lies on the side of the house
  const planned = [...P.slots, ...P.front, ...P.outer, ...P.Y.tower, ...P.Y.barrels], rooms = Object.values(P.annexes).map((a) => a.room), gates = P.openGates();
  const light = (x, z) => {
    if (!P.onPlot(x, z) || z * g < HOME.d / 2 + 4) return false;
    for (const d of [0, 1, 2]) { const gz = z - g * d * 0.8; if (!P.free(x, gz, HALF) || topMaterialAt(w.vctx, x, gz) !== 'earth' || w.waterAt(x, gz, 0.5) || w.treeAt(x, gz, 0.4)) return false; }
    if (sim.homes.taken.some((id) => sim.homes.doorways(id).slice(-2).some(([a, b]) => Math.abs(a - x) < 1.8 && Math.abs(b - z) < 5)) || P.houseAt(x, z)) return false; // the doors of the other houses
    if (P.blockersOf({ x, z }, HALF + 0.2).length || sim.bodyAt(x, z, 0.8)) return false;
    return !planned.some((s) => Math.abs(s.x - x) < 1.6 && Math.abs(s.z - z) < 1.6) && !P.Y.garden.some((s) => Math.abs(s.x - x) < 2.6 && Math.abs(s.z - z) < 2.6)
      && !rooms.some((r) => x > r.x0 - 1.2 && x < r.x1 + 1.2 && z > r.z0 - 1.2 && z < r.z1 + 1.2) && !gates.some((q) => Math.hypot(q.x - x, q.z - z) < 4)
      && !sim.graves.some((q) => q.x !== null && Math.hypot(q.x - x, q.z - z) < APART - 0.01);
  };
  const ok = (x, z) => light(x, z) && !P.cutsOff({ x, z }, HALF);
  for (const q of sim.graves) if (q.x !== null && !q.wall) for (const s of [1, -1]) if (ok(q.x + s * APART, q.z)) return { x: +(q.x + s * APART).toFixed(2), z: q.z, rot, wall: false };
  // the first one, or a new row: inside the wall if there is room, away from the doors, with room for more beside it
  const b = P.box, spots = [];
  for (let x = Math.ceil(b.x0) - 6; x <= b.x1 + 6; x++) for (let z = Math.ceil(b.z0) - 8; z <= b.z1 + 8; z++) if (light(x, z)) spots.push([x, z, (P.inside(x, z) ? 20 : 0) + 5 * [1, 2, 3].filter((k) => light(x + k * APART, z)).length + Math.min(Math.abs(x), 8) + Math.min(z * g, 16) * 0.5]);
  for (const [x, z] of spots.sort((p, q) => q[2] - p[2])) if (ok(x, z)) return { x, z, rot, wall: false };
  for (const side of [g, -g]) for (let x = -HOME.w / 2 + 0.6; x <= HOME.w / 2 - 0.6; x += 0.5) {
    const z = side * (HOME.d / 2 + 0.45);
    if (Math.abs(x) > 1.8 && P.free(x, z, HALF) && !P.cutsOff({ x, z }, HALF) && !sim.graves.some((q) => q.x !== null && Math.hypot(q.x - x, q.z - z) < 0.9)) return { x: +x.toFixed(2), z: +z.toFixed(2), rot: side > 0 ? 0 : Math.PI, wall: true };
  }
  return null;
}
// Whose it is to dig: the one who liked them most, of equals whoever has been here longest. After a day anybody's.
export function digger(sim, g) {
  if (sim.t - g.t > SIM.DAY) return null;
  return sim.crew().sort((a, b) => sim.politics.likes(b, g) - sim.politics.likes(a, g) || a.came - b.came)[0] || null;
}
export const openGrave = (sim, h) => sim.graves.find((g) => !g.id && (!digger(sim, g) || digger(sim, g) === h) && !(sim.avoid.get(`dig:${g.name}`) > sim.t)) || null;

// A place among the others, round the campfire or in the living room, and what they look at.
function circle(sim, h) {
  const fire = [...sim.world.structures.values()].filter((s) => s.type === 'campfire' && sim.plans.inside(s.x, s.z)).sort((a, b) => dist(a.x, a.z, 0, 0) - dist(b.x, b.z, 0, 0))[0], i = Math.max(0, sim.crew().indexOf(h));
  if (fire) {
    const a = i * 2.4, r = 1.6 + Math.floor(i / 6) * 0.9, at = cellFor(sim.world, fire.x + Math.sin(a) * r, fire.z + Math.cos(a) * r);
    return { at, face: [fire.x, fire.z] };
  }
  const R = HOME.rooms.living, cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2, a = i * 2.4, r = 0.7 + (i % 3) * 0.5;
  return { at: cellFor(sim.world, cx + Math.sin(a) * r, cz + Math.cos(a) * r), face: [cx, cz] };
}

const SHARED = ['build', 'repair', 'reinforce', 'chop', 'clear', 'plant', 'harvest', 'planttree', 'collect', 'demolish', 'annex'];
const mine = (j) => ({ ...j, personal: true });
const around = (sim, h, who) => { const p = who && sim.byName(who); return p && p !== h && !p.asleep && !p.job?.out ? p : null; };
const said = (h, who, kinds) => kinds.find((k) => h.unsaid?.some((u) => u.kind === k && u.about === who));
// Walk to somebody and begin a talk about `kind` (talks.js); if it cannot begin, that was it.
function seeing(sim, h, who, kind, label, about = who) {
  const p = around(sim, h, who);
  return p ? mine({ label: label(p), steps: [{ to: p.id }, { talk: p.id, kind, about }] }) : no(`${who} is not around`);
}

// What h would rather do now than work, strongest first: { score: 0 to 1, strong, text, spec }. `strong`
// may come before an order, once a day (Sim._nextJob). Everything else is drawn by chance there and
// not by score: everyday work runs at 70 to 77 all day, and nobody would ever go.
export const PERSONAL_TIME = 112; // s of daylight a day, a quarter of it
export function wishes(sim, h) {
  const F = sim.feelings, P = sim.politics, out = [], today = dayOf(sim.t), me = h.personal?.day === today ? h.personal : { spent: 0, did: {} }, night = isNight(sim.t);
  if (sim.state !== 'calm' || sim.expected() < 40 || (me.spent || 0) >= PERSONAL_TIME || (h.sulk && sim.t < h.sulk.until)) return out;
  const add = (score, what, why, text, { who = null, strong = false } = {}) => { if (!me.did?.[`${what}:${who || ''}`]) out.push({ score, strong, text, spec: { do: what, who, why, personal: true } }); };
  const there = (n) => !!around(sim, h, n), craves = F.craves(h), stored = sim.stock.count('cigarettes') > 0;
  if (craves && (stored || h.smoke.own > 0)) add(0.7, 'smoke', 'I need a cigarette', 'smoke a cigarette');
  if (night) return out;
  if (F.grieves(h) && sim.graves.some((g) => g.id && g.name === h.grief.name)) add(0.9, 'mourn', `I miss ${h.grief.name}`, `go to ${h.grief.name}'s grave`, { strong: sim.t - (h.grief.since ?? 0) < SIM.DAY });
  if (h.guilt?.name && there(h.guilt.name)) add(h.guilt.heavy ? 1 : 0.7, 'apologise', `I ran and left ${h.guilt.name}`, `tell ${h.guilt.name} you are sorry for running`, { who: h.guilt.name, strong: !!h.guilt.heavy });
  for (const u of h.unsaid || []) {
    if (!there(u.to || u.about)) continue;
    if (u.kind === 'report') { add(0.8, 'report', `${u.to} should know about ${u.about}`, `tell ${u.to} what you saw ${u.about} do`, { who: u.to }); continue; }
    const thanks = u.kind === 'saved' || u.kind === 'promiseKept', word = u.kind.startsWith('promise');
    if (thanks) add(0.6, 'thank', `${u.about} was there for me`, `thank ${u.about}`, { who: u.about, strong: word });
    else if (['ran', 'theft', 'promiseBroken'].includes(u.kind)) add(0.6, 'speakout', `${u.about} has to hear it from me`, `have it out with ${u.about}`, { who: u.about, strong: word });
  }
  for (const p of h.owes || []) if (p.kind === 'cigarettes' && there(p.to)) { if (stored) add(0.8, 'bring', `I promised ${p.to} cigarettes`, `bring ${p.to} the cigarettes you promised`, { who: p.to }); else add(0.4, 'seek', `I promised ${p.to} cigarettes`, 'look for cigarettes in the houses'); }
  // the house next door: said by whoever's model picks it; without models politics.js does it at dusk
  const next = sim.minds && !sim.minds.offline && P.mayExpand();
  if (next) add(0.5, 'proposehouse', next.why === 'crowded' ? 'it is too crowded here' : 'the stores are full', `say that we should take over ${next.house.name} next door`);
  const friends = sim.crew().filter((o) => o !== h && there(o.name)).sort((a, b) => P.likes(h, b) - P.likes(h, a)), low = friends.find((o) => o.mood < 38 && P.likes(h, o) > 0.3);
  if (low) add(0.5, 'sit', `${low.name} is not well`, `sit with ${low.name}, who is low`, { who: low.name });
  else if (F.alone(h) && friends[0]) add(0.5, 'sit', 'I cannot stand the silence', `sit with ${friends[0].name} for a while`, { who: friends[0].name });
  // taking more than one's share, in secret: the disloyal or the desperate, never when food is short
  const desperate = craves && sim.t - h.smoke.last > SIM.DAY * 1.5;
  if ((h.persona.loyalty < 0.45 || desperate) && (h.mood < 38 || h.hunger < 40 || craves) && foodDays(sim) >= 1) add(0.25, 'steal', 'nobody will miss it', craves && stored ? 'take some cigarettes for yourself when nobody looks' : 'take something to eat for yourself when nobody looks');
  if (craves && !stored && !out.some((w) => w.spec.do === 'seek')) add(0.3, 'seek', 'there may be cigarettes somewhere', 'look for cigarettes in the houses');
  const dear = friends.find((o) => P.likes(h, o) > 0.4 && SHARED.includes(o.job?.do) && !o.job.personal && !o.job.out);
  if (dear) add(0.3, 'helpfriend', `${dear.name} could use a hand`, `help ${dear.name}, who is ${dear.job.label}`, { who: dear.name });
  if ((h.mood < 30 && h.persona.boldness < 0.5 && pastOf(h.name).burden !== 'lonely') || h.cold?.day === today && h.cold.n >= 2) add(0.4, 'alone', 'leave me be', 'be alone for a while');
  // and now and then just a word with somebody who is not far, rather with those they like
  const by = friends.find((o) => P.likes(h, o) > -0.15 && dist(o.x, o.z, h.x, h.z) < 30 && !me.did?.[`chat:${o.name}`]);
  if (by) add(0.12, 'chat', `I have not talked to ${by.name} today`, `have a word with ${by.name}`, { who: by.name });
  return out.sort((a, b) => b.strong - a.strong || b.score - a.score);
}
// Counts what goes into it, and that it was done today.
export function begun(sim, h, spec) {
  const day = dayOf(sim.t);
  if (h.personal?.day !== day) h.personal = { day, spent: 0, first: h.personal?.first ?? null, did: {} };
  (h.personal.did ||= {})[`${spec.do}:${spec.who || ''}`] = 1;
  sim.tally('personal'); sim.tally(`personal:${spec.do}`);
}
export function spend(sim, h, s) { if (h.job?.personal && !isNight(sim.t) && h.personal) h.personal.spent = (h.personal.spent || 0) + s; }

export const PERSONAL = {
  dig(sim, h) {
    const g = openGrave(sim, h);
    if (!g) return no('nobody has to be buried');
    if (sim.crew().some((o) => o !== h && o.job?.claims?.includes(`grave:${g.name}`))) return no('somebody is digging it already');
    if (!sim.safeOut()) return no('not now, they may come');
    const p = graveSpot(sim), at = p && standBy(sim, p, h, [0.95, 1.2, 1.5]);
    if (!at) { sim.avoid.set(`dig:${g.name}`, sim.t + 300); return no('there is no place for a grave'); }
    return { claims: [`grave:${g.name}`], label: `digging a grave for ${g.name}`, steps: [{ go: at, stop: 0.5 }, { work: 20, face: [p.x, p.z] }, { do: 'grave', name: g.name, spot: p }] };
  },
  // The evening after a death (talks.js _vigil hands it out): round the fire, or in the living room.
  vigil(sim, h) {
    if (!sim.vigil) return no('there is nobody to sit together for');
    const p = circle(sim, h);
    return { label: `sitting together for ${sim.vigil.names.join(' and ')}`, steps: [{ go: p.at, stop: 0.7, soft: 'vigil' }, { work: 25, face: p.face, still: true }] };
  },

  mourn(sim, h) {
    const g = h.grief && sim.graves.find((q) => q.id && q.name === h.grief.name), at = g && standBy(sim, g, h, [0.95, 1.2, 1.5]);
    if (!at) return no('there is no grave to stand at');
    return mine({ label: `at ${g.name}'s grave`, steps: [{ go: at, stop: 0.5 }, { work: 14, face: [g.x, g.z], still: true }, { do: 'mourned' }] });
  },
  smoke(sim, h) {
    if (h.smoke?.own > 0) return mine({ label: 'having a smoke', steps: [{ work: 8 }, { do: 'smoke' }] });
    if (!h.smoke || !sim.stock.count('cigarettes')) return no('there are no cigarettes');
    return mine({ needs: { cigarettes: 1 }, label: 'having a smoke', steps: [{ fetch: { cigarettes: 1 } }, { work: 8 }, { do: 'smoke' }] });
  },
  seek(sim, h) {
    const r = makeJob(sim, h, { do: 'loot', why: 'there may be cigarettes' });
    return r.job ? mine({ ...r.job, label: `${r.job.label}, for cigarettes` }) : r;
  },
  // cigarettes they promised somebody, when there are some in the stores
  bring(sim, h, { who }) {
    const p = around(sim, h, who);
    if (!p) return no(`${who} is not around`);
    if (!sim.stock.count('cigarettes')) return no('there are no cigarettes');
    return mine({ needs: { cigarettes: 1 }, label: `bringing ${p.name} a cigarette`, steps: [{ fetch: { cigarettes: 1 } }, { to: p.id }, { do: 'hand' }, { store: 1 }] });
  },
  sit: (sim, h, { who }) => seeing(sim, h, who, 'lowFriend', (p) => `sitting with ${p.name}`),
  chat: (sim, h, { who }) => seeing(sim, h, who, 'work', (p) => `having a word with ${p.name}`),
  apologise: (sim, h, { who }) => seeing(sim, h, who, 'ran', (p) => `going to ${p.name} to say sorry`, h.name),
  thank: (sim, h, { who }) => seeing(sim, h, who, said(h, who, ['saved', 'promiseKept']) || 'saved', (p) => `thanking ${p.name}`),
  speakout: (sim, h, { who }) => seeing(sim, h, who, said(h, who, ['ran', 'theft', 'promiseBroken']) || 'ran', (p) => `having it out with ${p.name}`),
  report: (sim, h, { who }) => { const u = h.unsaid?.find((x) => x.kind === 'report' && x.to === who); return u ? seeing(sim, h, who, 'report', (p) => `telling ${p.name} something`, u.about) : no('there is nothing to report'); },
  // One portion of food, or a few cigarettes, when nobody looks. Never medicine or ammunition, and
  // never when the food is short.
  steal(sim, h) {
    if (foodDays(sim) < 1) return no('there is too little left');
    const craves = sim.feelings.craves(h) && sim.stock.count('cigarettes') > 0, item = craves ? 'cigarettes' : ['food', 'meat', 'strawberry'].find((id) => sim.stock.count(id) > 0), c = item && sim.stock.nearestWith([item], h.x, h.z), at = c && standBy(sim, c, h);
    if (!at) return no('there is nothing to take');
    return mine({ label: 'looking into the stores', steps: [{ go: at, stop: 0.5 }, { do: 'steal', chest: c.id, item, n: item === 'cigarettes' ? 3 : 1 }] });
  },
  // the same work beside them, never what is somebody's own business
  helpfriend(sim, h, { who }) {
    const p = around(sim, h, who), j = p?.job;
    if (!j || j.personal || !SHARED.includes(j.do)) return no(`${who} needs no help`);
    const r = makeJob(sim, h, { do: j.do, what: j.what, where: j.where, count: 3 });
    return r.job ? mine({ ...r.job, label: `helping ${p.name}: ${r.job.label}` }) : r;
  },
  // It is said to all of them at once: what comes of it is politics.js.
  proposehouse(sim) {
    return sim.politics.mayExpand() ? mine({ label: 'calling the others together', steps: [{ work: 3 }, { do: 'proposehouse' }] }) : no('this is not the time for it');
  },
  alone(sim, h) {
    const b = sim.plans.box, others = sim.crew().filter((o) => o !== h);
    let at = null, far = -1;
    for (let i = 0; i < 12; i++) {
      const x = b.x0 + 2 + Math.random() * (b.x1 - b.x0 - 4), z = b.z0 + 2 + Math.random() * (b.z1 - b.z0 - 4);
      if (!sim.plans.inside(x, z) || !sim.plans.reachable(x, z)) continue;
      const d = Math.min(40, ...others.map((o) => dist(o.x, o.z, x, z)));
      if (d > far) { far = d; at = cellFor(sim.world, x, z); }
    }
    if (!at) return no('there is nowhere to be alone');
    return mine({ label: 'wants to be alone for a while', steps: [{ go: at, stop: 0.8 }, { work: 20, still: true }, { do: 'calmed' }] });
  },
};

export const PERSONAL_DO = {
  mourned(sim, h) {
    sim.feelings.feel(h, 'comfort', 0.75);
    if (h.grief) { h.grief.until -= SIM.DAY * 0.2; sim.log('feeling', `${h.name} stood at ${h.grief.name}'s grave for a while.`, h); }
    return true;
  },
  smoke(sim, h) { if (h.smoke?.own > 0 ? h.smoke.own-- : pay(h, { cigarettes: 1 })) { sim.feelings.smoked(h); sim.tally('smoked'); } return true; },
  // Waits up to 20 s for nobody to look; then the bold do it anyway, and the others leave it.
  steal(sim, h, { chest, item, n }) {
    const j = h.job, c = sim.world.structures.get(chest);
    if (!c?.items?.[item]) return true;
    if (j.eyes > j.t) return null;
    j.eyes = j.t + 0.5;
    const saw = sim.crew().filter((o) => o !== h && !o.asleep && dist(o.x, o.z, h.x, h.z) < SIM.SIGHT && sim.seen(o, h.x, h.z, 1.2)).map((o) => o.name);
    if (saw.length && j.t < 20) return null;
    if (saw.length && Math.random() >= h.persona.boldness) return true;
    const got = sim.stock.take(c, item, n);
    if (item === 'cigarettes') { sim.feelings.smoked(h); h.smoke.own = (h.smoke.own || 0) + got - 1; } else h.hunger = Math.min(100, h.hunger + sim.foodValue(item));
    const what = item === 'cigarettes' ? 'cigarettes' : 'food';
    sim.politics.remember(h, `you took ${what} from the stores in secret`, { w: 5, about: [] });
    sim.offences.add('theft', h, { what, saw }); sim.tally('thefts');
    return true;
  },
  hand(sim, h) { sim.talks.found(h); return true; },
  proposehouse(sim, h) { sim.politics.proposeHouse(h); return true; },
  calmed(sim, h) { sim.feelings.feel(h, 'quietEvening'); return true; },
  grave(sim, h, { name, spot }) {
    const g = sim.graves.find((q) => q.name === name && !q.id);
    if (!g) return true;
    if (!sim.plans.free(spot.x, spot.z, HALF) || sim.bodyAt(spot.x, spot.z, 0.7, h)) return 'something is in the way';
    const s = sim.add('grave', spot.x, spot.z, { id: `grave:${sim.ids++}`, rot: spot.rot, name, look: spot.wall ? 'wall' : 'mound' });
    sim.standing.delete(s.id); // nothing of the defences: its loss is no damage
    sim.plans.forget();
    Object.assign(g, { x: spot.x, z: spot.z, wall: spot.wall, id: s.id, by: h.name });
    sim.tally('graves');
    sim.log('life', spot.wall ? `${h.name} put up a cross for ${name} at the wall of the house.` : `${h.name} dug a grave for ${name} behind the house.`, h);
    return true;
  },
};
