// Organized horde (three LLM leaders + per-zombie votes). Everything here runs
// offline: the ollama client takes an injectable fetch, and the parsers/recon
// are pure. Run with `npm test`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import {
  EMPTY_CONFIG, validateConfig, readConfig, writeConfig, publicConfig, mergeConfig,
} from '../server/llmConfig.js';
import { chat, listModels, clean } from '../server/llm.js';
import {
  buildRecon, reconText, parseLeader, parseVote, dedupePlans, clampWords,
  sideOfDoor, sideOfPoint, SIDES, TACTICS, DOOR_SECONDS, WALL_SECONDS,
  parseChatter, cannedChatter, chatterPrompt, SITUATIONS, stripName,
} from '../server/hordePlans.js';
import { makeHuman } from '../server/Survivor.js';
import { zombieName, leaderName } from '../shared/zombieNames.js';
import { spawnZombie, tickZombie } from '../server/Zombie.js';
import { World } from '../server/World.js';
import { generateHordeWorld, makeRng } from '../shared/worldgen.js';
import { vkey, BODY_K, CRAWL_BODY_K, V } from '../shared/voxel.js';
import { HORDE_LLM, DOOR, ZOMBIE, PLAYER } from '../shared/constants.js';
import { HordeBrain } from '../server/HordeBrain.js';
import { styledAim, MOVES } from '../server/moveStyle.js';

// ---- config ----

test('llm config validation accepts the defaults and rejects junk', () => {
  assert.equal(validateConfig(EMPTY_CONFIG), null);
  assert.equal(validateConfig({}), null);
  assert.equal(validateConfig({ baseUrl: 'http://localhost:11434' }), null);
  assert.equal(validateConfig({ zombieModel: 'qwen3.5:0.8b' }), null);

  assert.notEqual(validateConfig({ nope: 1 }), null);
  assert.notEqual(validateConfig({ baseUrl: 'not a url' }), null);
  assert.notEqual(validateConfig({ baseUrl: 'file:///etc/passwd' }), null);
  assert.notEqual(validateConfig({ leaderModel: 'bad model name!' }), null);
  assert.notEqual(validateConfig({ temperature: 9 }), null);
  assert.notEqual(validateConfig({ planLead: 1 }), null);
  assert.notEqual(validateConfig({ enabled: 'yes' }), null);
});

test('config round-trips; a missing file yields defaults', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'llmcfg-'));
  const path = join(dir, 'llmConfig.json');
  const fresh = await readConfig(path, { env: false });
  assert.deepEqual(fresh, EMPTY_CONFIG);

  const cfg = { ...EMPTY_CONFIG, enabled: true, apiKey: 'secret-token-1234', planLead: 30 };
  await writeConfig(cfg, path);
  assert.deepEqual(await readConfig(path, { env: false }), cfg);
});

test('the api key never reaches a browser, and a blank save keeps it', () => {
  const stored = { ...EMPTY_CONFIG, apiKey: 'secret-token-1234' };

  const pub = publicConfig(stored);
  assert.equal(pub.apiKey, undefined);
  assert.equal(pub.hasKey, true);
  assert.equal(pub.keyHint, '1234');
  assert.ok(!JSON.stringify(pub).includes('secret-token'));

  // a save that omits the key, or sends blank/whitespace, keeps the stored one
  assert.equal(mergeConfig(stored, { enabled: true }).apiKey, 'secret-token-1234');
  assert.equal(mergeConfig(stored, { apiKey: '' }).apiKey, 'secret-token-1234');
  assert.equal(mergeConfig(stored, { apiKey: '   ' }).apiKey, 'secret-token-1234');
  // a real key replaces it
  assert.equal(mergeConfig(stored, { apiKey: ' new-key ' }).apiKey, 'new-key');
  // other fields still merge
  assert.equal(mergeConfig(stored, { enabled: true }).enabled, true);
});

test('publicConfig on a key-less config reports no key', () => {
  const pub = publicConfig(EMPTY_CONFIG);
  assert.equal(pub.hasKey, false);
  assert.equal(pub.keyHint, '');
});

// ---- ollama client ----

function fakeFetch(response, { status = 200, delay = 0 } = {}) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts, body: opts?.body ? JSON.parse(opts.body) : null });
    if (delay) await new Promise((r) => setTimeout(r, delay));
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => response,
      text: async () => JSON.stringify(response),
    };
  };
  fn.calls = calls;
  return fn;
}

test('chat posts the ollama shape and returns the cleaned answer', async () => {
  const f = fakeFetch({ message: { content: 'east|door|Front is soft.' } });
  const cfg = { ...EMPTY_CONFIG, baseUrl: 'https://ollama.com/', apiKey: 'k' };
  const r = await chat(cfg, { system: 's', user: 'u', model: 'm', numPredict: 24, fetchImpl: f });

  assert.equal(r.ok, true);
  assert.equal(r.text, 'east|door|Front is soft.');
  assert.equal(f.calls[0].url, 'https://ollama.com/api/chat'); // trailing slash trimmed
  assert.equal(f.calls[0].opts.headers.Authorization, 'Bearer k');
  assert.equal(f.calls[0].body.stream, false);
  assert.equal(f.calls[0].body.options.num_predict, 24);
  assert.equal(f.calls[0].body.messages.length, 2);
});

test('chat never throws: HTTP errors and network failures resolve', async () => {
  const cfg = { ...EMPTY_CONFIG };
  const bad = await chat(cfg, { user: 'u', fetchImpl: fakeFetch({ error: 'nope' }, { status: 500 }) });
  assert.equal(bad.ok, false);
  assert.match(bad.err, /HTTP 500/);

  const boom = await chat(cfg, { user: 'u', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(boom.ok, false);
  assert.match(boom.err, /ECONNREFUSED/);
  assert.equal(boom.text, '');
});

test('chat times out instead of hanging the wave', async () => {
  const r = await chat({ ...EMPTY_CONFIG }, {
    user: 'u', timeoutMs: 20,
    fetchImpl: (url, opts) => new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        reject(e);
      });
    }),
  });
  assert.equal(r.ok, false);
  assert.match(r.err, /timeout/);
});

// A reasoning model ignores think:false and draws its thinking from the same
// token budget as the answer. gpt-oss:20b really does this: with num_predict 48
// the whole budget went to the trace and content came back empty. That used to
// read as a successful call with a blank answer, silently degrading every plan
// to the canned fallback.
test('an answer starved by a reasoning trace is an error, not an empty success', async () => {
  const f = fakeFetch({ message: { content: '', thinking: 'let me think...' }, done_reason: 'length', eval_count: 48 });
  const r = await chat({ ...EMPTY_CONFIG }, { user: 'u', numPredict: 48, fetchImpl: f });
  assert.equal(r.ok, false);
  assert.equal(r.starved, true);
  assert.match(r.err, /reasoning trace/);
  assert.match(r.err, /48/);
});

test('a short answer that simply stopped is NOT treated as starved', async () => {
  const f = fakeFetch({ message: { content: 'north|door|Go.' }, done_reason: 'stop', eval_count: 10 });
  const r = await chat({ ...EMPTY_CONFIG }, { user: 'u', fetchImpl: f });
  assert.equal(r.ok, true);
  assert.equal(r.starved, undefined);
});

test('the thinking level is passed through, and off means think:false', async () => {
  const f = fakeFetch({ message: { content: 'x' } });
  await chat({ ...EMPTY_CONFIG, think: 'off' }, { user: 'u', fetchImpl: f });
  assert.equal(f.calls[0].body.think, false);

  const g = fakeFetch({ message: { content: 'x' } });
  await chat({ ...EMPTY_CONFIG, think: 'low' }, { user: 'u', fetchImpl: g });
  assert.equal(g.calls[0].body.think, 'low');
});

test('the thinking level is validated', () => {
  assert.equal(validateConfig({ think: 'low' }), null);
  assert.equal(validateConfig({ think: 'off' }), null);
  assert.notEqual(validateConfig({ think: 'sometimes' }), null);
  assert.notEqual(validateConfig({ think: true }), null);
});

test('no api key means no Authorization header (local ollama)', async () => {
  const f = fakeFetch({ message: { content: 'x' } });
  await chat({ ...EMPTY_CONFIG, baseUrl: 'http://localhost:11434', apiKey: '' }, { user: 'u', fetchImpl: f });
  assert.equal(f.calls[0].opts.headers.Authorization, undefined);
});

test('listModels flattens and sorts the tag list', async () => {
  const f = fakeFetch({ models: [{ name: 'qwen3.5:0.8b' }, { name: 'gemma4:12b' }] });
  const r = await listModels({ ...EMPTY_CONFIG }, { fetchImpl: f });
  assert.deepEqual(r.models, ['gemma4:12b', 'qwen3.5:0.8b']);
  assert.match(f.calls[0].url, /\/api\/tags$/);
});

test('clean strips reasoning traces and keeps the last line', () => {
  assert.equal(clean('<think>long ramble</think>\nnorth|door|Go.'), 'north|door|Go.');
  assert.equal(clean('<think>unterminated ramble'), '');
  assert.equal(clean('Sure!\n2|Brains.'), '2|Brains.');
  assert.equal(clean(''), '');
  assert.equal(clean(null), '');
});

// ---- parsers ----

test('leader plans parse, and anything unusable is rejected', () => {
  assert.deepEqual(parseLeader('east|breach|zigzag|Their door is thick.'),
    { side: 'east', tactic: 'breach', move: 'zigzag', text: 'Their door is thick.' });
  // the movement field is optional — a three-field line is still a good plan
  assert.deepEqual(parseLeader('east|breach|Their door is thick.'),
    { side: 'east', tactic: 'breach', move: 'straight', text: 'Their door is thick.' });
  // a prefixed/wrapped answer still parses (the last matching line wins)
  assert.deepEqual(parseLeader('Here is my plan:\nnorth|swarm|Wait. Then run.').side, 'north');
  assert.equal(parseLeader('EAST | DOOR | Loud.').tactic, 'door'); // case + spacing
  // a plan with no reason still yields a usable line
  assert.ok(parseLeader('west|door|').text.length > 0);

  assert.equal(parseLeader('I cannot help with that.'), null);
  assert.equal(parseLeader('up|door|Through the roof.'), null); // invented side
  assert.equal(parseLeader('east|teleport|Through the aether.'), null); // invented tactic
  assert.equal(parseLeader('east|tunnel|Low gap. We squeeze.').tactic, 'tunnel');
  assert.equal(parseLeader(''), null);
  assert.equal(parseLeader(null), null);
});

test('leader reasons are clamped to 12 words', () => {
  const long = Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ');
  const p = parseLeader(`north|door|${long}`);
  assert.equal(p.text.split(' ').length, 12);
});

test('zombie votes parse, and out-of-range picks are rejected', () => {
  assert.deepEqual(parseVote('2|Wall tastes better.'), { choice: 1, move: null, text: 'Wall tastes better.' });
  // a zombie may name its own way across, or leave it to its warlord
  assert.deepEqual(parseVote('2|zigzag|Wall tastes better.'),
    { choice: 1, move: 'zigzag', text: 'Wall tastes better.' });
  assert.equal(parseVote('1|nonsense|Brains.').move, null, 'an unknown style is not a style');
  assert.equal(parseVote('1. Front door!').choice, 0);
  assert.equal(parseVote('3').choice, 2);
  assert.equal(parseVote('<think>hmm</think>\n2|Yes.').choice, 1);

  assert.equal(parseVote('9|nope'), null); // out of range
  assert.equal(parseVote('0|nope'), null);
  assert.equal(parseVote('maybe the second one'), null);
  assert.equal(parseVote(''), null);
});

test('clampWords bounds both words and characters', () => {
  assert.equal(clampWords('a b c d', 2), 'a b.'); // truncated lines get closed off
  assert.equal(clampWords('"quoted shout"', 8), 'quoted shout'); // untouched, so left as-is
  assert.ok(clampWords('x'.repeat(500), 8).length <= 90); // the closing period fits inside the cap
});

test('a clamped line falls back to the last full sentence', () => {
  // real prod output: 12 words landed on "…rise from the dark and"
  const raw = 'They think no door means safe. We rise from the dark and devour them.';
  assert.equal(clampWords(raw, 12), 'They think no door means safe.');
  // nothing to fall back to -> the cut is tidied and closed
  assert.equal(clampWords('one two three four five', 3), 'one two three.');
  // real prod shouts: a dangling connector and a trailing comma are cleaned up
  assert.equal(clampWords('Thin wall — faster bite, bigger feast, no door', 8), 'Thin wall — faster bite, bigger feast.');
  assert.equal(clampWords('Wall thin, eat inside, no door, hunger wins, always', 8), 'Wall thin, eat inside, no door, hunger wins.');
  // an untruncated line is returned whole, punctuation and all
  assert.equal(clampWords('Walls are thin. We rise then crush.', 12), 'Walls are thin. We rise then crush.');
});

test('duplicate leader picks are separated into distinct approaches', () => {
  const same = [
    { side: 'north', tactic: 'door' },
    { side: 'north', tactic: 'door' },
    { side: 'north', tactic: 'door' },
  ];
  const out = dedupePlans(same);
  const keys = new Set(out.map((p) => `${p.side}:${p.tactic}`));
  assert.equal(keys.size, 3, 'three plans must stay visibly different');
  // an already-distinct set is left alone
  const distinct = [
    { side: 'north', tactic: 'door' },
    { side: 'east', tactic: 'breach' },
    { side: 'south', tactic: 'swarm' },
  ];
  assert.deepEqual(dedupePlans(distinct), distinct);
});

// Small models pick `breach` almost every time (trope prior). Three sides with
// one idea is not three approaches, so one plan is forced onto the fast route.
test('a wave where every leader chose the same tactic still gets a fast faction', () => {
  const allBreach = [
    { side: 'north', tactic: 'breach' },
    { side: 'east', tactic: 'breach' },
    { side: 'south', tactic: 'breach' },
  ];
  // the reassignment is random (variety, not optimisation), so assert the
  // property rather than a specific tactic
  for (const seed of [1, 2, 3, 7, 42]) {
    const out = dedupePlans(allBreach, makeRng(seed));
    assert.ok(new Set(out.map((p) => p.tactic)).size > 1, 'the wave must not be one idea');
    assert.ok(out.some((p) => p.tactic === 'breach'), 'someone keeps their own idea');
    assert.equal(new Set(out.map((p) => p.side)).size, 3, 'and they still spread across sides');
    for (const p of out) assert.ok(TACTICS.includes(p.tactic));
  }

  // the inverse case: all-door also gets broken up
  const allDoor = allBreach.map((p) => ({ ...p, tactic: 'door' }));
  assert.ok(new Set(dedupePlans(allDoor, makeRng(5)).map((p) => p.tactic)).size > 1);

  // two-of-three is genuine disagreement and is left alone
  const mixed = [
    { side: 'north', tactic: 'breach' },
    { side: 'east', tactic: 'breach' },
    { side: 'south', tactic: 'swarm' },
  ];
  assert.deepEqual(dedupePlans(mixed).map((p) => p.tactic), ['breach', 'breach', 'swarm']);
});

// ---- recon ----

// A* prices every blocked cell in seconds of gnawing (chewSeconds, path.js), so
// the brief's effort line has to agree with what the simulation charges.
test('the brief quotes the real cost of a door versus a wall', () => {
  assert.equal(DOOR_SECONDS, Math.ceil(DOOR.HP / ZOMBIE.BLOCK_DAMAGE) * ZOMBIE.ATTACK_COOLDOWN);
  assert.ok(WALL_SECONDS > DOOR_SECONDS, 'a wall really is the slower way in');
  const recon = buildRecon({ buildings: {}, doors: new Map(), structures: new Map(), humans: new Map() }, 1);
  assert.match(reconText(recon), /wall takes twice as long/);
});

test('side helpers map doors and points to compass sides', () => {
  assert.equal(sideOfDoor({ axis: 'z', side: -1 }), 'north');
  assert.equal(sideOfDoor({ axis: 'z', side: 1 }), 'south');
  assert.equal(sideOfDoor({ axis: 'x', side: 1 }), 'east');
  assert.equal(sideOfDoor({ axis: 'x', side: -1 }), 'west');
  assert.equal(sideOfPoint(0, 0, 0, -14), 'north');
  assert.equal(sideOfPoint(0, 0, 14, 0), 'east');
});

test('recon reports all four sides, the doors, and the players fortifications', () => {
  const seed = 4242;
  const w = new World(seed, {
    layout: generateHordeWorld(seed), wanderers: false, migration: false,
    water: false, populate: false,
  });

  const recon = buildRecon(w, 3);
  assert.equal(recon.wave, 3);
  assert.deepEqual(recon.sides.map((s) => s.side), SIDES);
  // the fortress has one door per wall, and horde doors start shut
  for (const s of recon.sides) assert.equal(s.door, 'closed');
  assert.equal(recon.sides.every((s) => s.barricades === 0), true);

  // a wall the players built on the east side shows up on that side only
  const b = Object.values(w.buildings)[0];
  w.structures.set('wall:test', { id: 'wall:test', type: 'wall', x: b.pos.x + 13, z: b.pos.z, rot: 0, hp: 120 });
  const after = buildRecon(w, 3);
  const east = after.sides.find((s) => s.side === 'east');
  assert.equal(east.barricades, 1);
  assert.equal(east.barricadeHp, 120);
  assert.equal(after.sides.filter((s) => s.barricades > 0).length, 1);

  // an opened door is reported as such, so a plan can react to it
  const eastDoor = [...w.doors.values()].find((d) => sideOfDoor(d) === 'east');
  eastDoor.open = true;
  assert.equal(buildRecon(w, 3).sides.find((s) => s.side === 'east').door, 'open');

  // the rendered brief stays small — it is fed to a tiny model
  const text = reconText(after);
  assert.ok(text.split('\n').length <= 8);
  assert.ok(text.length < 700, `brief is ${text.length} chars — it is fed to a tiny model`);
  assert.match(text, /EAST:/);
  // the real relative cost of each way in, or the leaders guess (and guess
  // wrong: a door is the fast way in here, not the slow one)
  assert.match(text, /EFFORT:/);
  // condition in words, never raw numbers: a model handed "hp 150" quotes it
  // straight into its plan, which reads to a player as leaked debug output
  assert.doesNotMatch(text, /\bhp\b/i);
  assert.doesNotMatch(text, /\b150\b/);
  assert.match(text, /solid|cracked|splintered/);

  // damage shows up as a worse word
  const door = [...w.doors.values()].find((d) => sideOfDoor(d) === 'north');
  door.hp = 20;
  assert.match(reconText(buildRecon(w, 3)), /NORTH: door shut and splintered/);
});

// The play-tested bug: leaders ordered a breach with a hole already gaping two
// metres away. The recon simply had no concept of a hole — it reported doors,
// barricades and defenders and nothing else.
test('recon reports real breaches, and never mistakes a window for one', () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const v = b.vox;

  assert.deepEqual(buildRecon(w, 1).sides.map((s) => s.holes), [0, 0, 0, 0]);

  // Knock the body rows out of a run of east-wall columns away from the
  // doorway. It takes more than one: a single 0.5 m column is narrower than a
  // 0.7 m body, and a gap you cannot fit through is not a way in.
  const gx = v.gx0 + v.nx - 1;
  const gz = v.gz0 + 3;
  for (const dz of [-1, 0, 1]) {
    for (let k = 1; k <= BODY_K; k++) w.destroyed.add(vkey(gx, v.baseVy + k, gz + dz));
  }

  const east = buildRecon(w, 1).sides.find((s) => s.side === 'east');
  assert.equal(east.holes, 1, 'a body-open wall column is a breach');
  assert.match(reconText(buildRecon(w, 1)), /EAST:.*HOLE IS ALREADY OPEN/);
  // and only that side
  assert.equal(buildRecon(w, 1).sides.filter((s) => s.holes).length, 1);

  // a WINDOW band is open too — since report 1rtal its sill reaches down into
  // the body rows — but the sill itself still stands, so no body fits and it
  // must never count as a way in. Knock out the whole band to prove it.
  const wgz = v.gz0 + 9;
  for (const dz of [-1, 0, 1]) {
    for (let k = v.windows[0][0]; k <= v.windows[0][1]; k++) {
      w.destroyed.add(vkey(gx, v.baseVy + k, wgz + dz));
    }
  }
  assert.equal(buildRecon(w, 1).sides.find((s) => s.side === 'east').holes, 1, 'window is not a breach');
});

test('a two-row hole reads as crawl-only, not a standing way in', () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const v = b.vox;
  const gx = v.gx0 + v.nx - 1;
  const gz = v.gz0 + 4;
  for (const dz of [-1, 0, 1]) {
    for (let k = 1; k <= CRAWL_BODY_K; k++) w.destroyed.add(vkey(gx, v.baseVy + k, gz + dz));
  }

  const east = buildRecon(w, 1).sides.find((s) => s.side === 'east');
  assert.equal(east.holes, 0, 'row 3 still blocks anyone standing');
  assert.equal(east.crawlHoles, 1);
  assert.match(reconText(buildRecon(w, 1)), /low gap/);
});

test('a breach order reuses an existing hole instead of chewing a new one', () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const v = b.vox;
  const brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) });
  brain.plans = [{ id: 0, leader: 'L', side: 'east', tactic: 'breach', text: 't' }];
  brain.factions = [{ released: false, since: 0, staged: 0 }];

  assert.ok(brain._orderFor(0).chew, 'an intact wall still has to be chewed');

  const gx = v.gx0 + v.nx - 1;
  const gz = v.gz0 + 3;
  for (const dz of [-1, 0, 1]) {
    for (let k = 1; k <= BODY_K; k++) w.destroyed.add(vkey(gx, v.baseVy + k, gz + dz));
  }

  const order = brain._orderFor(0);
  assert.equal(order.chew, null, 'nothing to chew when the wall is already open');
  // and it heads for the hole, not the arbitrary offset point
  const holeZ = (gz + 0.5) * V;
  assert.ok(Math.abs(order.z - holeZ) < 1.5, `order should aim at the hole (z=${order.z} vs ${holeZ})`);
});

// ---- orders ----

function orderWorld() {
  const seed = 909;
  return new World(seed, {
    layout: generateHordeWorld(seed), wanderers: false, migration: false,
    water: false, populate: false,
  });
}

test('a zombie walks its order instead of beelining, and arrival releases it', () => {
  const w = orderWorld();
  const z = spawnZombie(w, null, 0, 40);
  z.relentless = true;
  z.order = { x: 0, z: 20, hold: false };
  z.orderUntil = w.time + HORDE_LLM.ORDER_TIMEOUT;

  // a human far off on the other side must not pull it off the order
  const human = { id: 'h1', x: 40, z: 0, y: 0, hp: 100, dead: false };
  const startD = Math.hypot(z.x - 0, z.z - 20);
  tickZombie(w, z, 0.1, [human]);
  assert.equal(z.state, 'plan');
  assert.ok(Math.hypot(z.x - 0, z.z - 20) < startD, 'it should close on the order point');

  // once it is there the order is released and normal hunting resumes
  z.x = 0; z.z = 20.5;
  tickZombie(w, z, 0.1, [human]);
  assert.equal(z.order, null);
  assert.equal(z.orderDone, true);
  assert.equal(z.state, 'chase');
});

// The point of `tunnel`: two rows of wall instead of three. If it destroyed as
// much as a breach it would just be a slower breach.
test('a tunnel gnaws a low gap and crawls in, cheaper than a full breach', () => {
  const run = (tactic) => {
    const w = orderWorld();
    const b = Object.values(w.buildings)[0];
    const half = b.size.w / 2;
    const brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) });
    brain.plans = [{ id: 0, leader: 'L', side: 'east', tactic, move: 'straight', text: 't' }];
    brain.factions = [{ released: false, since: 0, staged: 0 }];
    const human = { id: 'h1', x: b.pos.x, z: b.pos.z, y: 0, hp: 1000, dead: false };
    const z = spawnZombie(w, null, b.pos.x + 40, b.pos.z);
    z.relentless = true;
    z.faction = 0;
    w.groundEntity(z);
    for (let i = 0; i < 1800; i++) {
      w.time = i * 0.1;
      w.pathBudget = 3; // World.tick refreshes this; this loop drives the AI directly
      brain.tick(0.1);
      tickZombie(w, z, 0.1, [human]);
      w.groundEntity(z);
    }
    const inside = Math.abs(z.x - b.pos.x) < half && Math.abs(z.z - b.pos.z) < half;
    return { destroyed: w.destroyed.size, inside, crawled: !!z.crawl };
  };

  const tunnel = run('tunnel');
  const breach = run('breach');
  assert.ok(tunnel.inside, 'a tunneller should get inside');
  assert.ok(breach.inside, 'a breacher should get inside');
  assert.ok(tunnel.destroyed < breach.destroyed,
    `a low gap should cost less wall than a breach (${tunnel.destroyed} vs ${breach.destroyed})`);
});

test('prey in reach beats the order, but only for as long as it is in reach', () => {
  const w = orderWorld();
  const z = spawnZombie(w, null, 0, 40);
  z.relentless = true;
  z.order = { x: 0, z: 20, hold: false };
  z.orderUntil = w.time + HORDE_LLM.ORDER_TIMEOUT;

  const human = { id: 'h1', x: 0, z: 41, y: 0, hp: 100, dead: false };
  tickZombie(w, z, 0.1, [human]);
  assert.equal(z.state, 'chase', 'an order must never let a zombie ignore a player next to it');
  human.x = 60; w.time += 1;
  tickZombie(w, z, 0.1, [human]);
  assert.equal(z.state, 'plan', 'they got away: back to the plan');
});

test('an order expires when nothing comes of it, so a plan can never strand a zombie', () => {
  const far = [{ id: 'h1', x: 40, z: 0, y: 0, hp: 100, dead: false }];
  for (const [until, since] of [[-1, undefined], [100, -HORDE_LLM.ORDER_TIMEOUT * 4 - 1]]) {
    const w = orderWorld();
    const z = spawnZombie(w, null, 0, 40);
    z.relentless = true;
    z.order = { x: 0, z: 20, hold: false };
    z.orderBest = 0; // it has not come any closer
    z.orderUntil = w.time + until;
    z.orderSince = since === undefined ? undefined : w.time + since;
    tickZombie(w, z, 0.1, far);
    assert.equal(z.order, null);
    assert.equal(z.orderDone, true);
    assert.equal(z.orderEnd, 'timeout');
  }
});

test('a hold order stages the zombie in place until the brain releases it', () => {
  const w = orderWorld();
  const z = spawnZombie(w, null, 0, 20.5);
  z.relentless = true;
  z.order = { x: 0, z: 20, hold: true };
  z.orderUntil = w.time + HORDE_LLM.ORDER_TIMEOUT;

  const before = { x: z.x, z: z.z };
  tickZombie(w, z, 0.1, [{ id: 'h1', x: 40, z: 0, y: 0, hp: 100, dead: false }]);
  assert.equal(z.state, 'plan');
  assert.equal(z.order.hold, true, 'a staged zombie keeps its order');
  assert.equal(z.x, before.x);
  assert.equal(z.z, before.z);
});

// The bug a play-test caught: every leader said "the doors are thick, we eat
// through the walls", the zombies agreed — and then they all filed through the
// front door. A breach order used to be a waypoint OUTSIDE the wall, so
// reaching it counted as fulfilled and handed the zombie back to the stock
// chase, which pathfinds to the cheapest opening: the door.
test('a breach order eats through the wall it was sent to, not the door', () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const half = b.size.w / 2;

  const brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) });
  brain.plans = [{ id: 0, leader: 'Test', side: 'east', tactic: 'breach', text: 'eat wall' }];
  brain.factions = [{ released: false, since: 0, staged: 0 }];

  const order = brain._orderFor(0);
  assert.ok(order.chew, 'a breach order must carry where to bite');
  assert.ok(order.through, 'and a point beyond the wall to test the hole against');
  // the bite point is the wall itself, not a spot in the open air outside it
  assert.ok(Math.abs(order.chew.x - b.pos.x) < half, 'chew point must be at/inside the wall');

  // a defender in the middle, far outside ORDER_BREAK of the wall
  const human = { id: 'h1', x: b.pos.x, z: b.pos.z, y: 0, hp: 1000, dead: false };
  const z = spawnZombie(w, null, b.pos.x + 40, b.pos.z);
  z.relentless = true;
  z.faction = 0;
  w.groundEntity(z);

  const dt = 0.1;
  for (let i = 0; i < 1800; i++) { // 180 s of sim — a lone breacher is slow
    w.time = i * dt;
    w.pathBudget = 3; // World.tick refreshes this; this loop drives the AI directly
    brain.tick(dt);
    tickZombie(w, z, dt, [human]);
    w.groundEntity(z);
  }

  // it got inside...
  assert.ok(Math.abs(z.x - b.pos.x) < half && Math.abs(z.z - b.pos.z) < half,
    `zombie should be inside the fortress, was at ${z.x.toFixed(1)},${z.z.toFixed(1)}`);
  // ...through a hole it made in the wall, not through a door
  const doorsHit = [...w.doors.values()].filter((d) => d.broken || d.hp < DOOR.HP);
  assert.deepEqual(doorsHit.map((d) => d.id), [], 'a breach plan must not send them through a door');
});

test('a zombie with no order behaves exactly as before', () => {
  const w = orderWorld();
  const z = spawnZombie(w, null, 0, 40);
  z.relentless = true;
  tickZombie(w, z, 0.1, [{ id: 'h1', x: 0, z: 0, y: 0, hp: 100, dead: false }]);
  assert.equal(z.state, 'chase');
  assert.equal(z.target, 'h1');
});

// ---- what the leaders remember ----

test('wave outcomes accumulate per faction, in words rather than numbers', () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) });
  brain.plans = [
    { id: 0, leader: 'A', side: 'north', tactic: 'door', move: 'straight', text: 't' },
    { id: 1, leader: 'B', side: 'east', tactic: 'breach', move: 'zigzag', text: 't' },
  ];
  brain.factions = brain.plans.map(() => ({ released: false, since: 0, staged: 0 }));
  assert.equal(brain.historyText(), '', 'a fresh run remembers nothing');

  // faction 0 gets inside and bites; faction 1 never arrives
  const inside = spawnZombie(w, null, b.pos.x, b.pos.z);
  inside.faction = 0; inside.zname = 'A1';
  const outside = spawnZombie(w, null, b.pos.x + 40, b.pos.z);
  outside.faction = 1; outside.zname = 'B1';

  brain.tick(HORDE_LLM.CHATTER_EVERY); // first scan: registers both
  inside.bites = 5;
  brain.wave = 3;
  brain.endWave();

  const text = brain.historyText();
  assert.match(text, /LAST WAVES/);
  assert.match(text, /w3 north door straight: got in/);
  assert.match(text, /w3 east breach zigzag: never got in/);
  // qualitative on purpose — a model handed counts quotes them at the players
  assert.doesNotMatch(text, /\d+ (bites|losses|kills)/);
});

test('history is capped so the prompt cannot grow without bound', () => {
  const w = orderWorld();
  const brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) });
  brain.plans = [{ id: 0, leader: 'A', side: 'north', tactic: 'door', move: 'straight', text: 't' }];
  brain.factions = [{ released: false, since: 0, staged: 0 }];
  for (let i = 1; i <= 20; i++) { brain.wave = i; brain._recordWave(); }
  assert.ok(brain.history.length <= HORDE_LLM.HISTORY_WAVES * HORDE_LLM.PLANS);
  assert.match(brain.historyText(), /w20/, 'the most recent wave survives');
});

// ---- movement doctrine ----

test('a zigzagging zombie weaves off the straight line', () => {
  const w = orderWorld();
  const human = { id: 'h1', x: 0, z: 0, y: 0, hp: 100, dead: false };
  const straight = spawnZombie(w, null, 0, 40);
  const weaver = spawnZombie(w, null, 0, 40);
  straight.relentless = true; weaver.relentless = true;
  weaver.move = 'zigzag';

  let maxDrift = 0;
  for (let i = 0; i < 60; i++) {
    w.time = i * 0.1;
    tickZombie(w, straight, 0.1, [human]);
    tickZombie(w, weaver, 0.1, [human]);
    maxDrift = Math.max(maxDrift, Math.abs(weaver.x - straight.x));
  }
  assert.ok(maxDrift > 0.5, `zigzag should leave the straight line, drifted ${maxDrift.toFixed(2)}m`);
  // but it still closes on the target rather than dancing on the spot
  assert.ok(weaver.z < 35, `it must still advance, z=${weaver.z.toFixed(1)}`);
});

// The steering rewrites the aim point only. If it reached the pathfinder the
// goal would swing metres every tick and repath constantly, starving the
// per-tick A* budget shared by the whole horde.
test('the movement offset never reaches the pathfinder', () => {
  const w = orderWorld();
  const human = { id: 'h1', x: 0, z: 0, y: 0, hp: 100, dead: false };
  const z = spawnZombie(w, null, 0, 40);
  z.relentless = true;
  z.move = 'zigzag';
  for (let i = 0; i < 40; i++) { w.time = i * 0.1; tickZombie(w, z, 0.1, [human]); }
  if (z.pathTarget) {
    assert.ok(Math.abs(z.pathTarget.x - human.x) < 0.001, 'pathTarget must be the real target');
    assert.ok(Math.abs(z.pathTarget.z - human.z) < 0.001);
  }
});

// The stuck detector drives wall-chewing. It used to measure raw displacement,
// which a weaving zombie satisfies while getting nowhere — so it would slide
// along a wall forever and never bite it.
test('a weaving zombie pinned against a wall still chews', () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const human = { id: 'h1', x: b.pos.x, z: b.pos.z, y: 0, hp: 100, dead: false };
  const z = spawnZombie(w, null, b.pos.x, b.pos.z + b.size.w / 2 + 0.9);
  z.relentless = true;
  z.move = 'zigzag';
  w.groundEntity(z);

  const before = w.destroyed.size + [...w.doors.values()].filter((d) => d.hp < DOOR.HP).length;
  for (let i = 0; i < 400; i++) { w.time = i * 0.1; tickZombie(w, z, 0.1, [human]); w.groundEntity(z); }
  const after = w.destroyed.size + [...w.doors.values()].filter((d) => d.hp < DOOR.HP).length;
  assert.ok(after > before, 'it should have bitten something rather than sliding forever');
});

test('the offset is suppressed where bodies wedge', () => {
  const w = orderWorld();
  const z = spawnZombie(w, null, 5, 5);
  z.move = 'zigzag';
  z.crawl = true; // a crawler barely fits its hole
  const a = styledAim(w, z, 5, 25, { x: 5, z: 25 }, 1.3);
  assert.deepEqual(a, { x: 5, z: 25 }, 'no weaving while crawling');

  z.crawl = false;
  z.stuckTime = 0.5; // already jammed: weaving would mask it
  assert.deepEqual(styledAim(w, z, 5, 25, { x: 5, z: 25 }, 1.3), { x: 5, z: 25 });

  z.stuckTime = 0;
  z.path = [{ x: 5, z: 6, chew: true }]; // about to bite: aim true
  assert.deepEqual(styledAim(w, z, 5, 25, { x: 5, z: 25 }, 1.3), { x: 5, z: 25 });

  z.path = null;
  assert.notDeepEqual(styledAim(w, z, 5, 25, { x: 5, z: 25 }, 1.3), { x: 5, z: 25 },
    'with nothing in the way it does weave');
});

// ---- battle chatter ----

test('chatter is free-form but junk answers are rejected', () => {
  assert.equal(parseChatter('I chew through door. Delicious brain within reach.'),
    'I chew through door. Delicious brain within reach.');
  assert.equal(parseChatter('<think>hmm</think>\nWall breaks. I come.'), 'Wall breaks. I come.');
  assert.equal(parseChatter('"Meat is close."'), 'Meat is close.');
  // a model that answers in the plan format, or with a preamble, is not shouting
  assert.equal(parseChatter('north|door|Go.'), null);
  assert.equal(parseChatter('Sure, here is a line for you'), null);
  assert.equal(parseChatter(''), null);
  assert.equal(parseChatter('x'.repeat(200)), null);
  // long-winded answers get clamped to a shout
  assert.ok(parseChatter(Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ')).split(' ').length <= 10);
});

// the chat renders "<Name>: line", so a model that introduces itself doubles up
test('a zombie introducing itself has its name stripped', () => {
  assert.equal(stripName('Huskjaw gnaw wall. Wood crack.', 'Huskjaw'), 'Gnaw wall. Wood crack.');
  assert.equal(stripName('I am Murkknuckle. North breach begins.', 'Murkknuckle'), 'North breach begins.');
  assert.equal(stripName('Wretch the Patient tearing wall. Brains soon.', 'Wretch the Patient'), 'Tearing wall. Brains soon.');
  assert.equal(stripName('Grognash: meat is close.', 'Grognash'), 'Meat is close.');
  // a line that merely mentions the name mid-sentence is left alone
  assert.equal(stripName('They fear Huskjaw now.', 'Huskjaw'), 'They fear Huskjaw now.');
  // nothing left after stripping -> keep the original rather than say nothing
  assert.equal(stripName('Huskjaw.', 'Huskjaw'), 'Huskjaw.');
  assert.equal(stripName('', 'Huskjaw'), '');
});

test('every situation has a canned line for when the model is off', () => {
  for (const s of Object.keys(SITUATIONS)) {
    assert.ok(cannedChatter(s, 0).length > 0);
    assert.ok(chatterPrompt('Grog', { side: 'north', tactic: 'door' }, s).includes('Right now:'));
  }
  assert.ok(cannedChatter('nonsense-situation', 0).length > 0); // never empty
});

test('chatter fires on the beat, once per zombie per situation', async () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) });
  brain.plans = [{ id: 0, leader: 'L', side: 'north', tactic: 'door', text: 't' }];
  brain.factions = [{ released: false, since: 0, staged: 0 }];

  // a zombie right next to a defender, both well outside the fortress so that
  // "prey in reach" is the only situation in play
  makeHuman(w, { x: b.pos.x + 40, z: b.pos.z, faction: true, hp: 100, name: 'Bait' });
  const z = spawnZombie(w, null, b.pos.x + 41, b.pos.z);
  z.faction = 0;
  z.zname = 'Grognash';

  brain.tick(HORDE_LLM.CHATTER_EVERY); // first beat
  await new Promise((r) => setTimeout(r, 10)); // the say() happens off a promise
  const first = brain.chat.length;
  assert.equal(first, 1, 'the beat should produce exactly one line');
  assert.match(brain.chat[0].name, /Grognash/);

  // the same situation must not fire again
  brain.tick(HORDE_LLM.CHATTER_EVERY);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(brain.chat.length, first, 'a zombie repeats neither itself nor the situation');
  assert.ok(z.said.has('close'));

  // ...but a genuinely new situation does get a line
  z.hp = 1; // now badly wounded
  brain.tick(HORDE_LLM.CHATTER_EVERY);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(brain.chat.length, first + 1, 'a new situation is worth a new line');
  assert.ok(z.said.has('hurt'));
});

test('one shout per beat even when the whole horde has something to say', async () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) });
  brain.plans = [{ id: 0, leader: 'L', side: 'north', tactic: 'door', text: 't' }];
  brain.factions = [{ released: false, since: 0, staged: 0 }];
  makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true, hp: 100, name: 'Bait' });

  for (let i = 0; i < 12; i++) {
    const z = spawnZombie(w, null, b.pos.x + 2 + i * 0.1, b.pos.z);
    z.faction = 0;
    z.zname = `Z${i}`;
  }
  brain.tick(HORDE_LLM.CHATTER_EVERY);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(brain.chat.length, 1, '12 zombies in reach must still yield one line');
});

// ---- dug tunnels ----

function digRun(w, brain, z, human, ticks = 1500) {
  for (let i = 0; i < ticks; i++) {
    w.time = i * 0.1;
    w.pathBudget = 3; // World.tick refreshes this; this loop drives the AI directly
    brain.tick(0.1);
    tickZombie(w, z, 0.1, [human]);
    w.groundEntity(z);
  }
}

test('a dig order tunnels under the wall and comes up inside, touching no door', () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const half = b.size.w / 2;
  const brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) });
  brain.plans = [{ id: 0, leader: 'L', side: 'east', tactic: 'dig', move: 'straight', text: 't' }];
  brain.factions = [{ released: false, since: 0, staged: 0 }];

  const human = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true, hp: 100000, name: 'Bait' });
  human.controller = 'test';
  w.groundEntity(human);
  const z = spawnZombie(w, null, b.pos.x + 40, b.pos.z);
  z.relentless = true;
  z.faction = 0;
  w.groundEntity(z);

  digRun(w, brain, z, human);

  assert.ok(Math.abs(z.x - b.pos.x) < half && Math.abs(z.z - b.pos.z) < half,
    `the digger should end up inside, was at ${z.x.toFixed(1)},${z.z.toFixed(1)}`);
  // it came up ON the floor, not still buried under the slab
  assert.ok(Math.abs(z.y - human.y) < 0.6, `should surface at floor level (y=${z.y.toFixed(2)} vs ${human.y.toFixed(2)})`);
  assert.deepEqual([...w.doors.values()].filter((d) => d.broken || d.hp < DOOR.HP).map((d) => d.id), [],
    'a tunnel goes under the doors, it does not use them');
  assert.ok(w.destroyed.size > 4, 'it really excavated');
});

// The tunnel is real voxels, so it stays: the rest of the faction (and later
// waves, and a crouched player) use the corridor rather than digging again.
test('a dug tunnel persists and the next zombie reuses it', () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const half = b.size.w / 2;
  const brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) });
  brain.plans = [{ id: 0, leader: 'L', side: 'east', tactic: 'dig', move: 'straight', text: 't' }];
  brain.factions = [{ released: false, since: 0, staged: 0 }];
  const human = makeHuman(w, { x: b.pos.x, z: b.pos.z, faction: true, hp: 100000, name: 'Bait' });
  human.controller = 'test';
  w.groundEntity(human);

  const first = spawnZombie(w, null, b.pos.x + 40, b.pos.z);
  first.relentless = true; first.faction = 0;
  w.groundEntity(first);
  digRun(w, brain, first, human);
  const dug = w.destroyed.size;
  assert.ok(dug > 4);

  // a second digger down the same route should find it already hollow
  const second = spawnZombie(w, null, b.pos.x + 40, b.pos.z);
  second.relentless = true; second.faction = 0;
  w.groundEntity(second);
  digRun(w, brain, second, human);

  assert.equal(w.destroyed.size, dug, 'the corridor is already there — nothing more to carve');
  assert.ok(Math.abs(second.x - b.pos.x) < half && Math.abs(second.z - b.pos.z) < half,
    'and it gets in through it');
});

// ---- player crouch ----
// The point of crouching: fitting the low gaps zombies gnaw and the tunnels
// they dig. That only works if the collision span drops at BOTH ends — a
// crouched body gets no auto step-up, so leaving the feet at PLAYER.STEP would
// start the span above the hole and keep the player out of it.
test('a crouched player fits a two-row gap that blocks a standing one', () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const v = b.vox;

  // a crawl-height gap through the east wall, wide enough for a body
  const gx = v.gx0 + v.nx - 1;
  const gz = v.gz0 + 6;
  for (const dz of [-1, 0, 1]) {
    for (let k = 1; k <= CRAWL_BODY_K; k++) w.destroyed.add(vkey(gx, v.baseVy + k, gz + dz));
  }
  const holeX = (gx + 0.5) * V, holeZ = (gz + 0.5) * V;

  const walk = (crouch) => {
    const h = makeHuman(w, { x: holeX + 1.6, z: holeZ, faction: true, hp: 100, name: 'P' });
    h.controller = 'test';
    w.groundEntity(h);
    for (let i = 0; i < 120; i++) {
      w.handleInput(h, { move: { x: -1, z: 0 }, crouch: crouch ? 1 : 0 });
      w.applyControlledInput(h, 0.1);
    }
    const x = h.x;
    w.humans.delete(h.id);
    return x;
  };

  const standing = walk(false);
  const crouched = walk(true);
  assert.ok(standing > holeX, `standing should be stopped by the wall, reached x=${standing.toFixed(2)}`);
  assert.ok(crouched < holeX - 0.5, `crouching should get through, reached x=${crouched.toFixed(2)}`);
});

test('you cannot stand up with a ceiling on your head', () => {
  const w = orderWorld();
  const b = Object.values(w.buildings)[0];
  const v = b.vox;
  const gx = v.gx0 + v.nx - 1;
  const gz = v.gz0 + 7;
  for (const dz of [-1, 0, 1]) {
    for (let k = 1; k <= CRAWL_BODY_K; k++) w.destroyed.add(vkey(gx, v.baseVy + k, gz + dz));
  }
  const h = makeHuman(w, { x: (gx + 0.5) * V, z: (gz + 0.5) * V, faction: true, hp: 100, name: 'P' });
  h.controller = 'test';
  h.crouch = true;
  w.groundEntity(h);

  w.handleInput(h, { move: { x: 0, z: 0 }, crouch: 0 }); // let go of crouch
  assert.equal(h.crouch, true, 'row 3 is still wall — standing up here would wedge');
});

test('crouching is slower, and cancels sprint', () => {
  const w = orderWorld();
  const h = makeHuman(w, { x: 0, z: 30, faction: true, hp: 100, name: 'P' });
  h.controller = 'test';
  w.groundEntity(h);
  w.handleInput(h, { move: { x: 1, z: 0 }, crouch: 1, sprint: 1 });
  assert.equal(h.sprint, false, 'you cannot sprint on your belly');
  const x0 = h.x;
  w.applyControlledInput(h, 0.1);
  const crouchStep = h.x - x0;
  assert.ok(crouchStep > 0 && crouchStep < PLAYER.WALK_SPEED * 0.1,
    `crouched step ${crouchStep.toFixed(3)} should be below a walk`);
});

// ---- names ----

test('zombie names are stable per id and vary across ids', () => {
  assert.equal(zombieName('z1'), zombieName('z1'));
  const names = new Set(Array.from({ length: 40 }, (_, i) => zombieName(`z${i}`)));
  assert.ok(names.size > 25, `expected varied names, got ${names.size} distinct`);
  const leaders = new Set([0, 1, 2].map((i) => leaderName(`1:${i}`)));
  assert.equal(leaders.size, 3);
});

test('a retired model is replaced by the successor the endpoint names (report lefcg)', async () => {
  const asked = [];
  const f = async (url, opts) => {
    const { model } = JSON.parse(opts.body);
    asked.push(model);
    return model === 'old:30b'
      ? { ok: false, status: 410, text: async () => '{"error":"old:30b was retired on November 9, 2026. Try new-flash:cloud. (ref: 1)"}' }
      : { ok: true, status: 200, json: async () => ({ message: { content: 'yes' } }) };
  };
  const cfg = { ...EMPTY_CONFIG, baseUrl: 'https://retired.example' };
  for (let i = 0; i < 2; i++) assert.equal((await chat(cfg, { user: 'u', model: 'old:30b', fetchImpl: f })).text, 'yes');
  assert.deepEqual(asked, ['old:30b', 'new-flash:cloud', 'new-flash:cloud'], 'asked the dead one once only');
});

test('no successor, or one that is gone as well: one clean error, no loop', async () => {
  for (const body of ['{"error":"model not found"}', '{"error":"gone. Try other:1."}']) {
    let n = 0;
    const r = await chat({ ...EMPTY_CONFIG, baseUrl: 'https://gone.example' }, {
      user: 'u', model: 'x', fetchImpl: async () => { n++; return { ok: false, status: 404, text: async () => body }; },
    });
    assert.equal(r.ok, false);
    assert.match(r.err, /HTTP 404/);
    assert.ok(n <= 2);
  }
});
