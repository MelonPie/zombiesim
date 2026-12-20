#!/usr/bin/env node
// The /battle test without a browser or a model: every tactic on every side, fixed plans.
//   node scripts/battle.mjs [rounds=20] [--zombies 18] [--squad 4] [--tactic swarm] [--obey 1] [--verbose]
// Prints how many zombies did what their leader said, and why the others did not.
// --obey 1 takes their own will away, so that everything left is a mistake.

import { World } from '../server/World.js';
import { BattleController } from '../server/battle.js';
import { generateBattleWorld } from '../shared/worldgen.js';
import { SIDES, TACTICS } from '../server/hordePlans.js';
import { summary, GOOD } from '../server/obedience.js';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
const rounds = +(process.argv[2] || 20) || 20, only = arg('tactic', null), verbose = process.argv.includes('--verbose');
const plans = Array.from({ length: rounds }, (_, r) => [0, 1, 2].map((i) => ({ side: SIDES[(r + i) % 4], tactic: only || TACTICS[(r + i * 2) % 5] })));
const w = new World(1337, { layout: generateBattleWorld(1337), wanderers: false, migration: false, water: false, populate: false });
const c = new BattleController(w, { readCfg: async () => ({ enabled: false }), plans, zombies: +arg('zombies', 18), squad: +arg('squad', 4), obey: +arg('obey', 0.5) });
const all = [], wins = {}; let on = 0, off = 0;
for (let r = 0; r < rounds; r++) {
  while (c.state !== 'result') { c.step(1 / 15); w.events.length = 0; if (c.squad.thinking || Math.random() < 0.05) await null; }
  const res = c.rounds.at(-1); wins[res.winner] = (wins[res.winner] || 0) + 1;
  for (const x of c.last) all.push(x);
  const q = c.squad.score(); on += q.on; off += q.off;
  if (verbose) for (const x of c.last) if (!GOOD.includes(x.verdict) && x.verdict !== 'own will') console.log(`r${r + 1} ${x.side} ${x.tactic}: ${x.verdict} (${x.why}) in=${x.in ? x.in.side + '/' + x.in.way : '-'} gave up at ${x.ended ? `${x.ended.x.toFixed(1)},${x.ended.z.toFixed(1)} after ${x.ended.t.toFixed(0)}s, nearest human ${x.ended.near.toFixed(1)} m` : '-'}`);
  if (r + 1 < rounds) { c.left = 99; c._start(); }
}
const pct = (a, b) => `${b ? Math.round((100 * a) / b) : 0}%`.padStart(4);
const line = (name, recs) => { const s = summary(recs); console.log(`${name.padEnd(8)} obeyed ${pct(s.good, s.n)}, own will ${pct(s.own, s.n)}, mistakes ${pct(s.lost, s.n)} of ${String(s.n).padStart(4)} | ${Object.entries(s.verdicts).filter((e) => e[1]).map((e) => e.join(' ')).join(', ')} | ${Object.entries(s.why).sort((a, b) => b[1] - a[1]).map((e) => e.join(' ')).join(', ')}`); };
for (const t of TACTICS) if (all.some((r) => r.tactic === t)) line(t, all.filter((r) => r.tactic === t));
line('ALL', all);
console.log('winners', wins, '| survivors on post', pct(on, on + off));
