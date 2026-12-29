import { WOOD_JOINTS } from './relief.js';

// Which board, brick or paving slab a place in the world belongs to (#81): each has a tone of its own. Rows and
// widths go on through the whole world, never per picture of 2 m. `piece()` in blockMaterial.js counts the same
// way with these numbers, and the joints of the relief lie on the borders (test/pieces.test.js).
export const PATTERN = { wood: { rows: 7, wide: 2 / 3 }, brick: { rows: 12, wide: 1 / 6 }, paving: { rows: 5, wide: 0.4 } }; // rows a metre, width in metres
export const WOOD_FROM = WOOD_JOINTS.map((px) => px / 256); // where the boards of each row begin, in metres

export function pieceAt(name, x, y) {
  const { rows, wide } = PATTERN[name], r = Math.floor(y * rows);
  const from = name === 'wood' ? WOOD_FROM[((r % 14) + 14) % 14] : (((r % 2) + 2) % 2) * wide / 2;
  return [Math.floor((x - from) / wide), r];
}
