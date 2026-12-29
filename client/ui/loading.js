// The loading screen (#79): a picture from the game, a hint, a bar, and the click that enters. How far one is
// says arrival.js, what happens on entering main.js. Until then nothing may get through to the game: no key,
// no click, and main.js holds back sounds and messages.

import { publicUrl } from '../publicUrl.js';
import { Deck, hintsFor } from './hints.js';

const CHANGE = 8; // s, then another picture and another hint
const PICTURES = 4; // of each mode, client/public/loading/<mode>-<n>.webp
const HELD = ['keydown', 'keyup', 'mousedown', 'mouseup', 'wheel'];

export class LoadingScreen {
  constructor(arrival, mode, { onEnter }) {
    this.arrival = arrival;
    this.root = document.getElementById('loading');
    this.hint = document.getElementById('loading-hint');
    this.bar = document.getElementById('loading-fill');
    this.line = document.getElementById('loading-go');
    this.layers = [...this.root.querySelectorAll('.ld-pic')];
    this.hints = new Deck(hintsFor(mode));
    this.pictures = new Deck(Array.from({ length: PICTURES }, (_, i) => publicUrl(`loading/${mode}-${i + 1}.webp`)));
    this.left = CHANGE;
    this.hint.textContent = this.hints.next();
    this._picture(true);
    this.root.addEventListener('click', () => { if (this.arrival.enter()) onEnter(); });
    // Only stopped on their way, never prevented: F5 and Enter on the button go on working.
    this._hold = (e) => { if (!e.target.closest?.('#login, #stories')) e.stopImmediatePropagation(); };
    for (const kind of HELD) window.addEventListener(kind, this._hold, { capture: true, passive: true });
    // what is typed and clicked in front of the screen stays there
    for (const id of ['login', 'stories']) for (const kind of HELD) document.getElementById(id)?.addEventListener(kind, (e) => e.stopPropagation(), { passive: true });
  }

  // Loads the next picture; `now` shows it as soon as it is there. One that fails is left out.
  _picture(now = false) {
    const url = this.pictures.next();
    this.next = null;
    if (!url) return;
    const img = new Image();
    img.onload = () => { this.next = url; if (now) this._show(); };
    img.onerror = () => { this.pictures.drop(url); this._picture(now); };
    img.src = url;
  }
  _show() {
    if (!this.next) return; // not there yet: the old one stays
    const [front, back] = this.layers;
    back.style.backgroundImage = `url("${this.next}")`;
    back.classList.add('on'); front.classList.remove('on');
    this.layers.reverse();
    this._picture();
  }

  frame(dt) {
    const { text, fill, phase } = this.arrival;
    if (this.line.textContent !== text) this.line.textContent = text;
    this.bar.style.width = `${(fill * 100).toFixed(1)}%`;
    if (phase === 'ready' && this.line.disabled) {
      this.line.disabled = false;
      this.root.classList.add('ready');
      this.line.focus({ preventScroll: true });
    }
    if ((this.left -= dt) > 0) return;
    this.left = CHANGE;
    this.hint.textContent = this.hints.next();
    this._show();
  }

  hide() {
    this.root.classList.add('hidden');
    for (const kind of HELD) window.removeEventListener(kind, this._hold, { capture: true });
  }
}
