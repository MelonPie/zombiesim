// The order wheel: opens on a survivor with E, one slice per thing you can tell them.
// While it is open they stand still and look at you (the server holds them).

const CREW = [
  { id: 'follow', label: 'Follow me', icon: '👣' },
  { id: 'stay', label: 'Stay here', icon: '✋' },
  { id: 'patrol', label: 'Patrol the area', icon: '🔭' },
  { id: 'loot', label: 'Loot nearby', icon: '📦' },
  { id: 'guard', label: 'Guard building', icon: '🏠' },
  { id: 'bag', label: 'Open inventory', icon: '🎒' },
];
const STRANGER = [{ id: 'join', label: 'Join us', icon: '🤝' }];
const DOING = {
  follow: 'following', stay: 'holding here', patrol: 'patrolling', loot: 'looting', guard: 'guarding a building',
  tower: 'manning a tower', idle: 'no orders', talk: 'listening', fight: 'fighting', help: 'helping', angry: 'defending against a player', down: 'knocked over', flee: 'falling back', bench: 'working at the bench',
};
const R = 170, INNER = 66, C = 190; // svg units

export class OrderWheel {
  constructor({ onPick, onClose }) {
    this.onPick = onPick; // (survivorId, option id)
    this.onClose = onClose;
    this.id = null;
    this.el = document.createElement('div');
    this.el.id = 'orderwheel';
    this.el.className = 'hidden';
    document.getElementById('uiroot').appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      const slice = e.target.closest('[data-pick]');
      if (slice) this.pick(slice.dataset.pick); else this.close();
    });
  }

  get open() { return this.id !== null; }

  show(id, data) {
    this.id = id;
    this.options = data.faction ? CREW : STRANGER;
    const n = this.options.length, step = (Math.PI * 2) / n, gap = n > 1 ? 0.02 : 0;
    const at = (a, r) => `${(C + Math.sin(a) * r).toFixed(1)} ${(C - Math.cos(a) * r).toFixed(1)}`;
    const slices = this.options.map((o, i) => {
      const a0 = (i - 0.5) * step + gap, a1 = (i + 0.5) * step - gap, mid = i * step, big = a1 - a0 > Math.PI ? 1 : 0;
      const shape = n === 1
        ? `<circle cx="${C}" cy="${C}" r="${R}"/>`
        : `<path d="M${at(a0, INNER)} L${at(a0, R)} A${R} ${R} 0 ${big} 1 ${at(a1, R)} L${at(a1, INNER)} A${INNER} ${INNER} 0 ${big} 0 ${at(a0, INNER)}Z"/>`;
      const [x, y] = at(n === 1 ? Math.PI : mid, 118).split(' ');
      const active = data.order === o.id || (o.id === 'guard' && data.stationed);
      return `<g data-pick="${o.id}" class="slice${active ? ' active' : ''}">${shape}`
        + `<text class="icon" x="${x}" y="${y - 6}">${o.icon}</text><text x="${x}" y="${+y + 20}">${o.label}</text>`
        + (n > 1 ? `<text class="key" x="${x}" y="${+y + 36}">${i + 1}</text>` : '<text class="key" x="' + x + '" y="' + (+y + 36) + '">E</text>') + '</g>';
    }).join('');
    this.el.innerHTML = `<svg viewBox="0 0 380 380">${slices}<circle class="hub" cx="${C}" cy="${C}" r="${INNER - 4}"/></svg>`
      + '<div class="hub-text"><b></b><span></span><span></span></div>';
    const [name, doing, hp] = this.el.querySelectorAll('.hub-text > *');
    name.textContent = data.name || 'Survivor';
    doing.textContent = data.faction ? DOING[data.order || (data.tower ? 'tower' : data.stationed ? 'guard' : data.mind === 'bench' ? 'bench' : 'idle')] : 'a stranger';
    hp.textContent = `${data.hp} / ${data.maxHp} HP`;
    this.el.classList.remove('hidden');
  }

  pick(id) {
    const who = this.id;
    this.close(id === 'bag');
    this.onPick(who, id);
  }

  // Number keys pick a slice, E takes the only one or closes. True if it was for us.
  key(code) {
    if (!this.open) return false;
    if (code === 'Escape' || (code === 'KeyE' && this.options.length > 1)) { this.close(); return true; }
    const i = code === 'KeyE' ? 0 : code.startsWith('Digit') ? +code.slice(5) - 1 : -1;
    if (this.options[i]) { this.pick(this.options[i].id); return true; }
    return false;
  }

  // `keep`: the conversation goes on (their bag opens next)
  close(keep = false) {
    if (!this.open) return;
    const who = this.id;
    this.id = null;
    this.el.classList.add('hidden');
    this.onClose(who, keep);
  }
}
