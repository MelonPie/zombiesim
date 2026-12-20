import { readFile, writeFile, readdir, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { ZOMBIE, SURVIVOR, PLAYER } from '../shared/constants.js';
import { recalcPathCosts } from './path.js';

// Asset override config, edited from the /debug asset viewer. Maps a debug
// catalog element id to the GLB model the game should render it with, and (for
// characters) a logical action (idle/walk/run/attack) to an animation clip of
// that model. Persisted in the data/ volume; the game client fetches it once
// at startup, so changes apply on the next reload.

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(__dirname, '../data/assetConfig.json');
// GLBs ship with the source (the docker image copies the full repo), so the
// public models dir is available in dev and prod alike.
const MODELS_DIR = join(__dirname, '../client/public/models');

export const EMPTY_CONFIG = { models: {}, animations: {}, speeds: {}, moveSpeeds: {} };

const NAME_RE = /^[a-zA-Z0-9_-]+$/; // element ids + glb basenames

// Shape check for a posted config. Returns an error string or null if valid.
export function validateConfig(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return 'config must be an object';
  for (const key of Object.keys(cfg)) {
    if (key !== 'models' && key !== 'animations' && key !== 'speeds' && key !== 'moveSpeeds') return `unknown key: ${key}`;
  }
  const models = cfg.models ?? {};
  if (typeof models !== 'object' || Array.isArray(models)) return 'models must be an object';
  for (const [el, name] of Object.entries(models)) {
    if (!NAME_RE.test(el)) return `bad element id: ${el}`;
    if (typeof name !== 'string' || !NAME_RE.test(name)) return `bad model name for ${el}`;
  }
  const anims = cfg.animations ?? {};
  if (typeof anims !== 'object' || Array.isArray(anims)) return 'animations must be an object';
  for (const [el, actions] of Object.entries(anims)) {
    if (!NAME_RE.test(el)) return `bad element id: ${el}`;
    if (!actions || typeof actions !== 'object' || Array.isArray(actions)) return `animations for ${el} must be an object`;
    for (const [action, clip] of Object.entries(actions)) {
      if (!NAME_RE.test(action)) return `bad action for ${el}: ${action}`;
      if (typeof clip !== 'string' || !clip || clip.length > 100) return `bad clip for ${el}.${action}`;
    }
  }
  const speeds = cfg.speeds ?? {};
  if (typeof speeds !== 'object' || Array.isArray(speeds)) return 'speeds must be an object';
  for (const [el, actions] of Object.entries(speeds)) {
    if (!NAME_RE.test(el)) return `bad element id: ${el}`;
    if (!actions || typeof actions !== 'object' || Array.isArray(actions)) return `speeds for ${el} must be an object`;
    for (const [action, mult] of Object.entries(actions)) {
      if (!NAME_RE.test(action)) return `bad action for ${el}: ${action}`;
      if (typeof mult !== 'number' || !Number.isFinite(mult) || mult < 0.1 || mult > 5) return `bad speed for ${el}.${action}`;
    }
  }
  // movement speeds in m/s (applied by the SERVER simulation, unlike the rest)
  const moveSpeeds = cfg.moveSpeeds ?? {};
  if (typeof moveSpeeds !== 'object' || Array.isArray(moveSpeeds)) return 'moveSpeeds must be an object';
  for (const [el, states] of Object.entries(moveSpeeds)) {
    if (!NAME_RE.test(el)) return `bad element id: ${el}`;
    if (!states || typeof states !== 'object' || Array.isArray(states)) return `moveSpeeds for ${el} must be an object`;
    for (const [state, mps] of Object.entries(states)) {
      if (!NAME_RE.test(state)) return `bad state for ${el}: ${state}`;
      if (typeof mps !== 'number' || !Number.isFinite(mps) || mps < 0.2 || mps > 12) return `bad move speed for ${el}.${state}`;
    }
  }
  return null;
}

export async function readConfig(path = CONFIG_PATH) {
  try {
    const cfg = JSON.parse(await readFile(path, 'utf8'));
    return { models: cfg.models ?? {}, animations: cfg.animations ?? {}, speeds: cfg.speeds ?? {}, moveSpeeds: cfg.moveSpeeds ?? {} };
  } catch {
    return { models: {}, animations: {}, speeds: {}, moveSpeeds: {} };
  }
}

export async function writeConfig(cfg, path = CONFIG_PATH) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(
    { models: cfg.models ?? {}, animations: cfg.animations ?? {}, speeds: cfg.speeds ?? {}, moveSpeeds: cfg.moveSpeeds ?? {} }, null, 2));
}

// ---- movement speeds (server-applied, unlike the render-only keys) ----
// Which config entry drives which shared-constant slot. Wander (×0.5) and
// sprint (×1.6) derive from these per tick, so they stay relative.
const MOVE_TARGETS = {
  zombie: { walk: [ZOMBIE, 'MOVE_SPEED'], run: [ZOMBIE, 'CHASE_SPEED'], crawl: [ZOMBIE, 'CRAWL_SPEED'] },
  survivor: { walk: [SURVIVOR, 'MOVE_SPEED'], run: [SURVIVOR, 'RUN_SPEED'] },
  player: { walk: [PLAYER, 'WALK_SPEED'], run: [PLAYER, 'MOVE_SPEED'] },
};
// factory defaults, captured before any override is applied
const MOVE_DEFAULTS = {};
for (const [el, states] of Object.entries(MOVE_TARGETS)) {
  for (const [state, [obj, key]] of Object.entries(states)) {
    MOVE_DEFAULTS[`${el}.${state}`] = obj[key];
  }
}

// Write configured movement speeds into the shared constant objects (all sim
// reads are live per tick) and re-derive the A* walk cost, which is captured
// at module load in path.js. Missing entries restore the factory default, so
// deleting an override in /debug reverts cleanly.
export function applyMoveSpeeds(moveSpeeds = {}) {
  for (const [el, states] of Object.entries(MOVE_TARGETS)) {
    for (const [state, [obj, key]] of Object.entries(states)) {
      const v = moveSpeeds[el]?.[state];
      obj[key] = typeof v === 'number' && Number.isFinite(v) && v > 0
        ? v
        : MOVE_DEFAULTS[`${el}.${state}`];
    }
  }
  recalcPathCosts();
}

// Available GLB models (basenames without extension), for the object list.
export async function listModels(dir = MODELS_DIR) {
  if (!existsSync(dir)) return [];
  const files = await readdir(dir);
  return files.filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4)).sort();
}
