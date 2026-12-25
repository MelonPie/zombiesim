// What needs doing, and how urgently. Every job somebody could take gets a score of 0 to
// 100; the settlement would do fine on these alone. The leader's focus shifts them, and
// each survivor picks from the top of their own list (minds.js). From URGENT up nobody is
// asked: that is blood, hunger and holes in the wall.

import { SIM, BUILD, SIDES, PER_BARREL, phaseOf, dayOf, isNight, foodPoints } from '../../shared/longsimDefs.js';
import { sideVec } from '../hordePlans.js';
import { FX } from './ideas.js';
import { WEAPONS } from '../../shared/constants.js';
import { makeJob } from './jobs.js';
import { sizeOfAll } from './stock.js';
import { woodsEmpty } from './hunt.js';
import { openGrave } from './personal.js';

export const URGENT = 78;
// What somebody who sulks still does: look after themselves, nothing for the group (politics.js).
export const SELF_CARE = ['bandage', 'eat', 'drink', 'treat', 'sleep', 'refresh', 'gear', 'store', 'rest'];
export const FOCUS = {
  food: ['plant', 'harvest', 'build:garden', 'loot', 'collect', 'hunt', 'cook', 'build:campfire'], walls: ['build:palisade', 'build:loophole', 'build:gate', 'reinforce', 'repair'],
  traps: ['build:spikes', 'build:barricade'], ammo: ['craft:bullet', 'craft:arrow', 'loot', 'collect'], water: ['build:rainbarrel', 'drink'], medicine: ['craft:bandage', 'craft:medkit', 'treat', 'bandage'],
  beds: ['build:bed', 'sleep'], storage: ['build:chest', 'organize', 'store'], wood: ['chop', 'clear', 'planttree'], loot: ['loot', 'collect'],
  repairs: ['repair', 'reinforce'], weapons: ['craft:crossbow', 'craft:pistol', 'craft:rifle', 'craft:bat'], watch: ['guard'], light: ['build:torch'], towers: ['build:tower'],
};
const ROLE = { guard: ['guard', 'craft:bullet', 'craft:arrow'], builder: ['build', 'repair', 'reinforce', 'chop', 'clear'], medic: ['bandage', 'treat', 'craft:bandage', 'craft:medkit'], farmer: ['plant', 'harvest', 'cook', 'planttree', 'clear', 'build:garden'], scout: ['loot', 'collect', 'hunt'], crafter: ['craft', 'organize', 'build:bed', 'build:chest'] };
const fits = (list, key) => list.some((k) => key === k || key.startsWith(`${k}:`));

const OUTDOORS = ['loot', 'hunt', 'collect', 'chop', 'clear', 'planttree'];

export function propose(sim, h) {
  const out = [], st = sim.stock, t = st.total(), n = (id) => t[id] || 0, crew = sim.crew(), people = crew.length;
  const { step, done: doneSteps, order } = planStep(sim);
  const foodDays = foodPoints(t) / (Math.max(1, people) * 67);
  const night = isNight(sim.t), ph = phaseOf(sim.t), eta = sim.expected(); // s until they reckon with the next attack
  const doing = (kind, what) => crew.filter((o) => o !== h && o.job?.do === kind && (!what || o.job.what === what)).length;
  // the same, with what waits on a workbench: once it lies there it counts, whoever is at it
  const making = (what) => crew.filter((o) => o !== h && o.job?.do === 'craft' && o.job.what === what && !o.job.lot).length + sim.benchWork(what).length;
  // while water is short, metal is for rain barrels
  const barrels = sim.barrels().length, dry = barrels < Math.ceil((people + 1) / PER_BARREL); // one spare head
  const metalOf = (s) => (s.do === 'build' ? sim.buildRecipe(s.what) : s.do === 'craft' ? sim.craftRecipe(s.what) : null)?.cost.metal || (s.do === 'reinforce' ? 3 : 0);
  // with raw meat in the stores what is left of wood and metal is for the first fire, then for cooking:
  // walls and bullets took every plank as it came in, and the meat of three deer lay there for days
  const fireCost = n('rawmeat') >= 2 ? (sim.countOf('campfire') ? { wood: 2 } : BUILD.campfire.cost) : null;
  const costOf = (s) => (s.do === 'build' ? sim.buildRecipe(s.what) : s.do === 'craft' ? sim.craftRecipe(s.what) : null)?.cost || {};
  const weak = h.bleeding || h.hp < h.maxHp * 0.4; // nobody goes out like that
  const add = (score, spec, why) => {
    if (score <= 0 || (weak && OUTDOORS.includes(spec.do))) return;
    if (dry && spec.what !== 'rainbarrel' && metalOf(spec) && n('metal') < metalOf(spec) + BUILD.rainbarrel.cost.metal) return;
    if (fireCost && score < URGENT && spec.what !== 'campfire' && spec.do !== 'cook' && Object.entries(fireCost).some(([id, q]) => costOf(spec)[id] && n(id) < costOf(spec)[id] + q)) return;
    const key = spec.what ? `${spec.do}:${spec.what}` : spec.do;
    if (sim.avoid.get(`${h.id}:${key}`) > sim.t) return;
    if (score < URGENT) {
      const f = sim.focus.findIndex((x) => FOCUS[x] && fits(FOCUS[x], key));
      if (f >= 0) score += Math.max(3, 14 - f * 4);
      // the order of the defence plan: what comes now first, what comes later waits
      const st = spec.do === 'build' && STEP_OF[spec.what];
      // (what keeps them alive is not held back: water when it is short, beds and gardens when needed)
      const need = (st === 'barrels' && dry) || (st === 'gardens' && foodDays < 2) || (st === 'beds' && night);
      if (st && step) { const at = order.indexOf(st); if (st === step.step && (!step.side || !spec.where || spec.where === step.side)) score += 18; else if (at > order.indexOf(step.step) && !doneSteps.has(st) && !need) score -= 10; }
      if (fits(ROLE[h.role] || [], key)) score += 7;
      // what a friend is doing pulls a little (politics.js: relations)
      if (crew.some((o) => o !== h && o.job && sim.politics.likes(h, o) > 0.3 && (o.job.what ? `${o.job.do}:${o.job.what}` : o.job.do) === key)) score += 4;
      // and what somebody they resent is doing pushes them off
      if (crew.some((o) => o !== h && o.job && sim.politics.likes(h, o) < -0.3 && (o.job.what ? `${o.job.do}:${o.job.what}` : o.job.do) === key)) score -= 6;
      score = Math.min(score, URGENT - 1);
    }
    out.push({ score, key, spec: { ...spec, why, ...(score >= URGENT ? { force: true } : {}) } }); // what cannot wait does not wait for the light either
  };

  // ---- the body ----
  if (h.bleeding) add(99, { do: 'bandage' }, 'I am bleeding');
  // friends first (politics.js: what they think of each other)
  for (const o of crew) if (o !== h && o.bleeding && !o.job?.claims?.includes(`blood:${o.id}`)) add((h.role === 'medic' ? 94 : 82) + sim.politics.likes(h, o) * 4, { do: 'bandage', who: o.name }, `${o.name} is bleeding`);
  if (h.hunger < 70) add(h.hunger < 22 ? 97 : h.hunger < 42 ? 86 : h.hunger < 55 ? 52 : 20, { do: 'eat' }, 'I am hungry');
  if (h.thirst < 72) add(h.thirst < 22 ? 98 : h.thirst < 42 ? 87 : h.thirst < 55 ? 54 : 22, { do: 'drink' }, 'I am thirsty');
  if (h.rest < 45 && !(h.restedAt > sim.t - 300)) add(night ? 30 : 63, { do: 'refresh' }, 'my legs are tired');
  if (h.hp < h.maxHp * 0.5) add(84, { do: 'treat' }, 'I am wounded');
  for (const o of crew) if (o !== h && o.hp < o.maxHp * 0.4) add(h.role === 'medic' ? 80 : 60, { do: 'treat', who: o.name }, `${o.name} is badly hurt`);
  const owed = night && h.owes?.find((p) => p.kind === 'watch'); // promised somebody to take theirs (talks.js)
  if (owed && !owed.done) add(URGENT - 1, { do: 'guard' }, `I promised ${owed.to} to take their watch`);
  const onWatch = h.punished?.how === 'watch' && night && !crew.some((o) => o.owes?.some((p) => p.kind === 'watch' && p.to === h.name)); // the leader's punishment: the night on the wall
  if (onWatch) add(URGENT - 1, { do: 'guard' }, `${h.punished.by} gave me the night watch`);
  if (night) add(h.rest < 80 ? Math.min(90, 101 - h.rest * 0.55) - (eta < 60 ? 25 : 0) - (onWatch || (owed && !owed.done) ? 45 : 0) : 0, { do: 'sleep' }, 'it is night and I am tired');
  else if (h.rest < 45) add(h.rest < 18 ? 88 : h.rest < 30 ? 66 : 25, { do: 'sleep' }, 'I can hardly keep my eyes open');
  if (sizeOfAll(h.cargo) > 0) add(79, { do: 'store' }, 'my hands are full');
  const gear = sim.gearFor(h);
  if (gear.length) add(gear.some(([id]) => WEAPONS[id] || id === 'bullet' || id === 'arrow') ? 81 : 56, { do: 'gear' }, 'I need equipment');

  // ---- damage ----
  const broken = [...sim.world.doors.values()].some((d) => d.broken && sim.plans.livedIds().includes(d.buildingId));
  if (broken || sim.holes.length) add(80, { do: 'repair' }, broken ? 'a house door is gone' : 'there are holes in the house');
  const lost = [...sim.lost].filter((id) => !sim.world.structures.has(id));
  if (lost.length) for (const side of new Set(lost.map((id) => id.split(':')[1]))) add(80 - doing('build') * 2, { do: 'repair', where: side }, `the ${side} wall has holes`);
  const hurt = [...sim.world.structures.values()].filter((s) => !s.town && s.maxHp && s.hp < s.maxHp * 0.7 && s.type !== 'sapling' && (!sim.plans.beyond(s.x, s.z, 0.6) || sim.safeOut())).length;
  if (hurt) add(Math.min(66, 46 + hurt * 3) - doing('repair') * 12, { do: 'repair' }, 'the walls took damage');

  // ---- what lies around ----
  const drops = [...sim.map.drops].filter((id) => !(sim.avoid.get(id) > sim.t)).length; // what somebody saw
  const safeOut = eta > 45 && !sim.danger();
  if (drops && safeOut) add((night ? 48 : 70) + Math.min(6, drops) - doing('collect') * 9, { do: 'collect' }, 'the dead left things behind');

  // ---- the house next door ---- (takeover.js)
  const T = sim.takeover, walling = T.stage === 'wall' && !sim.plans.enclosed()?.inside(T.house.pos.x, T.house.pos.z); // the new wall lies outside the one that holds
  if (T.stage === 'search' && !night && safeOut && T.house.containers.some((c) => !c.searched)) add(72 - doing('loot') * 9, { do: 'loot', where: String(T.house.number) }, 'it is going to be ours');
  if (T.stage === 'door') add(76 - doing('backdoor') * 60, { do: 'backdoor' }, 'the new house needs a way to the gardens');
  if (T.stage === 'furnish') {
    if (T.stands('bed') + doing('build', 'bed') < Math.max(2, T.movers())) add(74 - doing('build', 'bed') * 10, { do: 'build', what: 'bed', house: T.id }, 'somebody has to sleep there');
    if (!T.stands('chest')) add(73 - doing('build', 'chest') * 40, { do: 'build', what: 'chest', house: T.id }, 'the new house needs a chest');
  }
  if (sim.plans.lived.size && doing('movechest') < 1) add(45, { do: 'movechest' }, 'the old chests are full, the new house has room');

  // ---- supplies ----
  if (!sim.benchFor(h)) add(77, { do: 'build', what: 'bench' }, 'we need a workbench');
  const days = foodPoints(t) / (people * 67); // how long the food lasts
  if (sim.jarRoom() - (sim.jarWater || 0) >= 1 && sim.barrels().some((b) => b.water >= 80) && !doing('filljars')) add(58, { do: 'filljars' }, 'the barrel is full, water for dry days');
  if (dry) add((barrels * PER_BARREL < people * 0.75 ? 77 : 62) - doing('build', 'rainbarrel') * 30, { do: 'build', what: 'rainbarrel' }, 'there is not enough water for everybody');
  const gardens = sim.gardens(), sown = gardens.filter((g) => g.sown).length;
  if (gardens.some((g) => g.sown && (g.crop || 0) >= 3)) add(days < 1 ? 77 : days > 6 ? 30 : 67, { do: 'harvest' }, 'the strawberries are ripe');
  if (n('seed') && sown < gardens.length) add(days > 5 ? 12 : days > 3 ? 40 : 68, { do: 'plant' }, 'a bed is empty');
  if (gardens.length < Math.min(8, Math.ceil(people * 0.9)) && (n('seed') > 0 || gardens.length < 2) && gardens.length - sown < 2) add(gardens.length < 2 ? 64 : 50, { do: 'build', what: 'garden' }, 'we have to grow our own food');

  if (n('rawmeat')) {
    const fires = sim.countOf('campfire');
    if (fires) add((days < 2 ? 68 : 50) - doing('cook') * 20, { do: 'cook' }, 'raw meat feeds nobody');
    if (fires < (people >= 8 ? 2 : 1)) add((fires ? 40 : n('rawmeat') > 2 ? 74 : 66) - doing('build', 'campfire') * 40, { do: 'build', what: 'campfire' }, 'we need a fire to cook the meat');
  }
  if (n('hide') >= 3 && n('vest') + crew.filter((o) => o.worn?.vest).length < people) add(40 - making('vest') * 20, { do: 'craft', what: 'vest' }, 'leather keeps teeth out');

  const standing = sim.world.trees.length - sim.world.destroyedTrees.size;
  const closed = sim.plans.share(), want = closed < 1 || sim.plans.outerShare() < 1 ? 45 : 30;
  // what stands in the gardens is nearer than any forest, and the ground is wanted
  const wild = [...sim.world.structures.values()].some((s) => s.clear);
  const dear = walling && n('wood') < 16 ? 8 : 0; // the old wall is not to be had for it
  if (wild && !night && safeOut) add(dear + (n('wood') < 8 ? 72 : n('wood') < 20 ? 61 : n('wood') < want ? 48 : 16) - doing('clear') * 12, { do: 'clear' }, 'the old hedges give wood, and we need the ground');
  if (!night && safeOut && standing > 5) add(dear + (n('wood') < 8 ? 69 : n('wood') < 20 ? 58 : n('wood') < want ? 46 : n('wood') < want * 1.8 ? 22 : 0) - doing('chop') * 9, { do: 'chop', count: 3 }, 'we are short of wood');
  if (!night && safeOut && n('sapling')) add(standing < 50 ? 60 : 47, { do: 'planttree', count: 3 }, 'the forest has to grow back');

  // what somebody was called away from, and a second pair of hands where there is much left
  for (const s of sim.world.structures.values()) if (s.work) {
    const at = sim.atBench(s, h), left = sim.workLeft(s);
    if (!at) add(72, { do: 'finish' }, s.work.jobs[0] ? `${s.work.jobs[0].name.toLowerCase()} lies unfinished on the workbench` : 'something finished lies on the workbench');
    else if (at === 1 && left > 30) add(45, { do: 'finish' }, 'two at the workbench are twice as fast');
  }

  const arrows = crew.some((o) => (o.belt || []).some((s) => s?.id === 'crossbow'));
  const rounds = n('bullet') + crew.reduce((m, o) => m + (o.belt || []).reduce((k, s) => k + (s?.id === 'bullet' ? s.qty : 0), 0), 0);
  const perHead = rounds / Math.max(1, crew.filter((o) => sim.gunOf(o)).length);
  if (n('metal') >= 2) add((perHead < 25 ? 76 : perHead < 45 ? 66 : perHead < 80 ? 42 : perHead < 130 ? 18 : 0) - making('bullet') * 25, { do: 'craft', what: 'bullet', count: Math.min(5, Math.floor(n('metal') / 2)) }, 'we must not run out of bullets');
  if (arrows) add(n('arrow') < 20 ? 62 : n('arrow') < 50 ? 34 : 0, { do: 'craft', what: 'arrow', count: 3 }, 'the crossbow needs arrows');
  if (n('cloth') >= 2) add((n('bandage') < 2 ? 70 : n('bandage') < people ? 50 : n('bandage') < people * 2 ? 24 : 0) - making('bandage') * 40, { do: 'craft', what: 'bandage', count: 2 }, 'we need bandages');
  if (n('medkit') < 2) add(34, { do: 'craft', what: 'medkit' }, 'a medkit in reserve');
  const unarmed = crew.filter((o) => !sim.gunOf(o)).length - n('pistol') - n('rifle') - n('crossbow');
  if (unarmed > 0 && perHead > 18) { add(57, { do: 'craft', what: 'pistol' }, 'not everybody has a gun'); if (!arrows) add(50, { do: 'craft', what: 'crossbow' }, 'a crossbow saves bullets'); }
  if (crew.some((o) => !(o.belt || []).some((s) => s && WEAPONS[s.id]))) add(60, { do: 'craft', what: 'bat' }, 'somebody has no weapon at all');

  // a grave, by whoever was closest to them. Everyday work runs at 70 to 77: below that it would never be dug
  const grave = !night && safeOut && openGrave(sim, h);
  if (grave) add(URGENT - 1, { do: 'dig' }, `${grave.name} should not lie there like that`);

  // ---- the place ----
  const beds = sim.countOf('bed');
  if (beds < people) add((ph > 0.5 ? 74 : 72) - doing('build', 'bed') * 14, { do: 'build', what: 'bed' }, 'not everybody has a bed');
  else if (beds === people && people < SIM.CREW_MAX && foodDays > 2 && closed >= 0.9) add(60 - doing('build', 'bed') * 40, { do: 'build', what: 'bed' }, 'somebody may come and need a bed');
  const full = st.fullness();
  if (full > 0.8) add(full > 1 ? 71 : 60, { do: 'build', what: 'chest' }, 'the chests are full');
  if (st.misplaced().length > 2 || st.chests().some((c) => !c.label)) add(30, { do: 'organize' }, 'the stores are a mess');
  // the wall: gates first, then the sides they expect to be attacked from
  const gaps = sim.plans.openSlots(null, sim.lost);
  if (gaps.length && !(walling && (night || !safeOut))) {
    const rank = [...SIDES].sort((a, b) => sim.threatOf(b) - sim.threatOf(a)), busy = doing('build');
    rank.forEach((side, i) => {
      const s = sim.plans.side(side);
      if (s.share >= 1) return;
      add(57 - i * 3 + s.share * 7 - busy, { do: 'build', what: 'palisade', where: side, count: 5 }, s.share ? `the ${side} wall is not finished` : `the ${side} side is open`);
    });
    const gate = gaps.find((s) => s.kind === 'gate');
    if (gate && closed > 0.85) add(64, { do: 'build', what: 'gate', where: gate.side }, 'the wall needs its gate');
  }
  if (!night && safeOut) rankTraps(sim, add, closed, n, doing);
  if (!night && safeOut && closed >= 1 && sim.plans.outerShare() < 1) add(n('wood') > 20 ? 45 - doing('build', 'barricade') * 6 : 24, { do: 'build', what: 'barricade', where: [...SIDES].sort((a, b) => (sim.threatOf(b) - sim.threatOf(a)) * 0.2 + sim.plans.outerShare(b) - sim.plans.outerShare(a))[0], count: 5 }, 'a second ring keeps them away from the wall');
  if (!night) add(26 - (h.drill || 0), { do: 'train' }, 'a steady hand saves bullets');
  const dark = sim.darkSides().length;
  if (sim.countOf('torch') < Math.min(16, 3 + people)) add(Math.min(66, (closed > 0.5 ? 42 : 34) + dark * 6) - doing('build', 'torch') * 10, { do: 'build', what: 'torch' }, dark ? `it is dark at the ${sim.darkSides().join(' and ')} wall at night` : 'more light, so that we see them coming');
  // the house: more rooms when the bedroom is full
  if (closed >= 0.9 && sim.countOf('bed') >= 6 && (people >= 6 || sim.stock.fullness() > 0.9) && n('wood') > 20) add(50 - doing('annex') * 20, { do: 'annex' }, 'the house is too small for all of us');
  // something that stands in the wrong place is moved: torn down, built again where it belongs
  for (const s of sim.world.structures.values()) {
    if ((s.effect === 'water' || ['compostbin', 'scarecrow'].includes(s.type)) && sim.gardens().length && !sim.gardens().some((g) => Math.hypot(g.x - s.x, g.z - s.z) < 6)) { add(42, { do: 'demolish', what: s.id, why: 'it stood too far from the strawberry beds' }, 'it does nothing so far from the beds'); break; }
  }
  // what is left of an older plan comes down once the wall of this one is closed, or before
  // that when the wood for the new wall is missing: the side the last attack came from last
  const short = closed < 0.97 && n('wood') < 10;
  const obsolete = [...sim.obsolete].filter((id) => !(T.keepsOld && id.startsWith('ring:'))), between = T.stage === 'door'; // the old wall stands until the new one is closed
  if (obsolete.length && (closed >= 0.97 || short || between) && !night) {
    const last = sim.waves.at(-1)?.sides?.[0], far = (s) => (last ? -Math.hypot(s.x - sideVec(last).x * 30, s.z - sideVec(last).z * 30) : 0);
    const taken = (s) => crew.some((o) => o !== h && o.job?.claims?.includes(s.id)); // several can tear down, one piece each
    const old = obsolete.map((id) => sim.world.structures.get(id)).filter((s) => s && !taken(s)).sort((a, b) => (between ? T.far(a) - T.far(b) : far(a) - far(b)) || Math.hypot(a.x - h.x, a.z - h.z) - Math.hypot(b.x - h.x, b.z - h.z))[0];
    // a side the plan has no wall on any more: nothing new to wait for, they decided to take it away
    const gone = old && /^(ring|front|outer):/.test(old.id) && !sim.plans.side(old.id.split(':')[1]).walled && !(old.id.startsWith('front:') && sim.plans.plan.traps.sides.includes(old.id.split(':')[1])) && !(old.id.startsWith('outer:') && sim.plans.plan.outer?.sides.includes(old.id.split(':')[1]));
    if (old) add(between ? 75 - doing('demolish') * 5 : (short ? 60 : gone ? 56 : 44) - doing('demolish') * (gone ? 3 : 10), { do: 'demolish', what: old.id, why: short ? 'wood for the new wall' : gone ? 'the plan has nothing there any more' : 'it is not part of the plan any more' }, short ? 'the new wall needs the wood of the old' : gone ? 'we decided to take it down' : 'the old wall is in the way of the new plan');
    else if (![...sim.obsolete].some((id) => sim.world.structures.has(id))) sim.obsolete.clear();
  }
  if (closed >= 1 && n('metal') > (sim.wave >= SIM.BRUTES - 2 ? 5 : 14) && n('nails') > 10) add(sim.wave >= SIM.BRUTES - 2 ? 56 : 36, { do: 'reinforce' }, 'metal makes the wall twice as strong');
  if (closed > 0.6 && n('electronics') >= 4) add(48, { do: 'build', what: 'tower' }, 'a tower shoots by itself');
  for (const d of sim.ideas.values()) {
    if (d.kind === 'structure') { if (sim.countOf(d.id) < Math.min(d.max, FX[d.effect].max, d.on === 'front' ? 4 : 2)) add(61, { do: 'build', what: d.id, count: 2 }, `we wanted a ${d.name.toLowerCase()}`); }
    else if (n(d.id) + crew.filter((o) => o.worn?.[d.id]).length < (FX[d.effect].want || Math.min(people, FX[d.effect].wear ? 8 : 4))) add(46, { do: 'craft', what: d.id }, `we wanted a ${d.name.toLowerCase()}`);
  }

  // ---- out there ----
  const fit = h.hp > h.maxHp * 0.65 && h.hunger > 25 && h.rest > 22 && !h.bleeding, away = crew.filter((o) => o.job?.out && (o.job.do === 'loot' || o.job.do === 'hunt')).length;
  if (!night && ph < 0.62 && eta > 130 && fit && !sim.danger() && away < Math.max(1, Math.floor(people / 2))) {
    const need = (days < 1.5 ? 12 : 0) + (perHead < 40 && n('metal') < 8 ? 9 : 0) + (n('cloth') < 4 ? 4 : 0) + (dry && n('metal') < 4 ? 20 : 0) + (n('seed') < 1 && sown < 2 ? 5 : 0);
    add(50 + need - away * 4, { do: 'loot' }, days < 1.5 ? 'we are running out of food' : 'the houses still have things we need');
  }
  if (!night && ph < 0.62 && eta > 130 && fit && !sim.danger() && sim.gunOf(h) && away < Math.max(1, Math.floor(people / 2))) {
    const known = Object.keys(sim.map.animals).length;
    // the work around the house runs at 70 and more all day: 44 as first planned was never reached.
    // Every round shot out there is missing at the wall, so not while they are short.
    // Never urgent, though: that would send them out whatever the hour (`force`)
    const longAgo = !Object.values(sim.map.grounds).some((d) => d >= dayOf(sim.t)); // nobody was out hunting today
    // Food for days and only a few attacks' worth of rounds: then the hours are for metal and bullets. Without
    // this they had half the rounds of a settlement that does not hunt by the tenth attack, and fell earlier.
    // Not before the first meat was cooked: they have to find out what hunting is worth.
    const spare = sim.tallies.cooked && perHead < 80 && days > (longAgo ? 6 : 1.5) ? 24 : 0;
    add(woodsEmpty(sim) && !known ? 5 : Math.min(URGENT - 2, 56 + (longAgo ? 10 : 0) + (days < 1.5 ? 14 : 0) + (known ? 6 : 0) - (closed < 0.85 ? 12 : 0) - (perHead < 25 ? 30 : perHead < 35 ? 10 : 0) - spare - away * 4), { do: 'hunt' }, known ? 'somebody saw animals out there' : 'there may be deer in the woods');
  }
  if (sim.plans.livedIds().some((id) => sim.homes.building(id).containers.some((c) => !c.searched))) add(73, { do: 'loot', where: 'home' }, 'there are still unopened cupboards in our own house');
  const watch = doing('guard'), ruleWatch = sim.rules.has('watch');
  if (night && ruleWatch && watch < ruleWatch.n) add(URGENT - 1, { do: 'guard' }, `our rule: ${ruleWatch.text}`);
  else if (!watch) add(night ? 74 : ph > 0.7 ? 62 : 22, { do: 'guard' }, 'somebody has to keep watch');
  add(6, { do: 'rest' }, h.sulk && sim.t < h.sulk.until ? 'I am not lifting a finger for them' : 'nothing urgent');
  // what the plan has next is always on the list, even where the rules above would wait
  if (step && !out.some((o) => o.spec.do === 'build' && STEP_OF[o.spec.what] === step.step)) {
    const what = { wall: 'palisade', gates: 'gate', traps: 'spikes', outer: 'barricade', gardens: 'garden', barrels: 'rainbarrel', towers: 'tower', torches: 'torch', beds: 'bed' }[step.step];
    if (what && !(step.step === 'traps' && (night || !safeOut)) && !(step.step === 'outer' && (night || !safeOut))) add(52 - doing('build', what) * 8, { do: 'build', what, ...(step.side ? { where: step.side } : {}), count: ['wall', 'traps', 'outer'].includes(step.step) ? 5 : 1 }, `the plan says: ${step.step}${step.side ? ` ${step.side}` : ''} now`);
  }
  if (h.sulk && sim.t < h.sulk.until) return out.filter((o) => SELF_CARE.includes(o.spec.do) && !o.spec.who).sort((a, b) => b.score - a.score); // sulking
  return out.sort((a, b) => b.score - a.score);
}

// Which build belongs to which step of the defence plan (defence.js STEPS).
const STEP_OF = { palisade: 'wall', loophole: 'wall', gate: 'gates', spikes: 'traps', barricade: 'outer', garden: 'gardens', rainbarrel: 'barrels', tower: 'towers', torch: 'torches', bed: 'beds' };
// The first step of the plan's order that is not done yet, and which are.
export function planStep(sim) {
  const P = sim.plans, plan = P.plan, people = sim.crew().length, built = (l) => (l.length ? l.filter((s) => P.at(s)).length / l.length : 1);
  const isDone = ({ step, side }) => {
    switch (step) {
      case 'wall': return side ? P.side(side).share >= 0.97 : P.share() >= 0.97;
      case 'gates': return P.gates.every((g) => P.at(g.slot));
      case 'traps': return built(P.front.filter((s) => !side || s.side === side)) >= 0.85;
      case 'outer': return built(P.outer.filter((s) => !side || s.side === side)) >= 0.9;
      case 'gardens': return sim.gardens().length >= Math.min(P.Y.garden.length || 8, Math.max(2, Math.ceil(people * 0.9)));
      case 'barrels': return sim.barrels().length * PER_BARREL >= people;
      case 'towers': return sim.countOf('tower') >= plan.towers.length;
      case 'torches': return !sim.darkSides().length;
      case 'beds': return sim.countOf('bed') >= people;
      default: return true;
    }
  };
  // once done, a step stays done until it falls well back: every night costs the wall a few
  // pieces (repairs see to those), and at 97% the traps after it never came (headless runs)
  const fell = ({ step, side }) => {
    switch (step) {
      case 'wall': return (side ? P.side(side).share : P.share()) < 0.8;
      case 'traps': return built(P.front.filter((s) => !side || s.side === side)) < 0.5;
      case 'outer': return built(P.outer.filter((s) => !side || s.side === side)) < 0.5;
      case 'gates': return P.gates.length > 0 && !P.gates.some((g) => P.at(g.slot)); // no gates planned: nothing to fall back from
      default: return !isDone({ step, side });
    }
  };
  if (P._latch?.plan !== plan) P._latch = { plan, keys: new Set() };
  const keys = P._latch.keys, key = (o) => `${o.step}:${o.side || ''}`;
  const order = plan.order.map((o) => o.step), done = new Set();
  let step = null;
  for (const o of plan.order) {
    const ok = keys.has(key(o)) ? !fell(o) : isDone(o);
    if (ok) keys.add(key(o)); else keys.delete(key(o));
    if (ok) { if (!o.side) done.add(o.step); } else if (!step) step = o;
  }
  return { step, done, order };
}

function rankTraps(sim, add, closed, n, doing) {
  const side = sim.worstSide(), traps = sim.plans.side(side).traps, goal = Math.min(20, 4 + sim.wave * 0.8);
  if (traps < goal) add((closed >= 1 ? 50 : closed > 0.5 ? 42 : 30) - doing('build', 'spikes') * 8 - (n('wood') < 12 ? 15 : 0), { do: 'build', what: 'spikes', where: side, count: 4 }, `traps in front of the ${side} wall`);
}

// The best job that can really be done, with the list it was picked from.
export function pickJob(sim, h, { min = 0, skip = 0 } = {}) {
  let left = skip;
  for (const p of propose(sim, h)) {
    if (p.score < min) return null;
    const r = makeJob(sim, h, { ...p.spec, by: 'self' });
    if (r.job && left-- <= 0) return { ...p, job: r.job };
  }
  return null;
}
// Up to `n` different things worth doing right now, for the model to choose from.
export function choices(sim, h, n = 5) {
  const out = [];
  for (const p of propose(sim, h)) { if (out.length >= n) break; if (!makeJob(sim, h, p.spec).no) out.push(p); }
  return out;
}
