// Minimal ollama client for the organized horde. Talks the /api/chat wire
// format, which both ollama.com (cloud, Bearer token) and a local `ollama serve`
// speak — the only difference is the base URL and whether a key is sent.
//
// Everything here is defensive by design: the horde must keep running when the
// endpoint is slow, down, unconfigured or answering nonsense. Callers get a
// resolved { ok, text, ms, err } — this module never throws and never blocks
// the sim tick.

const DEFAULT_TIMEOUT = 8000;
const DEFAULT_CONCURRENCY = 3;
const LOG_MAX = 20;

// Rolling record of the last calls, surfaced by /llm-config/log so the dev tab
// can be used as a prompt-engineering workbench (latency + exact model output).
const log = [];

function record(entry) {
  log.push({ at: Date.now(), ...entry });
  if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX);
}

export function callLog() {
  return log.slice().reverse();
}

// Small reasoning models still emit a think block even with think:false; and a
// chatty one wraps its answer in pleasantries. Take the last non-empty line,
// which is where the requested single-line answer lands in practice.
export function clean(text, max = 200) {
  if (typeof text !== 'string') return '';
  const stripped = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '') // unterminated block (hit the token cap)
    .replace(/```[a-z]*\n?/gi, '')
    .trim();
  const lines = stripped.split('\n').map((l) => l.trim()).filter(Boolean);
  const last = lines.length ? lines[lines.length - 1] : '';
  return last.slice(0, max);
}

// Gate on concurrent requests: a wave spawns a zombie every 0.8 s and each one
// asks the model which plan to join, so without this a slow endpoint would
// accumulate dozens of in-flight sockets.
class Gate {
  constructor(limit) {
    this.limit = limit;
    this.active = 0;
    this.queue = [];
  }

  set(limit) {
    this.limit = Math.max(1, limit | 0);
  }

  acquire() {
    if (this.active < this.limit) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.queue.push(resolve));
  }

  release() {
    const next = this.queue.shift();
    if (next) next();
    else this.active--;
  }
}

const gate = new Gate(DEFAULT_CONCURRENCY);

export function setConcurrency(n) {
  gate.set(n);
}

function headers(cfg) {
  const h = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) h.Authorization = `Bearer ${cfg.apiKey}`;
  return h;
}

function trimBase(url) {
  return String(url || '').replace(/\/+$/, '');
}

// Cloud models get retired, and from then on every call fails: the leaders were
// "offline" for weeks before anyone asked why (report lefcg). The endpoint names a
// successor in that error ("... was retired. Try glm-5.3-flash:cloud."), so use it until
// someone picks a model on /llm. Keyed by endpoint + model; forgotten on restart.
const successors = new Map();
const modelKey = (cfg, model) => `${trimBase(cfg.baseUrl)} ${model}`;

function successorFrom(status, body) {
  if (status !== 404 && status !== 410) return null;
  const name = /\bTry ([a-zA-Z0-9][a-zA-Z0-9._\/:-]{0,99})/.exec(body)?.[1].replace(/[.:]+$/, '');
  return name || null;
}

// One chat completion. Resolves { ok, text, raw, ms, err } — never rejects.
// `fetchImpl` is injectable so tests never touch the network.
export async function chat(cfg, {
  system,
  user,
  model,
  numPredict = 48,
  timeoutMs = DEFAULT_TIMEOUT,
  tag = 'llm',
  fetchImpl = fetch,
} = {}) {
  const t0 = Date.now();
  const wanted = model || cfg.zombieModel;
  let useModel = successors.get(modelKey(cfg, wanted)) || wanted;
  await gate.acquire();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const ask = () => fetchImpl(`${trimBase(cfg.baseUrl)}/api/chat`, {
      method: 'POST',
      headers: headers(cfg),
      signal: ctrl.signal,
      body: JSON.stringify({
        model: useModel,
        stream: false,
        // Reasoning is pure latency here, but a reasoning model ignores
        // think:false and thinks anyway — for those the config picks a level
        // ('low'), which keeps the trace short enough to leave room for the
        // actual answer. See the num_predict note below.
        think: cfg.think && cfg.think !== 'off' ? cfg.think : false,
        messages: [
          ...(system ? [{ role: 'system', content: system }] : []),
          { role: 'user', content: user },
        ],
        options: {
          temperature: typeof cfg.temperature === 'number' ? cfg.temperature : 0.8,
          num_predict: numPredict, // the hard cap that keeps answers short
        },
      }),
    });
    let res = await ask();
    let body = res.ok ? '' : await res.text().catch(() => '');
    const next = successorFrom(res.status, body);
    if (next && next !== useModel) {
      console.warn(`[llm] ${useModel} is gone, using ${next} — pick a model on /llm`);
      record({ tag, model: useModel, ms: Date.now() - t0, ok: false, err: `HTTP ${res.status}: gone, using ${next} instead` });
      useModel = next;
      res = await ask();
      if (res.ok) successors.set(modelKey(cfg, wanted), next);
      else body = await res.text().catch(() => '');
    }
    const ms = Date.now() - t0;
    if (!res.ok) {
      const err = `HTTP ${res.status}${body ? `: ${body.slice(0, 160)}` : ''}`;
      record({ tag, model: useModel, ms, ok: false, err });
      return { ok: false, text: '', raw: '', ms, err };
    }
    const data = await res.json();
    const raw = data?.message?.content ?? '';
    const text = clean(raw);
    // A reasoning model can spend the entire num_predict budget on its thinking
    // trace and return empty content with done_reason 'length'. That used to
    // look like a successful call with a blank answer, which silently degraded
    // every plan to the canned fallback — surface it instead, and let the
    // caller retry with a bigger budget.
    if (!text && data?.done_reason === 'length') {
      const err = `no answer: the ${numPredict}-token budget went to the reasoning trace `
        + `(${data.eval_count ?? '?'} tokens). Set "thinking" to low, or raise the budget.`;
      record({ tag, model: useModel, ms, ok: false, err });
      return { ok: false, text: '', raw, ms, err, starved: true };
    }
    record({ tag, model: useModel, ms, ok: true, out: text });
    return { ok: true, text, raw, ms, err: null };
  } catch (e) {
    const ms = Date.now() - t0;
    const err = e?.name === 'AbortError' ? `timeout after ${timeoutMs}ms` : String(e?.message || e);
    record({ tag, model: useModel, ms, ok: false, err });
    return { ok: false, text: '', raw: '', ms, err };
  } finally {
    clearTimeout(timer);
    gate.release();
  }
}

// Models the configured endpoint can actually serve, so the dev tab offers a
// real list instead of a guessed tag.
export async function listModels(cfg, { timeoutMs = DEFAULT_TIMEOUT, fetchImpl = fetch } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${trimBase(cfg.baseUrl)}/api/tags`, {
      headers: headers(cfg),
      signal: ctrl.signal,
    });
    if (!res.ok) return { ok: false, models: [], err: `HTTP ${res.status}` };
    const data = await res.json();
    const models = (data?.models || [])
      .map((m) => (typeof m === 'string' ? m : m?.name || m?.model))
      .filter(Boolean)
      .sort();
    return { ok: true, models, err: null };
  } catch (e) {
    const err = e?.name === 'AbortError' ? `timeout after ${timeoutMs}ms` : String(e?.message || e);
    return { ok: false, models: [], err };
  } finally {
    clearTimeout(timer);
  }
}
