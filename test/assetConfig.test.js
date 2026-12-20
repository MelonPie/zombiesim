import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { validateConfig, readConfig, writeConfig, listModels, applyMoveSpeeds } from '../server/assetConfig.js';
import { ZOMBIE, SURVIVOR, PLAYER } from '../shared/constants.js';

test('validateConfig accepts a well-formed config', () => {
  assert.equal(validateConfig({ models: {}, animations: {} }), null);
  assert.equal(validateConfig({}), null);
  assert.equal(validateConfig({
    models: { zombie: 'survivor', item_wood: 'crate' },
    animations: { zombie: { idle: 'Idle', attack: 'ZombieBite' } },
  }), null);
  assert.equal(validateConfig({ speeds: { zombie: { walk: 1.35, run: 0.8 } } }), null);
  assert.equal(validateConfig({ moveSpeeds: { zombie: { walk: 1.4, run: 2.8 }, player: { run: 6 } } }), null);
});

test('validateConfig rejects malformed moveSpeeds', () => {
  assert.notEqual(validateConfig({ moveSpeeds: [] }), null);
  assert.notEqual(validateConfig({ moveSpeeds: { zombie: 2.2 } }), null);
  assert.notEqual(validateConfig({ moveSpeeds: { zombie: { walk: '2.2' } } }), null);
  assert.notEqual(validateConfig({ moveSpeeds: { zombie: { walk: 0.1 } } }), null); // below 0.2 m/s
  assert.notEqual(validateConfig({ moveSpeeds: { zombie: { walk: 20 } } }), null); // above 12 m/s
  assert.notEqual(validateConfig({ moveSpeeds: { zombie: { walk: NaN } } }), null);
  assert.notEqual(validateConfig({ moveSpeeds: { 'zom bie': { walk: 2 } } }), null);
});

test('applyMoveSpeeds overrides simulation constants and restores defaults', () => {
  const defaults = {
    zWalk: ZOMBIE.MOVE_SPEED, zRun: ZOMBIE.CHASE_SPEED,
    sWalk: SURVIVOR.MOVE_SPEED, sRun: SURVIVOR.RUN_SPEED,
    pWalk: PLAYER.WALK_SPEED, pRun: PLAYER.MOVE_SPEED,
  };
  try {
    applyMoveSpeeds({ zombie: { walk: 1.1, run: 2.0, crawl: 0.7 }, survivor: { walk: 1.8, run: 4.2 }, player: { walk: 3.1, run: 6.5 } });
    assert.equal(ZOMBIE.MOVE_SPEED, 1.1);
    assert.equal(ZOMBIE.CHASE_SPEED, 2.0);
    assert.equal(ZOMBIE.CRAWL_SPEED, 0.7);
    assert.equal(SURVIVOR.MOVE_SPEED, 1.8);
    assert.equal(SURVIVOR.RUN_SPEED, 4.2);
    assert.equal(PLAYER.WALK_SPEED, 3.1);
    assert.equal(PLAYER.MOVE_SPEED, 6.5);
    // missing/invalid entries fall back to the factory default
    applyMoveSpeeds({ zombie: { walk: 1.5 } });
    assert.equal(ZOMBIE.MOVE_SPEED, 1.5);
    assert.equal(ZOMBIE.CHASE_SPEED, defaults.zRun);
    assert.equal(SURVIVOR.MOVE_SPEED, defaults.sWalk);
    assert.equal(SURVIVOR.RUN_SPEED, defaults.sRun);
    assert.equal(PLAYER.WALK_SPEED, defaults.pWalk);
    assert.equal(PLAYER.MOVE_SPEED, defaults.pRun);
  } finally {
    applyMoveSpeeds({}); // full restore so path/zombie tests see stock speeds
  }
  assert.equal(ZOMBIE.MOVE_SPEED, defaults.zWalk);
  assert.equal(ZOMBIE.CHASE_SPEED, defaults.zRun);
  assert.equal(SURVIVOR.MOVE_SPEED, defaults.sWalk);
  assert.equal(SURVIVOR.RUN_SPEED, defaults.sRun);
  assert.equal(PLAYER.WALK_SPEED, defaults.pWalk);
  assert.equal(PLAYER.MOVE_SPEED, defaults.pRun);
});

test('validateConfig rejects malformed speeds', () => {
  assert.notEqual(validateConfig({ speeds: [] }), null);
  assert.notEqual(validateConfig({ speeds: { zombie: 1.2 } }), null);
  assert.notEqual(validateConfig({ speeds: { zombie: { walk: '1.2' } } }), null);
  assert.notEqual(validateConfig({ speeds: { zombie: { walk: 0 } } }), null);
  assert.notEqual(validateConfig({ speeds: { zombie: { walk: 99 } } }), null);
  assert.notEqual(validateConfig({ speeds: { zombie: { walk: NaN } } }), null);
});

test('validateConfig rejects malformed configs', () => {
  assert.notEqual(validateConfig(null), null);
  assert.notEqual(validateConfig([]), null);
  assert.notEqual(validateConfig({ nope: {} }), null);
  assert.notEqual(validateConfig({ models: [] }), null);
  assert.notEqual(validateConfig({ models: { zombie: 42 } }), null);
  assert.notEqual(validateConfig({ models: { 'zom bie': 'x' } }), null);
  assert.notEqual(validateConfig({ models: { zombie: '../etc/passwd' } }), null);
  assert.notEqual(validateConfig({ animations: { zombie: 'Idle' } }), null);
  assert.notEqual(validateConfig({ animations: { zombie: { idle: 7 } } }), null);
});

test('read/write round-trip; missing file yields empty defaults', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'assetcfg-'));
  const path = join(dir, 'assetConfig.json');
  assert.deepEqual(await readConfig(path), { models: {}, animations: {}, speeds: {}, moveSpeeds: {} });
  const cfg = {
    models: { zombie: 'survivor' },
    animations: { zombie: { walk: 'Run' } },
    speeds: { zombie: { walk: 1.4 } },
    moveSpeeds: { zombie: { walk: 1.6 } },
  };
  await writeConfig(cfg, path);
  assert.deepEqual(await readConfig(path), cfg);
  assert.ok(JSON.parse(await readFile(path, 'utf8')));
});

test('listModels returns sorted glb basenames', async () => {
  const models = await listModels();
  assert.ok(models.includes('zombie'));
  assert.ok(models.includes('workbench'));
  assert.ok(!models.some((m) => m.endsWith('.glb')));
  assert.deepEqual(models, [...models].sort());
  const none = await listModels(join(tmpdir(), 'does-not-exist-xyz'));
  assert.deepEqual(none, []);
});
