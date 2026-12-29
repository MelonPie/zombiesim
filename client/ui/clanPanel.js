// The menu of a crew of players (#77): found one, answer an invitation, who is in it, who is here without one. All of
// it is what the server says (Clans.view in server/clans.js); a button only asks. Names are untrusted: text nodes and
// the value of the input, nothing else.

const NAME = 24; // letters, as CLAN.NAME on the server
const ASK_AGAIN = 3000; // ms a button says "Really?"
const EMPTY = { clan: null, invites: [], others: [] };

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const line = (textContent) => el('span', { textContent });
const row = (...kids) => el('div', { className: 'cp-row' }, ...kids);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export class ClanPanel {
  // me(): the own username. act(action, more): ask the server.
  constructor({ me, act, onOpen, onClose }) {
    Object.assign(this, { me, act, onOpen, onClose });
    this.open = false;
    this.view = EMPTY;
    this.name = ''; // of the crew, as last put into the field, so that it shows whether somebody has typed something else
    this.input = el('input', { type: 'text', maxLength: NAME, autocomplete: 'off', placeholder: 'Name of a new crew' });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // or P would close this and M open the map
      if (e.isComposing || e.repeat) return;
      if (e.key === 'Enter') this._send();
      else if (e.key === 'Escape') this.close();
    });
    this.input.addEventListener('keyup', (e) => e.stopPropagation());
    this.send = this._button('', () => this._send());
    this.title = el('h3');
    this.invites = el('div', { className: 'cp-invites' });
    this.naming = el('div', { className: 'bp-name' }, this.input, this.send);
    this.members = el('div', { className: 'cp-list' });
    this.others = el('div', { className: 'cp-list' });
    this.own = el('div', { className: 'tp-buttons' });
    this.panel = el('div', { id: 'clanpanel', className: 'hidden' },
      this.title, this.invites, this.naming, this.members, this.own,
      el('div', { className: 'bp-title', textContent: 'Online, without a crew' }), this.others,
      el('div', { className: 'tp-buttons' }, this._button('Close', () => this.close())));
    this._draw();
    document.getElementById('uiroot').append(this.panel);
  }

  // What the server says now. Returns the invitations that are new.
  set(view) {
    const was = this.view;
    if (JSON.stringify(view) === JSON.stringify(was)) return [];
    this.view = view;
    if (view.clan?.id !== was.clan?.id || this.input.value === this.name || this.input.value === this.sent) this._fill();
    this._draw();
    return view.invites.filter((i) => !was.invites.some((o) => o.id === i.id && o.from === i.from));
  }

  failed() { this.sent = null; } // the name stays in the field, to be changed

  toggle() {
    if (this.open) { this.close(); return; }
    this.open = true;
    this._fill();
    this._draw(); // no "Really?" from the last time
    this.panel.classList.remove('hidden');
    this.onOpen();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.input.blur(); // a hidden field would go on swallowing the keys
    this.panel.classList.add('hidden');
    this.onClose();
  }

  _fill() {
    this.name = this.input.value = this.view.clan?.name || '';
    this.sent = null;
  }

  _send() {
    const name = this.input.value.trim();
    if (!name) return;
    this.input.blur();
    if (name === this.name) return;
    this.sent = this.input.value;
    this.act(this.view.clan ? 'rename' : 'found', { name });
  }

  _button(textContent, onClick) {
    const b = el('button', { textContent });
    b.addEventListener('click', () => { b.blur(); onClick(b); }); // or Space would press it again
    return b;
  }
  // One that asks once more.
  _sure(label, onClick) {
    let timer = null;
    const back = () => { clearTimeout(timer); timer = null; b.textContent = label; };
    const b = this._button(label, () => {
      if (timer) { back(); onClick(); return; }
      b.textContent = 'Really?';
      timer = setTimeout(back, ASK_AGAIN);
    });
    return b;
  }

  _draw() {
    const { clan, invites, others } = this.view, me = clan?.members.find((m) => same(m.name, this.me()));
    const leads = !!me?.leader, act = this.act;
    this.title.textContent = clan ? clan.name : 'Crew';
    this.send.textContent = clan ? 'Rename' : 'Found a crew';
    this.naming.classList.toggle('hidden', !!clan && !leads);
    if (clan && !leads) this.input.blur();
    this.invites.replaceChildren(...invites.map((i) => row(line(`${i.from} invites you to ${i.name}`),
      this._button('Accept', () => act('accept', { id: i.id })), this._button('Decline', () => act('decline', { id: i.id })))));
    this.members.replaceChildren(...(clan?.members || []).map((m) => row(
      line(`${m.name} · ${m.leader ? 'leader' : 'member'} · ${m.online ? 'online' : 'offline'}`),
      ...(leads && !m.leader ? [this._button('Make leader', () => act('leader', { name: m.name })), this._sure('Kick', () => act('kick', { name: m.name }))] : []))));
    this.own.replaceChildren(...(clan ? [
      ...(leads && clan.members.filter((m) => m.leader).length > 1 ? [this._button('Step down', () => act('stepDown'))] : []),
      this._sure('Leave crew', () => act('leave')),
    ] : []));
    this.others.replaceChildren(...(others.length ? others.map((name) => row(line(name),
      ...(clan ? [this._button('Invite', (b) => { act('invite', { name }); b.textContent = 'Asked'; setTimeout(() => { b.textContent = 'Invite'; }, ASK_AGAIN); })] : []))) : [line('Nobody else is here')]));
  }
}
