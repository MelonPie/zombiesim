// Which square of the grid each of somebody's own things lies on (`h.squares`, #80). Only for the picture: no rule of
// the game reads it, and one that is missing or wrong is made right as soon as somebody asks.

import { arrange, moveTo } from '../shared/squares.js';

export const squaresOf = (h) => (h.squares = arrange(h.squares, h.inventory));

export const sortSquare = (h, id, index) => moveTo(squaresOf(h), id, index);

// Asked BEFORE `id` is put into the own inventory: a free square is kept for it. What one has already joins its own
// square, and if nothing arrives the square is free again the next time somebody asks.
export function aimSquare(h, id, index) {
  const list = squaresOf(h);
  if (!list.includes(id) && Number.isInteger(index) && list[index] === null) list[index] = id;
}
