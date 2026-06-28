import { PLAYER, WEAPONS } from '@shared/constants.js';

// HUD: health, ammo, weapon name, interaction prompt, toasts, mode banner.
export class HUD {
  constructor() {
    this.fill = document.getElementById('healthfill');
    this.htext = document.getElementById('healthtext');
    this.ammoEl = document.getElementById('ammo');
    this.promptEl = document.getElementById('prompt');
    this.bannerEl = document.getElementById('modebanner');
    this.toastEl = document.getElementById('toasts');
    this.crosshair = document.getElementById('crosshair');
  }

  setHealth(hp, maxHp = PLAYER.MAX_HEALTH) {
    const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    this.fill.style.width = pct + '%';
    this.htext.textContent = `${Math.round(hp)} / ${maxHp}`;
  }

  // The equipped weapon name is no longer shown as text — the active tool-belt
  // slot is highlighted instead. We only surface ammo for ranged weapons here.
  setWeapon(weaponId, ammo) {
    const def = WEAPONS[weaponId];
    if (def && def.type === 'ranged') {
      this.ammoEl.textContent = `▶ ${ammo}`;
      this.ammoEl.style.color = ammo > 0 ? '#f1c40f' : '#c0392b';
    } else {
      this.ammoEl.textContent = '';
      this.ammoEl.style.color = '#888';
    }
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
    this.bannerEl.classList.toggle('hidden', !on);
    this.crosshair.classList.toggle('hidden', on);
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
