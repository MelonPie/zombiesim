// Organized horde overlays: the three leaders' attack plans on the right, the
// zombies' lobby chat on the left. Both are read-only — the server owns all of
// this, the client only renders what rides in on S2C.HORDE.
//
// Same shape as HUD: cache the elements, guard every use (they only exist on
// llmzombie.html), and never touch the DOM if the page has no panels.

// One colour per faction, reused by the plan card border and the chat name so
// "who follows whom" reads at a glance.
const FACTION_COLORS = ['#e74c3c', '#3498db', '#2ecc71'];
const CHAT_MAX = 40;

export function factionColor(i) {
  return FACTION_COLORS[i % FACTION_COLORS.length] || '#f1c40f';
}

export class HordeLLM {
  constructor() {
    this.planEl = document.getElementById('planpanel');
    this.chatEl = document.getElementById('zchat');
    this.visible = true;
    this.lastChat = 0; // highest chat row id rendered, so appends stay idempotent
  }

  get present() {
    return !!(this.planEl && this.chatEl);
  }

  // { wave, plans, chat, full } — `full` replaces the chat (join/reset),
  // otherwise `chat` holds only the rows added since the last message.
  apply(msg) {
    if (!this.present || !msg) return;
    if (msg.full) {
      this.chatEl.innerHTML = '';
      this.lastChat = 0;
    }
    if (msg.plans) this._renderPlans(msg.plans);
    if (msg.chat?.length) this._appendChat(msg.chat);
    this._sync();
  }

  _renderPlans(plans) {
    if (!plans.length) {
      this.planEl.innerHTML = '';
      return;
    }
    this.planEl.innerHTML = plans.map((p, i) => {
      const c = factionColor(p.id ?? i);
      const cls = ['plan', p.pending ? 'pending' : '', p.offline ? 'offline' : ''].filter(Boolean).join(' ');
      const foot = p.staged
        ? `${p.followers} following · ${p.staged} massing`
        : `${p.followers} following`;
      return `<div class="${cls}" style="border-color:${c}">
        <div class="plan-leader" style="color:${c}">${esc(p.leader)}</div>
        <div class="plan-tag">${esc(p.side)} · ${esc(p.tactic)}${p.move && p.move !== 'straight' ? ` · ${esc(p.move)}` : ''}</div>
        <div class="plan-text">${esc(p.text)}</div>
        <div class="plan-foot">${foot}</div>
      </div>`;
    }).join('');
  }

  _appendChat(rows) {
    for (const r of rows) {
      if (r.i <= this.lastChat) continue; // already rendered (snapshot overlap)
      this.lastChat = r.i;
      const div = document.createElement('div');
      div.className = r.leader ? 'zrow leader' : 'zrow';
      div.innerHTML = `<span class="zname" style="color:${factionColor(r.faction)}">${esc(r.name)}</span>: ${esc(r.text)}`;
      this.chatEl.appendChild(div);
    }
    // the panel is bottom-anchored, so old rows just fall off the top
    while (this.chatEl.childElementCount > CHAT_MAX) this.chatEl.removeChild(this.chatEl.firstChild);
  }

  toggle() {
    this.visible = !this.visible;
    this._sync();
  }

  _sync() {
    if (!this.present) return;
    const showPlans = this.visible && this.planEl.childElementCount > 0;
    const showChat = this.visible && this.chatEl.childElementCount > 0;
    this.planEl.classList.toggle('hidden', !showPlans);
    this.chatEl.classList.toggle('hidden', !showChat);
  }
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
  ));
}
