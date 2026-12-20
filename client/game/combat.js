import { WEAPONS } from '@shared/constants.js';

// Client-side attack: reads the current aim from the controller and sends an
// attack intent. The server resolves the hit authoritatively. Returns the weapon
// type so the caller can play the right sound + cooldown locally.
export function attack(net, controls, equippedWeaponId) {
  const aim = controls.getAim();
  net.attack({ origin: aim.origin, dir: aim.dir });
  const def = WEAPONS[equippedWeaponId];
  return def ? def.type : 'melee';
}

// Local cooldown gate so we don't spam the server faster than the weapon allows.
export class AttackGate {
  constructor() { this.cd = 0; }
  ready() { return this.cd <= 0; }
  trigger(weaponId) {
    const def = WEAPONS[weaponId];
    this.cd = def ? def.cooldown : 0.5;
  }
  // Non-weapon uses (a consumable's own use time) set the gate directly.
  hold(seconds) { this.cd = seconds; }
  tick(dt) { if (this.cd > 0) this.cd -= dt; }
}
