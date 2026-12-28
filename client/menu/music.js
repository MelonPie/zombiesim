// The music of the main menu (#62). Browsers may refuse sound until somebody has pressed something, so
// it tries at once and then again with every press until one counts (Escape, for one, does not).
const KEY = 'zs_menu_music'; // localStorage: 'off', or not there
const PRESSES = ['pointerup', 'keydown', 'click'];
const LABELS = { off: '♪ Music off', waiting: '♪ Click for music', on: '♪ Music on' };

export class MenuMusic {
  constructor({ audio, store, page, button, fade = fadeIn }) {
    Object.assign(this, { audio, store, page, button, fade });
    this._press = (e) => { if (!this._isClick(e)) this.start(); };
    for (const t of ['play', 'pause']) audio.addEventListener(t, () => this._show());
  }

  get on() { return this.store.getItem(KEY) !== 'off'; }
  // Waiting: switched on, but the browser refused. An audio that may play is not paused, even while it loads.
  get state() { return !this.on ? 'off' : this.audio.paused ? 'waiting' : 'on'; }

  async start() {
    if (this.state !== 'waiting') { this._show(); return; }
    let plays = true;
    this.audio.volume = 0; // before it plays, or the fade begins with a blip
    try {
      const answer = this.audio.play();
      this._show();
      await answer;
    } catch { plays = false; }
    if (!this.on) { this.stop(); return; } // switched off meanwhile
    this._listen(!plays);
    this._show();
    if (plays) this.fade(this.audio);
  }

  stop() { this._listen(false); this.audio.pause(); this._show(); }

  // The switch. While it waits a click starts the music: it must not switch off what nobody has heard.
  click() {
    if (this.state === 'on') { this.store.setItem(KEY, 'off'); this.stop(); } else { this.store.removeItem(KEY); this.start(); }
  }

  // Mouse, Enter and Space on the switch end in its click. If they started the music before that, the click would stop it.
  _isClick(e) { return e.target === this.button && (e.type !== 'keydown' || e.key === 'Enter' || e.key === ' '); }

  _show() { this.button.textContent = LABELS[this.state]; }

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
