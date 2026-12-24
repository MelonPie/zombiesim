// The Relations tab of /longsim: everybody a circle on a ring, whoever is picked in the middle, and
// lines for what is between them. Names and texts come from models and saves: text nodes only.

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids); return e; };
const node = (tag, cls = '', text = null, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; e.append(...kids); return e; };

const W = 346, H = 300, R = 104, DOT = 11, FROM = 0.15; // the ring; ties weaker than FROM are not drawn
// resentment is dashed as well, so that it does not hang on telling red from green
export const KINDS = { like: { color: '#3fb950', name: 'likes' }, resent: { color: '#ff7b72', name: 'resents', dash: '5 3' }, trust: { color: '#f1c40f', name: 'trusts the leader', dash: '1 3' } };
const PROMISE = { stand: (n) => `to stand by ${n} in the next attack`, cigarettes: (n) => `to bring ${n} cigarettes`, watch: (n) => `to take ${n}'s watch` };

// { from, to, kind, strength 0..1, both } for every line that is drawn.
export function ties(people) {
  const out = [], boss = people.find((p) => p.boss), v = (a, b) => a.bonds?.[b.name] || 0, kind = (x) => (x > 0 ? 'like' : 'resent');
  for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) {
    const a = people[i], b = people[j], x = v(a, b), y = v(b, a), ab = Math.abs(x) >= FROM, ba = Math.abs(y) >= FROM;
    if (ab && ba && kind(x) === kind(y)) out.push({ from: a.name, to: b.name, kind: kind(x), strength: (Math.abs(x) + Math.abs(y)) / 2, both: true });
    else { if (ab) out.push({ from: a.name, to: b.name, kind: kind(x), strength: Math.abs(x), both: false }); if (ba) out.push({ from: b.name, to: a.name, kind: kind(y), strength: Math.abs(y), both: false }); }
  }
  if (boss) for (const p of people) if (p !== boss && !p.dead && p.trust / 100 >= FROM) out.push({ from: p.name, to: boss.name, kind: 'trust', strength: p.trust / 100, both: false });
  return out;
}
// Where everybody stands: { name: { x, y, label: { x, y, anchor } } }
export function places(people, picked) {
  const mid = people.find((p) => p.name === picked), ring = people.filter((p) => p !== mid), out = {}, cx = W / 2, cy = H / 2;
  if (mid) out[mid.name] = { x: cx, y: cy, label: { x: cx, y: cy + DOT + 13, anchor: 'middle' } };
  ring.forEach((p, i) => {
    const a = (i / ring.length) * Math.PI * 2 - Math.PI / 2, c = Math.cos(a), s = Math.sin(a), side = Math.abs(c) > 0.3;
    out[p.name] = { x: cx + c * R, y: cy + s * R, label: { x: cx + c * (R + DOT + 5), y: cy + s * (R + DOT + (side ? 5 : 12)) + 4, anchor: side ? (c > 0 ? 'start' : 'end') : 'middle' } };
  });
  return out;
}

function drawing(people, picked, onPick) {
  const at = places(people, picked), s = svg('svg', { class: 'relations', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'who likes whom' }), defs = svg('defs');
  for (const [k, q] of Object.entries(KINDS)) defs.append(svg('marker', { id: `rel-${k}`, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 8, markerHeight: 8, markerUnits: 'userSpaceOnUse', orient: 'auto' }, svg('path', { d: 'M0 0.8 L8 4 L0 7.2 z', fill: q.color })));
  s.append(defs);
  for (const t of ties(people)) {
    const a = at[t.from], b = at[t.to], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d, bend = t.both ? 0 : t.kind === 'trust' ? -16 : 12;
    const p = [a.x + ux * DOT, a.y + uy * DOT], q = [b.x - ux * (DOT + 2), b.y - uy * (DOT + 2)], m = [(a.x + b.x) / 2 - uy * bend, (a.y + b.y) / 2 + ux * bend], mine = !picked || t.from === picked || t.to === picked;
    const l = svg('path', { d: `M${p.map((n) => n.toFixed(1))} Q${m.map((n) => n.toFixed(1))} ${q.map((n) => n.toFixed(1))}`, fill: 'none', stroke: KINDS[t.kind].color, 'stroke-width': (0.8 + t.strength * 3.2).toFixed(1), opacity: mine ? 0.85 : 0.12, 'stroke-linecap': 'round' });
    if (KINDS[t.kind].dash) l.setAttribute('stroke-dasharray', KINDS[t.kind].dash);
    if (!t.both) l.setAttribute('marker-end', `url(#rel-${t.kind})`);
    const tip = svg('title'); tip.textContent = `${t.from} ${t.both ? 'and' : KINDS[t.kind].name.replace(' the leader', '')} ${t.to}${t.both ? (t.kind === 'like' ? ' like each other' : ' resent each other') : ''}`; l.append(tip);
    s.append(l);
  }
  for (const p of people) {
    const q = at[p.name], g = svg('g', { class: `who${p.name === picked ? ' on' : ''}${p.dead ? ' dead' : ''}${p.boss ? ' boss' : ''}` });
    const letter = svg('text', { x: q.x, y: q.y + 4, 'text-anchor': 'middle', class: 'letter' }), name = svg('text', { x: q.label.x.toFixed(1), y: q.label.y.toFixed(1), 'text-anchor': q.label.anchor });
    letter.textContent = p.dead ? '✝' : p.boss ? '★' : p.name[0]; name.textContent = p.name;
    g.append(svg('circle', { cx: q.x, cy: q.y, r: DOT }), letter, name);
    g.addEventListener('click', () => onPick(p.name === picked ? null : p.name));
    s.append(g);
  }
  return s;
}

export function relationsView(data, { picked = null, onPick = () => {} } = {}) {
  const people = data?.people || [];
  if (!people.length) return [node('p', 'dim', data ? 'Nobody is left.' : 'No run yet.')];
  const p = people.find((x) => x.name === picked) || null, list = (t, l) => (l.length ? [node('h3', '', t), ...l.map((x) => node('div', '', x))] : []);
  const key = node('div', 'relkey dim', null, ...Object.values(KINDS).map((k) => { const line = svg('svg', { width: 24, height: 8 }, svg('line', { x1: 1, y1: 4, x2: 23, y2: 4, stroke: k.color, 'stroke-width': 2.4, ...(k.dash ? { 'stroke-dasharray': k.dash } : {}) })); return node('span', '', null, line, k.name); }));
  const out = [node('h2', '', 'Who they are to each other', node('small', '', `${people.filter((x) => !x.dead).length} people`)), drawing(people, p?.name || null, onPick), key];
  if (!p) return [...out, node('p', 'dim', 'The thicker the line, the stronger. An arrow: only that one feels it. Click somebody to see their past, what they believe and what they remember.')];
  out.push(node('h3', '', p.dead ? `${p.name}, who died on day ${p.dead} (${p.how})` : p.name), node('div', '', p.past), node('div', 'good', `+ ${p.strength}`), node('div', 'mid', `− ${p.burden}`));
  if (p.dead) return out;
  const feels = p.feels || 'neither good nor bad';
  const bar = node('i'); bar.style.width = `${p.mood}%`; bar.style.background = p.mood < 25 ? '#ff5a4d' : p.mood < 50 ? '#d29922' : '#3fb950';
  out.push(node('div', 'bars', null, node('span', '', 'mood'), node('div', 'bar', null, bar)), node('div', 'k-feeling', feels));
  out.push(...list('Believes', p.convictions.map((c) => `“${c}”`)), ...list('Promised', p.owes.map((o) => (PROMISE[o.kind] || PROMISE.stand)(o.to))));
  if (p.close.length) out.push(node('h3', '', 'Closest, for better or worse'), ...p.close.map((c) => node('div', '', null, node('b', c.like ? 'good' : 'bad', `${c.like ? 'likes' : 'resents'} ${c.name}`), node('span', 'dim', c.why ? `: ${c.why}` : ''))));
  out.push(...list('Remembers', p.memories));
  return out;
}
