// How far one is on the way into the game (#79): downloads, connecting, building the world, ready, in. It knows
// neither page nor world; main.js tells it what happened, loading.js shows it.

export const STALL = 60; // s without any progress in downloading or building: it goes on without the rest
export const SILENT = 10; // s without an answer of the server, then the line says so

const PHASES = ['download', 'connect', 'build', 'ready', 'in'];
const share = (done, total) => (total > 0 ? Math.min(1, done / total) : 0);

export class Arrival {
  constructor() {
    this.phase = 'download';
    this.done = 0; this.total = 0;
    this.fill = 0; // of the bar, 0..1: the first half are the downloads
    this.quiet = 0; // s since something moved, counted in frames: a hidden tab does not count
  }

  get up() { return this.phase !== 'in'; }
  get stalled() { return (this.phase === 'download' || this.phase === 'build') && this.quiet >= STALL; }
  get text() {
    switch (this.phase) {
      case 'download': return this.total ? `Loading… ${this.done} / ${this.total}` : 'Loading…';
      case 'connect': return this.quiet > SILENT ? 'The server does not answer. Still trying…' : 'Connecting…';
      case 'build': return `Building the world… ${Math.floor(share(this.done, this.total) * 100)}%`;
      default: return 'Click to enter';
    }
  }

  // Only ever forward.
  _to(phase) {
    if (PHASES.indexOf(phase) <= PHASES.indexOf(this.phase)) return;
    this.phase = phase;
    this.quiet = this.done = this.total = 0;
  }
  _progress(done, total, from) {
    if (done !== this.done) this.quiet = 0;
    this.done = done; this.total = total;
    this.fill = Math.max(this.fill, from + share(done, total) / 2);
  }

  downloaded(done, total) { if (this.phase === 'download') this._progress(done, total, 0); }
  connecting() { this._to('connect'); this.fill = Math.max(this.fill, 0.5); }
  answered() { this.quiet = 0; } // the server, if only to refuse the name
  welcomed() { this._to('build'); this.answered(); } // also after the connection was lost for a while
  built(done, total) { if (this.phase === 'build') this._progress(done, total, 0.5); }
  ready() { this._to('ready'); this.fill = 1; }
  enter() { if (this.phase !== 'ready') return false; this._to('in'); return true; }
  tick(dt) { this.quiet += dt; }
}
