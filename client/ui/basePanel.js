// The menu of a base's marker (#63): its name, which anybody may change, and how far it reaches.
// `sections` is where storage (#68) and people (#69) go. Names are untrusted: they only ever get
// into the page as the value of the input, or through `esc` where a prompt is made of markup.

import { BASE } from '@shared/bases.js';
import { PLAYER } from '@shared/constants.js';

const MARKS = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => MARKS[c]);

const REACH = PLAYER.INTERACT_RANGE * 1.5; // as the server has it (server/bases.js)

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

export class BasePanel {
  constructor({ onRename, onClose }) {
    this.onRename = onRename;
    this.onClose = onClose;
    this.id = null;
    this.name = ''; // as last heard, so that it shows whether somebody has typed something else
    this.old = null; // the name before the one just sent, until the server answers
    this.input = el('input', { type: 'text', maxLength: BASE.NAME, autocomplete: 'off' });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // or M would open the map
      if (e.isComposing || e.repeat) return;
      if (e.key === 'Enter') this._save();
      else if (e.key === 'Escape') this.close();
    });
    this.input.addEventListener('keyup', (e) => e.stopPropagation());
    const save = el('button', { textContent: 'Save' }), close = el('button', { textContent: 'Close' });
    save.addEventListener('click', () => this._save());
    close.addEventListener('click', () => this.close());
    this.sections = el('div', { className: 'bp-sections' });
    this.panel = el('div', { id: 'basepanel', className: 'hidden' },
      el('h3', { textContent: 'Base' }),
      el('div', { className: 'bp-name' }, this.input, save),
      el('div', { className: 'bp-size', textContent: `${BASE.SIZE} × ${BASE.SIZE} m around this marker` }),
      this.sections,
      el('div', { className: 'tp-buttons' }, close));
    document.getElementById('uiroot').append(this.panel);
  }

  get open() { return this.id !== null; }

  show(record) {
    this.id = record.id;
    this.name = this.input.value = record.name || '';
    this.old = null;
    this.panel.classList.remove('hidden');
  }

  // With every message of the server. No record: the marker is gone.
  refresh(record, distance) {
    if (!this.open) return;
    if (!record || distance > REACH) { this.close(); return; }
    if (record.name === this.old) return;
    if (this.input.value === this.name) this.input.value = record.name;
    this.name = record.name;
    this.old = null;
  }

  close() {
    if (!this.open) return;
    this.id = null;
    this.input.blur(); // a hidden field would go on swallowing the keys
    this.panel.classList.add('hidden');
    this.onClose();
  }

  _save() {
    const name = this.input.value.trim();
    if (!name) return;
    this.input.blur();
    if (name === this.name) return;
    this.old = this.name;
    this.name = this.input.value;
    this.onRename(this.id, name);
  }
}
