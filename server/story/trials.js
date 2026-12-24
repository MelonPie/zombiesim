// The three experiments, as something to find out rather than to read. Each save has its own
// two pitches (`secret`): the one that draws the dead and the one that drives them back. The
// readings are all anybody gets, and they are enough.

export const PITCH = { MIN: 20, MAX: 400, STEP: 10 };
const RAGE = 100; // at this much it breaks out
const CALM = 5; // per second it settles
const near = (a, b, w) => Math.exp(-(((a - b) / w) ** 2));

// Where the subject looks for a speaker, as [dx, dz] from the middle of the pen.
export const SPEAKERS = { left: [0, -1], right: [0, 1], back: [1, 0] };
// How many metres from the middle of the pen they are heard. They hang closer, but from the desk
// left and right would then sound the same.
export const HEARD = 4;

export function newSecret(rng = Math.random) {
  const draw = 120 + Math.floor(rng() * 12) * 10, off = 70 + Math.floor(rng() * 5) * 10;
  return { draw, counter: draw + off <= 380 ? draw + off : draw - off };
}

export class Trial {
  constructor(kind, secret) { Object.assign(this, { kind, secret, rage: 0, log: [], seen: {}, solved: false, broke: false, look: null }); }

  tick(dt) { this.rage = Math.max(0, this.rage - CALM * dt); }

  // One attempt. { pitch, loud 1-5, speaker, dark, hush, thumper }. Returns the reading.
  play(m) {
    const pitch = Math.max(PITCH.MIN, Math.min(PITCH.MAX, Math.round((+m.pitch || 0) / PITCH.STEP) * PITCH.STEP));
    const loud = Math.max(1, Math.min(5, Math.round(+m.loud || 1))), speaker = SPEAKERS[m.speaker] ? m.speaker : 'left';
    const text = this[this.kind]({ ...m, pitch, loud, speaker });
    if (this.rage >= RAGE) { this.broke = true; this.seen = {}; }
    this.log.push(text);
    if (this.log.length > 8) this.log.shift();
    return text;
  }

  _pull(pitch, loud) {
    const r = near(pitch, this.secret.draw, 45);
    this.rage += loud * (2 + 5 * r);
    return r;
  }

  threshold({ pitch, loud, speaker }) {
    const r = this._pull(pitch, loud), at = `${pitch} Hz, ${speaker}: `;
    if (r > 0.9 && loud >= 2) {
      this.look = speaker; this.seen[speaker] = pitch;
      if (Object.keys(this.seen).length >= 2) this.solved = true;
      return `${at}it walks to the bars on that side and presses its face to them.${this.solved ? ' The same pitch, from another side. That is it.' : ' Try the same pitch from another speaker, to be sure.'}`;
    }
    if (r > 0.9) return `${at}it leans that way. Too quiet to be sure.`;
    if (r > 0.5) { this.look = speaker; return `${at}it turns its head towards the speaker. Close.`; }
    if (r > 0.12) return `${at}a twitch in the shoulders. Something, far off.`;
    return `${at}nothing.`;
  }

  silence({ loud, dark, hush, thumper }) {
    const how = `${dark ? 'dark' : 'light on'}, ${hush ? 'pen muffled' : 'pen open'}, ${thumper ? 'thumper on the floor' : 'speaker'}: `;
    this.rage += loud * (dark ? 3 : 4);
    if (!dark) { this.look = 'left'; return `${how}it follows your lamp. While it sees you this proves nothing.`; }
    if (!thumper && !hush) { this.look = 'back'; return `${how}it hears the speaker, as before.`; }
    if (!thumper) { this.look = null; this.seen.deaf = true; } else if (hush) { this.look = 'right'; this.seen.floor = true; }
    if (this.seen.deaf && this.seen.floor) this.solved = true;
    // say what is still missing, or one repeats the half that works for ever
    const end = this.solved ? ' So it comes through the ground as well.'
      : thumper ? ' Edda: "Now the speaker, with everything else the same. Or we cannot compare."' : ' Edda: "Good. Now the same with the thumper."';
    if (!thumper) return `${how}nothing. It stands there as if switched off.${end}`;
    if (!hush) return `${how}it turns, but it may simply have heard the thump.`;
    return `${how}its feet notice first. Then it kneels down and puts its hands on the floor.${end}`;
  }

  counter({ pitch, loud }) {
    const r = near(pitch, this.secret.counter, 30), at = `${pitch} Hz: `;
    const pull = this._pull(pitch, loud);
    if (r > 0.85) this.rage = Math.max(0, this.rage - loud * 4);
    if (r > 0.85 && loud >= 2) {
      this.look = 'away'; this.seen.n = (this.seen.n || 0) + 1;
      if (this.seen.n >= 2) this.solved = true;
      return `${at}it backs into the far corner with its arms over its head.${this.solved ? ' Twice in a row.' : ' Once more, to be sure.'}`;
    }
    if (r > 0.85) return `${at}one step back. It needs to be louder.`;
    if (r > 0.3) return `${at}it shifts its weight away from the speaker. Close.`;
    if (pull > 0.5) { this.look = 'left'; return `${at}it throws itself at the bars. That is the pitch that calls it.`; }
    return `${at}it stands still.`;
  }

  // The second trial has no slider for the pitch: it plays the one found in the first. In the
  // others the pitch is the answer and must not be in here.
  view() { return { kind: this.kind, rage: Math.round(this.rage), log: this.log.slice(-5), solved: this.solved, broke: this.broke, ...(this.kind === 'silence' ? { pitch: this.secret.draw } : {}) }; }
}
