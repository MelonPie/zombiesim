// The squares of the inventory (#80, #82): which item lies on which. Only a picture, the amounts are in the
// inventory { id: qty } beside it. A list of item ids and nulls, a row after the other.

export const COLS = 8, SQUARES = 40;

// The list made right for this inventory, as a new one: what is gone leaves its square, what is new takes the first
// free one, each kind is there exactly once. Any rubbish will do for `squares`.
export function arrange(squares, inventory) {
  const missing = new Set(Object.entries(inventory || {}).filter(([, n]) => n > 0).map(([id]) => id));
  const list = (Array.isArray(squares) ? squares : []).map((id) => (missing.delete(id) ? id : null));
  let gap = 0;
  for (const id of missing) {
    while (list[gap]) gap++;
    list[gap] = id;
  }
  const filled = list.findLastIndex(Boolean) + 1;
  list.length = Math.min(list.length, filled);
  while (list.length < SQUARES || list.length % COLS) list.push(null);
  return list;
}

// Put `id` on that square; what lies there takes its old one. The index comes from a browser.
export function moveTo(squares, id, index) {
  const from = id ? squares.indexOf(id) : -1;
  if (from < 0 || !Number.isInteger(index) || index < 0 || index >= squares.length) return false;
  [squares[from], squares[index]] = [squares[index], squares[from]];
  return true;
}
