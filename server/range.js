// The part of a file a Range header asks for. Several parts at once, or nonsense: null, the whole file is a valid answer.
export function rangeOf(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) return +m[2] ? { start: Math.max(0, size - m[2]), end: size - 1 } : 'bad';
  const start = +m[1], end = m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (start >= size) return 'bad';
  return end < start ? null : { start, end };
}
