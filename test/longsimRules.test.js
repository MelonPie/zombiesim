import test from 'node:test';
import assert from 'node:assert/strict';
import { LongSim } from '../server/longsim/Sim.js';
import { propose } from '../server/longsim/autopilot.js';
import { makeJob } from '../server/longsim/jobs.js';
import { leaderCamp } from './longsimHelpers.js';
import { SIM } from '../shared/longsimDefs.js';

// everybody answers the open round (answers[name] or agree), then the rules are ticked once
const answerAll = (sim, answers = {}) => { const R = sim.rules; R.answer(sim.crew().map((h) => ({ who: h.name, ...(answers[h.name] || { agree: true, text: 'fine' }) }))); R.tick(); };
const night = (sim) => { while (!(((sim.t / SIM.DAY + SIM.START) % 1) > SIM.DUSK + 0.05)) sim.t += 10; };

test('a rule is a rule only when everybody agrees; an objection rewrites it', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), R = sim.rules, [a, b] = sim.crew();
  assert.equal(R.propose(a, { text: 'Who refuses twice keeps the night watch.' }), null);
  answerAll(sim, { [b.name]: { agree: false, text: 'three times, not twice' } });
  assert.equal(R.list.length, 0);
  assert.equal(R.talk.round, 2);
  assert.match(R.talk.text, /three/i);
  answerAll(sim);
  assert.equal(R.list.length, 1);
  assert.deepEqual([R.list[0].kind, R.list[0].n, R.list[0].x], ['punishLadder', 3, 'watch']);
  assert.ok(sim.rows.some((r) => r.kind === 'politics' && /rule/i.test(r.text)));
});

test('four rounds without agreement: dropped, and not again for two days', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), R = sim.rules, [a, b] = sim.crew(), text = 'Nobody goes outside the walls at night.';
  R.propose(a, { text });
  for (let i = 0; i < 4; i++) answerAll(sim, { [b.name]: { agree: false, text: 'never, we need wood' } });
  assert.equal(R.talk, null); assert.equal(R.list.length, 0);
  assert.match(R.propose(a, { text }), /two days|again/);
  sim.t += 2.1 * SIM.DAY;
  assert.equal(R.propose(a, { text }), null);
});

test('at most five; a sixth replaces one; rules can be changed and dropped', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), R = sim.rules, a = sim.crew()[0];
  for (const t of ['We eat together in the evening.', 'Nobody goes looting alone.', 'At least two on watch at night.', 'Nobody is banished.', 'We choose our leader again every four days.']) { R.propose(a, { text: t }); answerAll(sim); }
  assert.equal(R.list.length, 5);
  assert.match(R.propose(a, { text: 'Whoever finds medicine shares it.' }), /five/);
  assert.equal(R.propose(a, { text: 'Whoever finds medicine shares it.', replace: 1 }), null); answerAll(sim);
  assert.equal(R.list.length, 5); assert.match(R.list[0].text, /medicine/);
  R.propose(a, { drop: 2 }); answerAll(sim);
  assert.equal(R.list.length, 4);
  assert.ok(R.done.some((d) => /looting alone/.test(d.text)), 'the old ones are remembered');
});

test('the code holds them to the rules it can read', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 }), 6), R = sim.rules, P = sim.politics, [a, b] = sim.crew();
  const make = (t) => { R.propose(a, { text: t }); answerAll(sim); return R.list.at(-1); };
  assert.equal(make('Nobody goes outside the walls at night.').kind, 'curfew');
  night(sim); assert.equal(sim._mayLeave({ do: 'collect' }), false, 'curfew'); // (looting at night is never allowed anyway)
  assert.equal(make('Nobody is ever banished.').kind, 'punishCap');
  b.refused = 3; assert.match(P.punish(sim.boss(), b, 'banish'), /rule/);
  assert.equal(make('A new defence plan needs all of our votes.').kind, 'planVote');
  assert.equal(R.has('planVote').n, 100);
});

test('no rule switches off eating or defending', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), R = sim.rules, a = sim.crew()[0];
  R.propose(a, { text: 'Nobody eats before the wall stands.' }); answerAll(sim);
  assert.equal(R.list[0].kind, null, 'words only');
  a.hunger = 10;
  assert.ok(propose(sim, a).some((o) => o.spec.do === 'eat'));
});

test('a silent voter counts by instinct, the discussion never stays open', async () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), R = sim.rules, a = sim.crew()[0];
  sim.minds = { offline: false, spare: () => true, urge() {}, ruleRound: async (talk, voters) => voters.map((v, i) => (i === 1 ? null : { who: v.name, agree: true, text: 'yes' })), ruleRewrite: async () => null, ruleJudge: async () => null };
  R.propose(a, { text: 'We eat together in the evening.' });
  await new Promise((r) => setTimeout(r, 5));
  for (let i = 0; i < 6 && R.talk; i++) { R.tick(); await new Promise((r) => setTimeout(r, 5)); }
  assert.equal(R.talk, null, 'it ended');
});

test('their watch rule keeps N on guard at night, the buddy rule sends a second looter', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), R = sim.rules, [a, b] = sim.crew();
  R.propose(a, { text: 'At least two on watch at night.' }); answerAll(sim);
  assert.equal(R.has('watch').n, 2);
  night(sim);
  const g = propose(sim, b).find((o) => o.spec.do === 'guard');
  assert.ok(g && g.score >= 75, `guard ${g?.score}`);
  R.propose(a, { text: 'Nobody goes looting alone.' }); answerAll(sim);
  sim.t += SIM.DAY * 0.6; // day again
  const job = makeJob(sim, a, { do: 'loot', where: 'house 1' }); // their own house is not "going out"
  assert.ok(job.job?.out, 'a house in town');
  assert.ok(job.job, job.no);
  sim.give(a, job.job);
  assert.ok(sim.crew().some((o) => o !== a && (o.todo.some((t) => t.do === 'loot' && t.where === String(job.job.house)) || o.job?.house === job.job.house)), 'somebody goes along');
});

test('after trouble somebody proposes a rule by the fire, by their character, without a model', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), R = sim.rules;
  sim.politics.others()[0].refused = 2; sim.politics.trouble = sim.t;
  R.council();
  assert.ok(R.talk || R.list.length, 'a proposal');
});

test('saved while the proposer was rewriting it, the discussion goes on after a restart', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), R = sim.rules, [a, b] = sim.crew();
  R.propose(a, { text: 'Who refuses twice keeps the night watch.' });
  sim.minds = { offline: false, spare: () => true, ruleRewrite: () => new Promise(() => {}) }; // a model that never answers
  answerAll(sim, { [b.name]: { agree: false, text: 'three times, not twice' } });
  assert.ok(R.talk.rewriting);
  sim.minds = null;
  const again = new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())) });
  assert.equal(again.rules.talk.round, 2);
  assert.match(again.rules.talk.text, /three times/);
  assert.ok(again.rules.talk.ready, 'asked again');
  again.rules.tick();
  assert.ok(again.rules.list.length === 1 || again.rules.talk.round === 3, 'settled, not stuck');
});

test('an instinct rewrite keeps the sentence whole: "twice" becomes "3 times", not "3"', () => {
  const sim = new LongSim({ seed: 7 });
  assert.equal(sim.rules.instinctRewrite('Who refuses twice keeps the night watch.', [{ text: '3, not 2' }]), 'Who refuses 3 times keeps the night watch.');
  assert.equal(sim.rules.instinctRewrite('Who refuses 3 times keeps the night watch.', [{ text: '4, not 3' }]), 'Who refuses 4 times keeps the night watch.');
});

test('a rewrite that talks about the discussion instead of being a rule is not taken', async () => {
  const { parseRewrite } = await import('../server/longsim/prompts.js');
  assert.equal(parseRewrite('Greta wants stronger enforcement, but I value fairness—let punishment fit defiance without excess.', ['Greta', 'Otto']), null);
  assert.equal(parseRewrite('Whoever refuses any order keeps one night of watch.', ['Greta', 'Otto']), 'Whoever refuses any order keeps one night of watch.');
  assert.equal(parseRewrite('We choose our leader again every four days.', ['Greta']), 'We choose our leader again every four days.');
});

test('an answer that only repeats the format ("AGREE|WHY") counts, without the placeholder as words', async () => {
  const { parseRuleAnswer } = await import('../server/longsim/prompts.js');
  assert.deepEqual(parseRuleAnswer('AGREE|WHY', 'Klaus'), { agree: true, text: 'fine' });
  assert.deepEqual(parseRuleAnswer('CHANGE|WHAT YOU WOULD CHANGE', 'Klaus'), { agree: false, text: 'not like this' });
});
