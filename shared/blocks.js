// Block materials. Wood = discrete building cubes (durability, cracks). Earth =
// the deformable ground + building floor slabs (durability used as hits-per-depth
// when digging). Shared by server (durability/damage) and client (textures).

export const BLOCK_MATERIALS = {
  wood: { durability: 100, variants: 3, tint: 0x8a6a3a },
  earth: { durability: 60, variants: 3, tint: 0x6b5a3a },
  concrete: { durability: 2500, variants: 3, tint: 0x8c9092 }, // nobody gnaws through it (path.js)
  rock: { durability: 2500, variants: 3, tint: 0x6e6256 }, // caves of a building drawn from a plan, as hard
  brick: { durability: 220, variants: 3, tint: 0x9a5a44 }, // the walls of the town's houses (b.wall)
  // the top voxel of the ground where layout.paint covers it, earth below
  gravel: { durability: 80, variants: 1, tint: 0x807666 },
  paving: { durability: 150, variants: 1, tint: 0x96928a },
  asphalt: { durability: 240, variants: 1, tint: 0x3a3c3e },
};

// Kinds of layout.paint that are one of the materials above with a top face of its own: road
// markings and the furrows of a field. Every other kind is the material of that name.
export const GROUND_TOPS = { line: 'asphalt', soil: 'earth' };
export const groundMaterial = (kind) => GROUND_TOPS[kind] || kind || 'earth';

export const CRACK_STAGES = 4; // 0 = none, CRACK_STAGES = about to break

// A building voxel's material from its type. Floor slabs are earth (dirt); the
// rest (walls, roof) is wood — "everything that is not earth is wood".
export function materialOf(type) {
  return type === 'floor' ? 'earth' : 'wood';
}

export function durabilityOf(mat) {
  return BLOCK_MATERIALS[mat]?.durability || 100;
}

// Deterministic texture variant for a voxel (multiple textures per material).
export function variantOf(i, k, j, n) {
  let h = (i * 73856093) ^ (k * 19349663) ^ (j * 83492791);
  h = (h ^ (h >>> 13)) >>> 0;
  return h % n;
}

// Health fraction (1 → full, 0 → broken) to a crack stage (0..CRACK_STAGES).
export function crackStage(frac) {
  if (frac >= 0.999) return 0;
  const s = Math.ceil((1 - frac) * CRACK_STAGES);
  return Math.max(1, Math.min(CRACK_STAGES, s));
}
