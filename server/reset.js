// A save belongs to the map it was made on: buildings, holes and lamps go by their place. One of an older
// map (no `map` number, or another one) is put aside under a name of its own and the world begins anew. It is
// never deleted and never written over: whatever goes wrong here throws, and the server does not start.

import { readFile, rename } from 'fs/promises';
import { existsSync } from 'fs';
import { dirname, join, basename } from 'path';

// The save at `path` if it was made on map `version`, or null (none there, or put aside).
export async function takeSnapshot(path, version, today = new Date().toISOString().slice(0, 10)) {
  if (!existsSync(path)) return null;
  let snap;
  try { snap = JSON.parse(await readFile(path, 'utf8')); } catch (e) { throw new Error(`${path} cannot be read (${e.message}). It was left as it is: repair it or move it away.`); }
  if (snap?.map === version) return snap;
  const to = await putAside(path, today);
  console.log(`[persistence] the saved world is of an older map (${snap?.map ?? 1}, now ${version}): kept as ${to}, a new one begins`);
  return null;
}

// Gives the save at `path` a name of its own, which it returns.
export async function putAside(path, today = new Date().toISOString().slice(0, 10)) {
  const name = basename(path, '.json');
  let to = join(dirname(path), `${name}.${today}.json`);
  for (let n = 2; existsSync(to); n++) to = join(dirname(path), `${name}.${today}-${n}.json`);
  await rename(path, to);
  return basename(to);
}
