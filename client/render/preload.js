import { loadGLTF } from './models.js';
import { preloadTextures, getWaterNormal } from './textures.js';
import { fetchAvailableModels, getConfig } from './assetConfig.js';
import { publicUrl } from '../publicUrl.js';
import { LOOKS, DEFAULT_MODELS, REPLACED_MODELS } from '@shared/looks.js';

// Warms the GLBs the game will actually render (via models.js's cache) and the
// texture atlas's photo overlays before gameplay starts, reporting progress as
// (loaded, total) so a startup loading bar can track it. Assets are still
// consumed through the normal loadGLTF/loadModel/modelGroup calls elsewhere —
// this just makes sure those calls are always cache hits once the player is
// in-game.

// The models directory also holds the alternatives offered in the /debug picker
// — 70-odd files the game never touches unless one is assigned. Warming those
// would mean every player downloading the whole library before they can play,
// so they're skipped unless the asset config actually selects them.
// credits.json enumerates exactly the fetched alternatives (see
// scripts/fetch-models.mjs), which keeps this rule correct as models are added.
async function alternativeModels() {
  try {
    const res = await fetch(publicUrl('models/credits.json'));
    if (!res.ok) return new Set();
    const list = await res.json();
    // credits.json also carries fetched models that became an element's DEFAULT
    // look (`stock: true`, e.g. rpg.glb) — those are not alternatives and every
    // player needs them, so they stay in the preload.
    return new Set(list.filter((c) => !c.stock).map((c) => String(c.file).replace(/\.glb$/, '')));
  } catch {
    return new Set(); // no credits file: fall back to warming everything
  }
}

export async function preloadAssets(onProgress) {
  let names = [];
  try { names = await fetchAvailableModels(); } catch { /* server unreachable */ }

  const alternatives = await alternativeModels();
  // what each element really renders with: its /debug override, else its looks
  const overrides = getConfig().models || {};
  const inUse = new Set(Object.values(overrides));
  for (const [el, looks] of Object.entries({ ...DEFAULT_MODELS, ...LOOKS })) {
    if (!overrides[el]) for (const name of [looks].flat()) inUse.add(name);
  }
  const skip = new Set([...alternatives, ...REPLACED_MODELS]);
  names = names.filter((n) => !skip.has(n) || inUse.has(n));

  const total = names.length + 3; // models + 3 texture photos
  if (total === 0) { onProgress?.(0, 0); return; }

  let done = 0;
  const tick = () => onProgress?.(++done, total);

  await Promise.all([
    ...names.map((n) => loadGLTF(n).catch(() => {}).then(tick)),
    preloadTextures().catch(() => {}).then(() => { tick(); tick(); tick(); }),
  ]);
  getWaterNormal(); // cheap synchronous canvas build, warm it here too
}
