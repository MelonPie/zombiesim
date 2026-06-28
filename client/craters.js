// Client-side holder for the authoritative crater list so the shared
// terrainHeight() can be called with craters anywhere on the client.
let craters = [];
export function setCraters(c) { craters = c || []; }
export function getCraters() { return craters; }
