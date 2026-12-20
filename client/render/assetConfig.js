// Asset override config, fetched once at startup from the server (edited via
// the /debug viewer, persisted in data/assetConfig.json). Maps a debug catalog
// element id to the GLB the game should render it with, and (for characters) a
// logical action (idle/walk/run/attack) to an animation clip of that model.
// Getters are sync so the render factories can consult them anywhere — callers
// must await loadAssetConfig() before building the scene.

import { lookFor } from '@shared/looks.js';

let cfg = { models: {}, animations: {}, speeds: {}, moveSpeeds: {} };

export async function loadAssetConfig() {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL || '/'}asset-config`);
    if (res.ok) {
      const data = await res.json();
      cfg = { models: data.models ?? {}, animations: data.animations ?? {}, speeds: data.speeds ?? {}, moveSpeeds: data.moveSpeeds ?? {} };
    }
  } catch { /* keep empty defaults (e.g. vite dev without the game server) */ }
  return cfg;
}

// GLB name the element should use instead of its default, or null.
export function modelOverride(elementId) {
  return cfg.models[elementId] || null;
}

// The GLB an element renders with: the /debug override, else its default look.
// `key` tells individuals apart where an element has several (see shared/looks.js).
// Null when the element has neither and is built from primitives or a stock GLB.
export function modelFor(elementId, key = '') {
  return modelOverride(elementId) || lookFor(elementId, key);
}

// Clip name mapped to an element's action (idle/walk/run/attack), or null.
export function animOverride(elementId, action) {
  return cfg.animations[elementId]?.[action] || null;
}

// Animation timeScale multiplier for an element's action (default 1) — the
// /debug "compensation" slider that syncs foot speed to world movement speed.
export function animSpeed(elementId, action) {
  const v = cfg.speeds[elementId]?.[action];
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 1;
}

// Configured MOVEMENT speed (m/s) for an element's state, or null. Unlike the
// keys above this one is applied by the SERVER simulation; the client only
// reads it for the /debug treadmill preview.
export function moveSpeed(elementId, state) {
  const v = cfg.moveSpeeds[elementId]?.[state];
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

// Full config access for the debug page (which edits and re-saves it).
export function getConfig() {
  return cfg;
}

export async function saveConfig(next) {
  cfg = { models: next.models ?? {}, animations: next.animations ?? {}, speeds: next.speeds ?? {}, moveSpeeds: next.moveSpeeds ?? {} };
  const res = await fetch(`${import.meta.env.BASE_URL || '/'}asset-config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cfg),
  });
  if (!res.ok) throw new Error(`save failed: ${res.status}`);
}

// Available GLB names for the debug object list.
export async function fetchAvailableModels() {
  const res = await fetch(`${import.meta.env.BASE_URL || '/'}asset-config/models`);
  if (!res.ok) return [];
  return res.json();
}
