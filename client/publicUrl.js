// URL for a file in client/public/, stamped with the build id.
//
// Vite content-hashes its own bundle output, so a deploy always delivers fresh
// JS. Files in public/ keep their names: re-importing a character rewrites
// client/public/models/zombie_romero.glb in place, and a browser holding the
// previous copy has no way to know. The query makes each deploy a new URL, so
// the fetch misses the cache exactly when the bytes may have changed.
//
// __BUILD__ is defined in vite.config.js. `typeof` rather than a bare reference
// so this module is still importable outside a vite build (tests, node).
const BUILD = typeof __BUILD__ === 'string' ? __BUILD__ : '';

export function publicUrl(path) {
  const base = `${import.meta.env.BASE_URL || '/'}${path}`;
  return BUILD ? `${base}${base.includes('?') ? '&' : '?'}v=${BUILD}` : base;
}
