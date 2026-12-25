#!/usr/bin/env node
// The long time simulation without a browser.
//   node scripts/longsim.mjs [days=10] [--runs 5] [--seed 7] [--log] [--kinds wave,death] [--jump 35@4] [--json]   no model, as fast as it goes
//   node scripts/longsim.mjs log [n=80] [--kinds wave,decision]   the log of the run on this machine (data/longsim)
import { LongSim } from '../server/longsim/Sim.js';
import { SIM, dayOf } from '../shared/longsimDefs.js';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
const kinds = arg('kinds', '')?.split(',').filter(Boolean);
const show = (r) => (!kinds.length || kinds.includes(r.kind)) && console.log(`D${r.day} ${r.clock} ${r.kind.padEnd(9)} ${r.who ? `[${r.who}] ` : ''}${r.text}`);
// Start over with the ideas: what became part of the game stays (marked `base`), the rest
// goes. The old file is kept beside it.
if (process.argv[2] === 'reset-ideas') {
  const st = await import('../server/longsim/store.js'), { copyFile } = await import('fs/promises'), { join } = await import('path');
  const { BUILD_RECIPES, CRAFT_RECIPES } = await import('../shared/recipes.js'), { slugOf } = await import('../server/longsim/ideas.js');
  const inGame = new Set([...Object.values(BUILD_RECIPES), ...Object.values(CRAFT_RECIPES)].map((r) => slugOf(r.label)));
  const list = await st.readIdeas(), keep = list.filter((e) => e.def && (e.global === 'on' || (e.status === 'built-in' && inGame.has(slugOf(e.def.name || e.name)))));
  // what the watcher took back stays, so that it does not come again (IdeaBook.banned); an older
  // book has no `banned` yet: there it is every idea that was taken back
  const gone = list.filter((e) => !keep.includes(e) && (e.banned || e.status === 'reverted'));
  await copyFile(join(st.DIR, 'ideas.json'), join(st.DIR, `ideas-before-reset-${new Date().toISOString().slice(0, 10)}.json`));
  await st.writeIdeas([...keep.map((e) => ({ ...e, base: true, status: 'built-in' })), ...gone.map((e) => ({ ...e, banned: true, status: 'reverted' }))]);
  console.log(`kept ${keep.length} as part of the game: ${keep.map((e) => e.name).join(', ')}; never again: ${gone.map((e) => e.name).join(', ') || 'nothing'}; removed ${list.length - keep.length - gone.length}`);
  process.exit(0);
}
// Everything ever taken back, also what an earlier reset-ideas threw away (its copies), is
// remembered as banned. Run it with the server stopped, like reset-ideas.
if (process.argv[2] === 'remember-taken-back') {
  const st = await import('../server/longsim/store.js'), { readdir, readFile } = await import('fs/promises'), { join } = await import('path');
  const list = await st.readIdeas(), have = new Set(list.map((e) => e.id)), out = [];
  for (const e of list) if (e.status === 'reverted' && !e.banned) { e.banned = true; out.push(e.name); }
  for (const f of (await readdir(st.DIR)).filter((x) => x.startsWith('ideas-before-reset-'))) {
    for (const e of JSON.parse(await readFile(join(st.DIR, f), 'utf8'))) {
      if (e.status !== 'reverted' || have.has(e.id)) continue;
      list.push({ ...e, banned: true, base: false }); have.add(e.id); out.push(e.name);
    }
  }
  await st.writeIdeas(list);
  console.log(`never again: ${out.join(', ') || 'nothing new'}`);
  process.exit(0);
}
if (process.argv[2] === 'log') {
  const { readLog, readRun } = await import('../server/longsim/store.js');
  const run = await readRun();
  if (!run) { console.log('no run'); process.exit(0); }
  for (const r of await readLog(run.id, +process.argv[3] || 80)) show(r);
  process.exit(0);
}
const days = +process.argv[2] || 10, runs = +arg('runs', 1), log = process.argv.includes('--log'), json = process.argv.includes('--json');
const ends = [];
for (let r = 0; r < runs; r++) {
  const t0 = performance.now(), sim = new LongSim({ seed: +arg('seed', 7) + r, onLog: log ? show : null });
  const [to, at] = arg('jump', '0@0').split('@').map(Number); // --jump 35@4: go on with attack 35 on day 4
  // for --json: people alive when day 10 begins (0 if it ended before), rounds in store as attack 10
  // begins, and the longest time in days anybody spent at the lowest mood
  // and (#5) the day a house next door was theirs to live in, the day it was voted for, the most people at once
  let crew10 = 0, rounds10 = null, lowest = 0, took = null, voted = null, people = 0;
  const low = new Map(), count = () => {
    people = Math.max(people, sim.crew().length);
    if (voted === null && sim.takeover.on) voted = +(sim.t / SIM.DAY).toFixed(2);
    if (took === null && sim.plans.lived.size) took = +(sim.t / SIM.DAY).toFixed(2);
    if (!crew10 && dayOf(sim.t) >= 10) crew10 = sim.crew().length;
    if (rounds10 === null && sim.wave >= 10) rounds10 = sim._rounds();
    for (const h of sim.crew()) { const d = h.mood < 20 ? (low.get(h.name) || 0) + 1 / 15 : 0; low.set(h.name, d); lowest = Math.max(lowest, d / SIM.DAY); }
  };
  while (!sim.over && sim.t < days * SIM.DAY) { if (to && sim.wave < to && sim.t > at * SIM.DAY) sim.wave = to; sim.step(1 / 15); sim.world.events.length = 0; if (json) count(); }
  if (json) {
    const T = sim.tallies;
    console.log(JSON.stringify({ seed: sim.seed, days: +(sim.t / SIM.DAY).toFixed(2), alive: sim.crew().length, took, voted, people, crew10, rounds10, lowest: +lowest.toFixed(2), waves: sim.wave, dead: (sim.dead || []).map(({ name, day, how }) => ({ name, day, how })), panic: T.panic || 0, panicDeaths: T.panicDeaths || 0, personal: T.personal || 0, talks: T.talks || 0, thefts: T.thefts || 0, tallies: T }));
    continue;
  }
  const t = sim.stock.total(), T = sim.tallies;
  if (process.argv.includes('--why')) console.log(Object.entries(T).filter(([k]) => k.startsWith('failed:')).sort((a, b) => b[1] - a[1]).slice(0, 12));
  ends.push(sim.over ? sim.t / SIM.DAY : Infinity);
  console.log(`seed ${sim.seed}: ${sim.over ? `DEAD day ${dayOf(sim.t)}` : `alive after ${days} days`}, ${sim.wave} attacks, crew ${sim.crew().length}, died ${(sim.dead || []).map((d) => `${d.name} d${d.day} ${d.how}`).join(', ') || 'nobody'} | kills ${T.kills || 0} wall ${Math.round(sim.plans.share() * 100)}% lost ${sim.lost.size} traps ${sim.countOf('spikes')} beds ${sim.countOf('bed')} gardens ${sim.countOf('garden')} chests ${sim.countOf('chest')} towers ${sim.countOf('tower')} | jobs ${T.jobs} failed ${T.failed || 0} | ${JSON.stringify(t)} rounds ${sim._rounds()} | ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}
if (runs > 1) console.log(`${ends.filter((e) => e === Infinity).length} of ${runs} still alive; the others lasted ${ends.filter((e) => e !== Infinity).map((e) => e.toFixed(1)).join(', ')} days`);
