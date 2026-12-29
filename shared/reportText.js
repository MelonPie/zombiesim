// The part of a bug report that says what the game was doing, as lines to read: on /bugs and in scripts/reports.mjs.
// Reports from before #74 have none of it, and any part may be missing.

const at = (p) => (p ? `${p.x}/${p.y !== undefined ? `${p.y}/` : ''}${p.z}` : '');
const pairs = (o) => Object.entries(o || {}).filter(([, v]) => v !== undefined && v !== null && v !== false && !(Array.isArray(v) && !v.length))
  .map(([k, v]) => (v === true ? k : `${k} ${Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? (v.x !== undefined && !v.type ? at(v) : `(${pairs(v)})`) : v}`)).join(', ');

function who(n) {
  const { id, kind, name, cast, x, y, z, dist, hp, order, alarm, to, ...more } = n;
  const label = [kind, cast || null, name && name !== cast ? `"${name}"` : null, id].filter(Boolean).join(' ');
  return [`${label}: ${dist} m away at ${at({ x, y, z })}`, `${hp} hp`, pairs(more), order && `order ${order.type || ''} ${at(order)}`.trim(),
    order?.leader && `leader ${order.leader}`, alarm && `alarm ${alarm === true ? '' : at(alarm)}`.trim(), to && `on the way to ${at(to)}`].filter(Boolean).join(', ');
}

export function reportText(r) {
  const g = r.game, out = [];
  if (g) {
    out.push([g.mode && `mode ${g.mode}`, g.seed !== undefined && `seed ${g.seed}`, g.clock && `${g.clock} o'clock`, g.online !== undefined && `${g.online} connected`,
      g.tickMs !== undefined && `tick ${g.tickMs} ms`, g.commit && `commit ${g.commit.slice(0, 12)}`, `taken ${g.at}${g.late ? ' (when it was sent, not at the press)' : ''}`].filter(Boolean).join(', '));
    if (g.wave) out.push(`wave: ${pairs(g.wave)}`);
    const s = g.story;
    if (s) {
      out.push(`story ${s.id}, chapter ${s.chapter?.n} "${s.chapter?.title}"${s.ending ? `, ending ${s.ending}` : ''}`);
      if (s.goal) out.push(`goal ${s.goal.n} ${s.goal.id} (${s.goal.kind}): ${s.goal.text}`);
      out.push(`flags: ${s.flags?.join(', ') || 'none'}`);
      for (const k of ['talk', 'trial', 'lead', 'waves', 'flight', 'gates', 'lift', 'bag', 'tools']) if (s[k] && pairs(s[k])) out.push(`${k}: ${pairs(s[k])}`);
      const rest = pairs({ using: s.using, subject: s.subject, deaths: s.deaths || undefined });
      if (rest) out.push(rest);
    }
    if (g.nearby) out.push(`nearby (${g.nearby.length}):`, ...g.nearby.map((n) => `  ${who(n)}`));
    if (g.failed) out.push(`could not be collected: ${pairs(g.failed)}`);
  }
  if (r.client && Object.keys(r.client).length) out.push(`browser: ${pairs(r.client)}`);
  return out;
}
