// Player chat, on the right. (The zombies' lobby chat of the horde arena is another
// thing on the other side of the screen: ui/hordellm.js.) Enter starts a message,
// Enter again sends it, Escape drops it. Also owns the cheat menu that the server
// unlocks for whoever knows what to type.

const KEEP = 50; // lines

const CHEATS = [
  ['gear', 'Get starting gear'], ['heal', 'Full health'], ['god', ''], ['hunger', ''], ['fly', ''], ['map', ''], ['free', ''], ['survivor', 'Spawn a survivor'],
  ['clear', 'Kill zombies nearby'], ['day', 'Make it day'], ['night', 'Make it night'], ['startOver', 'Start the map over…'],
];

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

export class Chat {
  // onFocus / onBlur: typing needs the keyboard, so the game has to let go of it.
  // onWholeMap(on): whether the map shows everything. onFreeBuild(on): whether building costs nothing.
  constructor(net, { onFocus, onBlur, toast, onWholeMap, onFreeBuild }) {
    this.net = net;
    this.toast = toast;
    this.onWholeMap = onWholeMap;
    this.onFreeBuild = onFreeBuild;
    this.onFocus = onFocus; this.onBlur = onBlur;
    this.typing = false;
    this.menuOpen = false;
    const root = document.getElementById('uiroot');

    this.lines = el('div', { className: 'chat-lines' });
    this.input = el('input', { type: 'text', maxLength: 200, placeholder: 'Enter: write to the others', autocomplete: 'off' });
    this.box = el('div', { id: 'chat' }, el('div', { className: 'chat-title', textContent: '💬 Players' }), this.lines, this.input);
    this.input.addEventListener('focus', () => { this.typing = true; this.box.classList.add('typing'); onFocus(); });
    this.input.addEventListener('blur', () => { this.typing = false; this.box.classList.remove('typing'); onBlur(); });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // or W would walk and I open the inventory
      if (e.key === 'Enter' && !e.isComposing) {
        const text = this.input.value.trim();
        if (text) net.chat(text);
        this.input.value = '';
        this.input.blur();
      } else if (e.key === 'Escape') {
        this.input.value = '';
        this.input.blur();
      }
    });

    this.btn = el('button', { id: 'cheatbtn', className: 'hidden', title: 'Cheats', textContent: '🧟 Romero' });
    this.btn.addEventListener('click', () => { this.btn.blur(); if (this.menuOpen) this.closeMenu(); else this.openMenu(); });
    this.menu = el('div', { id: 'cheatmenu', className: 'hidden' }, el('h3', { textContent: 'Romero' }));
    this.cheatButtons = {};
    for (const [action, label] of CHEATS) {
      const b = el('button', { textContent: label });
      b.addEventListener('click', () => { b.blur(); if (action === 'startOver') this.over.show(); else net.cheat(action); });
      this.menu.append((this.cheatButtons[action] = b));
    }
    this.over = this._startOver();
    this.menu.append(
      this.over.box,
      el('p', { className: 'set-hint', textContent: 'Day, night and killed zombies change the world for everyone in it.' }),
      el('div', { className: 'set-buttons' }, el('button', { textContent: 'Close', onclick: () => this.closeMenu() })),
    );
    root.append(this.box, this.btn, this.menu);
  }

  // Not one click: which map, and the word (server/startOver.js asks for both again).
  _startOver() {
    const o = { map: null, sent: false, maps: {} };
    const ready = () => !!o.map && !o.sent && o.input.value === 'RESET';
    const draw = () => { o.go.disabled = !ready(); for (const [k, b] of Object.entries(o.maps)) b.classList.toggle('on', k === o.map); };
    const go = () => { if (!ready()) return; o.sent = true; draw(); this.net.cheat('startOver', { map: o.map, word: o.input.value }); };
    o.box = el('div', { className: 'cheat-over hidden' }, el('p', { textContent: 'For everybody: what was built, dug and stored is gone, crews too. Players keep what they carry.' }));
    for (const [k, label] of [['same', 'Same map, as new'], ['other', 'Another map']]) {
      o.maps[k] = el('button', { textContent: label });
      o.maps[k].addEventListener('click', () => { o.map = k; draw(); o.input.focus(); });
    }
    o.input = el('input', { type: 'text', maxLength: 10, placeholder: 'Type RESET to confirm', autocomplete: 'off' });
    o.input.addEventListener('input', draw);
    o.input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') go(); else if (e.key === 'Escape') this.closeMenu(); });
    o.go = el('button', { className: 'cheat-go', textContent: 'Start over' });
    o.go.addEventListener('click', go);
    o.box.append(o.maps.same, o.maps.other, o.input, o.go);
    o.again = () => { o.sent = false; draw(); };
    o.hide = () => { o.map = null; o.input.value = ''; o.box.classList.add('hidden'); o.again(); };
    o.show = () => { if (o.box.classList.contains('hidden')) o.box.classList.remove('hidden'); else o.hide(); };
    draw();
    return o;
  }

  focus() { this.input.focus(); }

  openMenu() {
    if (this.menuOpen) return;
    this.menuOpen = true;
    this.menu.classList.remove('hidden');
    this.onFocus();
  }

  closeMenu() {
    if (!this.menuOpen) return;
    this.menuOpen = false;
    this.menu.classList.add('hidden');
    this.over.hide();
    this.onBlur();
  }

  // { lines: [{ name, text }], full, notice, cheats: { god, fly, map, free?, hunger?, startOver? } | null, done, failed }
  apply(msg) {
    if (msg.full) this.lines.replaceChildren();
    for (const l of msg.lines || []) this._add(l.name ? el('b', { textContent: l.name + ': ' }) : null, l.text, !l.name ? 'notice' : l.name === this.net.name ? 'own' : ''); // no name: the game says it
    if (msg.notice) this._add(null, msg.notice, 'notice');
    if (msg.done) this.toast(msg.done, '#2ecc71');
    if (msg.failed) { this.toast(msg.failed, '#e74c3c'); this.over.again(); }
    if (msg.cheats === undefined) return;
    this.onWholeMap?.(!!msg.cheats?.map);
    this.onFreeBuild?.(!!msg.cheats?.free);
    this.btn.classList.toggle('hidden', !msg.cheats);
    if (!msg.cheats) this.closeMenu();
    else {
      for (const [action, label] of [['god', "Can't die"], ['fly', 'Fly'], ['map', 'Whole map'], ['free', 'Free building']]) {
        this.cheatButtons[action].textContent = `${label}: ${msg.cheats[action] ? 'ON' : 'off'}`;
        this.cheatButtons[action].classList.toggle('on', !!msg.cheats[action]);
      }
      for (const action of ['free', 'survivor']) this.cheatButtons[action].classList.toggle('hidden', msg.cheats.free === undefined); // the story
      const { hunger } = msg.cheats, b = this.cheatButtons.hunger; // the other way round: the cheat is in use when it is off
      b.textContent = `Hunger: ${hunger ? 'on' : 'OFF'}`;
      b.classList.toggle('on', hunger === false);
      b.classList.toggle('hidden', hunger === undefined);
      this.cheatButtons.startOver.classList.toggle('hidden', !msg.cheats.startOver);
    }
  }

  _add(name, text, cls) {
    // keep reading where you are if you scrolled up
    const atEnd = this.lines.scrollHeight - this.lines.scrollTop - this.lines.clientHeight < 30;
    this.lines.append(el('div', { className: 'chat-line ' + cls }, ...(name ? [name] : []), text)); // text nodes: never HTML
    while (this.lines.childElementCount > KEEP) this.lines.firstChild.remove();
    if (atEnd) this.lines.scrollTop = this.lines.scrollHeight;
  }
}
