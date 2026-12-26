// The music of the main menu (#62). Browsers may refuse sound until somebody has pressed something, so
// it tries at once and then again with every press until one counts (Escape, for one, does not).
const KEY = 'zs_menu_music'; // localStorage: 'off', or not there
const PRESSES = ['pointerup', 'keydown', 'click'];

export class MenuMusic {
  constructor({ audio, store, page, button, fade = fadeIn }) {
    Object.assign(this, { audio, store, page, button, fade });
    this._press = (e) => { if (e.target !== this.button) this.start(); };
  }

  get on() { return this.store.getItem(KEY) !== 'off'; }

  async start() {
    if (!this.on || !this.audio.paused) return;
    let plays = true;
    this.audio.volume = 0; // before it plays, or the fade begins with a blip
    try { await this.audio.play(); } catch { plays = false; }
    if (!this.on) { this.stop(); return; } // switched off meanwhile
    this._listen(!plays);
    if (plays) this.fade(this.audio);
  }

  stop() { this._listen(false); this.audio.pause(); }

  toggle() {
    if (this.on) { this.store.setItem(KEY, 'off'); this.stop(); } else { this.store.removeItem(KEY); this.start(); }
  }

  _listen(yes) { for (const t of PRESSES) this.page[yes ? 'addEventListener' : 'removeEventListener'](t, this._press); }
}

let timer = 0;
function fadeIn(audio, seconds = 3) {
  clearInterval(timer);
  const t0 = performance.now();
  timer = setInterval(() => {
    audio.volume = Math.min(1, (performance.now() - t0) / 1000 / seconds);
    if (audio.volume === 1 || audio.paused) clearInterval(timer);
  }, 50);
}
