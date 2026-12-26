import { PLAYER, WEAPONS, HUNGER, BREATH } from '@shared/constants.js';

// HUD: health, ammo, weapon name, interaction prompt, toasts, mode banner.
export class HUD {
  constructor() {
    this.fill = document.getElementById('healthfill');
    this.htext = document.getElementById('healthtext');
    this.hungerEl = document.getElementById('hungerbar'); // normal world only: guard every use
    this.hungerFill = document.getElementById('hungerfill');
    this.hungerText = document.getElementById('hungertext');
    this.airEl = document.getElementById('airbar');
    this.airFill = document.getElementById('airfill');
    this.airText = document.getElementById('airtext');
    this.ammoEl = document.getElementById('ammo');
    this.promptEl = document.getElementById('prompt');
    this.bannerEl = document.getElementById('modebanner');
    this.toastEl = document.getElementById('toasts');
    this.crosshair = document.getElementById('crosshair');
    this.downedEl = document.getElementById('downed');
    // horde-mode wave HUD (only present on llmzombie.html — guard every use)
    this.waveEl = document.getElementById('waveinfo');
    this.waveBannerEl = document.getElementById('wavebanner');
    // main-world survivor tally (only present on survival.html — guard every use)
    this.survivorsEl = document.getElementById('survivors');
  }

  // Crew tally: recruited faction survivors (player bodies excluded), how many
  // of them are unposted, and how many wanderers are still free to recruit.
  // Hidden while the world holds neither — an empty "0 survivors" is noise.
  setSurvivors({ crew = 0, idle = 0, free = 0 } = {}) {
    const el = this.survivorsEl;
    if (!el) return;
    if (!crew && !free) {
      el.classList.add('hidden');
      return;
    }
    const parts = [`👥 <b>${crew}</b> ${crew === 1 ? 'survivor' : 'survivors'}`];
    if (crew) parts.push(`<b>${idle}</b> idle`);
    if (free) parts.push(`<span class="sv-free"><b>${free}</b> to recruit</span>`);
    el.innerHTML = parts.join(' · ');
    el.classList.remove('hidden');
  }

  // Persistent top-center wave status from the per-tick wave state.
  setWave(info) {
    if (!this.waveEl || !info) return;
    this.waveEl.classList.remove('hidden');
    if (info.state === 'active') {
      this.waveEl.textContent = `Wave ${info.wave} — ${info.remaining} ${info.remaining === 1 ? 'zombie' : 'zombies'}`;
    } else if (info.state === 'gameover') {
      this.waveEl.textContent = `Game over — you survived ${info.wave} ${info.wave === 1 ? 'wave' : 'waves'}`;
    } else {
      this.waveEl.textContent = info.wave === 0
        ? `First wave in ${info.t}s`
        : `Wave ${info.wave} cleared — next wave in ${info.t}s`;
    }
  }

  // Big center announcement, fades out (wave start / game over).
  announceWave(text, color = '#e74c3c') {
    if (!this.waveBannerEl) return;
    const el = this.waveBannerEl;
    el.textContent = text;
    el.style.color = color;
    el.classList.remove('hidden');
    el.classList.remove('waveband-fade');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add('waveband-fade');
    clearTimeout(this._waveBannerT);
    this._waveBannerT = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  setHealth(hp, maxHp = PLAYER.MAX_HEALTH) {
    this.maxHp = maxHp;
    const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    this.fill.style.width = pct + '%';
    this.htext.textContent = `${Math.round(hp)} / ${maxHp}`;
  }

  // 0..100, or undefined where nobody gets hungry.
  setHunger(v) {
    if (!this.hungerEl || v === this.hunger) return;
    this.hunger = v;
    this.hungerEl.classList.toggle('hidden', v === undefined);
    this.hungerEl.classList.toggle('weak', v < HUNGER.WEAK);
    if (v === undefined) return;
    this.hungerFill.style.width = `${v}%`;
    this.hungerText.textContent = v <= 0 ? 'STARVING' : v < HUNGER.WEAK ? 'hungry' : `food ${v}`;
  }

  // Seconds of air left under water, undefined = full: no bar.
  setAir(air) {
    if (!this.airEl || air === this.air) return;
    this.air = air;
    this.airEl.classList.toggle('hidden', air === undefined);
    this.airEl.classList.toggle('low', air < BREATH.LOW);
    if (air === undefined) return;
    this.airFill.style.width = `${(100 * air) / BREATH.AIR}%`;
    this.airText.textContent = air > 0 ? 'air' : 'NO AIR';
  }

  // The equipped weapon name is no longer shown as text — the active tool-belt
  // slot is highlighted instead. We only surface ammo for ranged weapons here:
  // guns read "loaded / reserve", the thrown grenade just its count.
  setWeapon(weaponId, ammo, mag = null) {
    const def = WEAPONS[weaponId];
    if (!def || def.type !== 'ranged') {
      this.ammoEl.textContent = '';
      this.ammoEl.style.color = '#888';
      return;
    }
    if (this.reloadUntil && performance.now() < this.reloadUntil) {
      this.ammoEl.textContent = '⟳ reloading';
      this.ammoEl.style.color = '#f39c12';
      return;
    }
    if (mag === null) {
      this.ammoEl.textContent = `▶ ${ammo}`;
      this.ammoEl.style.color = ammo > 0 ? '#f1c40f' : '#c0392b';
    } else {
      this.ammoEl.textContent = `▶ ${mag} / ${ammo}`;
      this.ammoEl.style.color = mag > 0 ? '#f1c40f' : '#c0392b';
    }
  }

  // Show the reloading state for `seconds` (the server sends the duration).
  setReloading(seconds) {
    this.reloadUntil = performance.now() + seconds * 1000;
  }

  isReloading() {
    return !!this.reloadUntil && performance.now() < this.reloadUntil;
  }

  setPrompt(text) {
    if (text) {
      this.promptEl.innerHTML = text;
      this.promptEl.classList.remove('hidden');
    } else {
      this.promptEl.classList.add('hidden');
    }
  }

  setBuildMode(on) {
    this.bannerEl?.classList.toggle('hidden', !on); // story.html has none
    this.crosshair.classList.toggle('hidden', on || this.downed);
  }

  // Downed: no body left to act with. The banner stays up (a toast scrolls away
  // long before the next wave does), health reads empty and the crosshair goes —
  // a live crosshair over a corpse is what made shooting-while-dead look valid.
  setDowned(on, text = '') {
    this.downed = on;
    if (this.downedEl) {
      this.downedEl.textContent = text;
      this.downedEl.classList.toggle('hidden', !on);
    }
    this.crosshair.classList.toggle('hidden', on);
    if (on) this.setHealth(0, this.maxHp || PLAYER.MAX_HEALTH);
  }

  // Brief red crosshair pop confirming your own headshot (no toast — you can
  // land several a second).
  // Four ticks around the crosshair: white for a hit on the body, red and larger when
  // it was the last one (report i12bp). The headshot pop comes on top of it.
  hitMarker(kill = false) {
    if (!this.crosshair) return;
    this.hitEl ??= this.crosshair.parentElement.appendChild(Object.assign(document.createElement('div'), { id: 'hitmarker' }));
    this.hitEl.className = '';
    void this.hitEl.offsetWidth; // restart the CSS animation
    this.hitEl.className = kill ? 'kill' : 'hit';
  }

  headshotMarker() {
    const el = this.crosshair;
    if (!el) return;
    el.classList.remove('headshot');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add('headshot');
    clearTimeout(this._headshotT);
    this._headshotT = setTimeout(() => el.classList.remove('headshot'), 400);
  }

  toast(text, color = '#f1c40f') {
    const el = document.createElement('div');
    el.className = 'toast';
    el.style.borderLeftColor = color;
    el.textContent = text;
    this.toastEl.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .4s';
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 400);
    }, 2600);
  }
}
