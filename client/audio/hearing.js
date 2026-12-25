// What reaches the ears of a sound out in the world: how loud, and from which side. Pure numbers,
// played by sfx.at(). Whatever happens at a place needs an entry in WORLD_SOUNDS.
export const WORLD_SOUNDS = { // event: the sound in sfx.js, and how many metres it carries
  explosion: { sound: 'explosion', reach: 150 },
  npcShot: { sound: 'npcShot', reach: 80 },
  towerFire: { sound: 'tower', reach: 80 },
  alarm: { sound: 'bell', reach: 70 },
  zombieDie: { sound: 'zombieDie', reach: 40 },
  humanDie: { sound: 'humanDie', reach: 40 },
  animalDie: { sound: 'meleeHit', reach: 40 },
  doorBreak: { sound: 'dig', reach: 35 },
  dig: { sound: 'dig', reach: 35 },
  glassBreak: { sound: 'glass', reach: 40 },
  snarl: { sound: 'snarl', reach: 25 },
  meleeHit: { sound: 'meleeHit', reach: 30 },
  arrowHit: { sound: 'arrowHit', reach: 30 },
  doorToggle: { sound: 'place', reach: 20 },
  place: { sound: 'place', reach: 20 },
  hammer: { sound: 'place', reach: 15 },
};
const NEAR = 3; // metres: full volume up to here, and the sound moves to the middle
const SIDE = 0.7; // furthest to one side, 1 would be one ear only

// `ear` is { x, y, z, yaw }, looking along (sin yaw, cos yaw). A place without a height is on its floor.
// pan: -1 left to 1 right. null: out of earshot.
export function hear(place, ear, reach) {
  const dx = place.x - ear.x, dz = place.z - ear.z, dy = (place.y ?? ear.y) - ear.y;
  const d = Math.hypot(dx, dy, dz);
  if (d >= reach) return null;
  const right = dz * Math.sin(ear.yaw) - dx * Math.cos(ear.yaw);
  return { volume: (1 - Math.max(0, d - NEAR) / (reach - NEAR)) ** 2, pan: SIDE * right / Math.max(d, NEAR) };
}

// The sound of an event as { sound, volume, pan }; null when it has none or is too far away.
export function worldSound(e, ear, localId) {
  const kind = WORLD_SOUNDS[e.kind];
  if (!kind) return null;
  // one's own hits are the answer to a shot, not something happening over there
  if ((e.kind === 'arrowHit' || e.kind === 'meleeHit') && e.by != null && e.by === localId) return { sound: e.head ? 'headshot' : kind.sound, volume: 1, pan: 0 };
  const heard = hear(e.from || e, ear, kind.reach);
  return heard && { sound: kind.sound, ...heard, ...(e.n ? { n: e.n } : {}) }; // n: how much of it broke
}
