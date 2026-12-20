import { readFile, writeFile, mkdir } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

// LLM config for the organized horde (3 leader zombies + per-zombie votes),
// edited from the /llm dev tab. Persisted in the data/ volume alongside
// assetConfig.json, so the token survives a redeploy and never enters git.
//
// Unlike assetConfig this holds a SECRET: the ollama token. Never hand the raw
// config to a browser — /llm-config GET serves publicConfig() instead, and a
// POST that leaves apiKey blank keeps whatever is already stored (so the dev
// page never has to round-trip the key).

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(__dirname, '../data/llmConfig.json');

// Ollama Cloud hosts the small models this feature wants; the same wire format
// (POST /api/chat) serves a local `ollama serve` on :11434, so pointing baseUrl
// at localhost works too — that is the only switch needed.
export const EMPTY_CONFIG = {
  enabled: false,
  baseUrl: 'https://ollama.com',
  apiKey: '',
  leaderModel: 'gemma4:31b',
  zombieModel: 'gemma4:31b',
  simModel: 'glm-5.4', // the leader and the judge of inventions in /longsim: plans days ahead
  // Who the survivors of /longsim are: everybody gets one of these by chance.
  simModels: ['gemma4:31b', 'glm-5.3-flash', 'deepseek-v4.1-flash', 'kimi-k2.6', 'hy4', 'mimo-v2.6-pro', 'nemotron-3-super', 'muse-spark-open', 'deepseek-v4-pro:0813', 'gpt-oss:20b'],
  temperature: 0.8,
  planLead: 20, // s before a wave starts that the leaders are asked to plan
  // Reasoning budget. 'off' suits models that don't reason (gemma4
  // answers this in half a second). Reasoning models IGNORE think:false and burn
  // the whole token budget on a <think> block, returning empty content — for
  // those (gpt-oss, deepseek, glm) pick 'low'. See THINK_LEVELS below.
  think: 'off',
};

export const THINK_LEVELS = ['off', 'low', 'medium', 'high'];

const KEYS = Object.keys(EMPTY_CONFIG);
// ollama model tags: name[:tag], plus namespaced library/name forms
const MODEL_RE = /^[a-zA-Z0-9._\/-]+(:[a-zA-Z0-9._-]+)?$/;

// Shape check for a posted config. Returns an error string or null if valid.
export function validateConfig(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return 'config must be an object';
  for (const key of Object.keys(cfg)) {
    if (!KEYS.includes(key)) return `unknown key: ${key}`;
  }
  if (cfg.enabled !== undefined && typeof cfg.enabled !== 'boolean') return 'enabled must be a boolean';
  if (cfg.baseUrl !== undefined) {
    if (typeof cfg.baseUrl !== 'string' || cfg.baseUrl.length > 300) return 'bad baseUrl';
    let u;
    try {
      u = new URL(cfg.baseUrl);
    } catch {
      return 'baseUrl must be a URL';
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'baseUrl must be http(s)';
  }
  if (cfg.apiKey !== undefined && (typeof cfg.apiKey !== 'string' || cfg.apiKey.length > 500)) return 'bad apiKey';
  for (const k of ['leaderModel', 'zombieModel', 'simModel']) {
    if (cfg[k] === undefined) continue;
    if (typeof cfg[k] !== 'string' || !cfg[k] || cfg[k].length > 100) return `bad ${k}`;
    if (!MODEL_RE.test(cfg[k])) return `bad ${k}`;
  }
  if (cfg.simModels !== undefined) {
    if (!Array.isArray(cfg.simModels) || cfg.simModels.length > 20) return 'simModels must be a list of at most 20 models';
    if (cfg.simModels.some((m) => typeof m !== 'string' || !m || m.length > 100 || !MODEL_RE.test(m))) return 'bad simModels';
  }
  if (cfg.temperature !== undefined) {
    const t = cfg.temperature;
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t > 2) return 'temperature must be 0..2';
  }
  if (cfg.think !== undefined && !THINK_LEVELS.includes(cfg.think)) {
    return `think must be one of: ${THINK_LEVELS.join(', ')}`;
  }
  if (cfg.planLead !== undefined) {
    const p = cfg.planLead;
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 5 || p > 55) return 'planLead must be 5..55 s';
  }
  return null;
}

function shape(cfg = {}) {
  const out = {};
  for (const k of KEYS) out[k] = cfg[k] === undefined ? EMPTY_CONFIG[k] : cfg[k];
  return out;
}

// env: fill an empty stored key from OLLAMA_API_KEY, so a deploy can carry the
// token without anyone opening /llm. Pass { env: false } before a write — the
// merged result is persisted, and the env token must not leak into the file.
export async function readConfig(path = CONFIG_PATH, { env = true } = {}) {
  let cfg;
  try {
    cfg = shape(JSON.parse(await readFile(path, 'utf8')));
  } catch {
    cfg = shape();
  }
  if (env && !cfg.apiKey && process.env.OLLAMA_API_KEY) cfg.apiKey = process.env.OLLAMA_API_KEY;
  return cfg;
}

export async function writeConfig(cfg, path = CONFIG_PATH) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(shape(cfg), null, 2));
}

// Browser-safe view: the key becomes a presence flag plus its last 4 chars, so
// the dev page can show "a key is set" without ever receiving it.
export function publicConfig(cfg) {
  const { apiKey, ...rest } = shape(cfg);
  return { ...rest, hasKey: !!apiKey, keyHint: apiKey ? apiKey.slice(-4) : '' };
}

// Merge a posted (already validated) config over the stored one. A blank/absent
// apiKey means "keep the stored key" — only a non-empty string replaces it.
export function mergeConfig(stored, posted) {
  const next = shape({ ...stored, ...posted });
  if (!posted || typeof posted.apiKey !== 'string' || !posted.apiKey.trim()) next.apiKey = stored.apiKey || '';
  else next.apiKey = posted.apiKey.trim();
  return next;
}

export { CONFIG_PATH };
