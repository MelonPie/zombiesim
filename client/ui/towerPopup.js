import { C2S } from '@shared/protocol.js';

// Build-mode popup for garrisoning a defense tower. Shows current garrison (0/1)
// and how many faction survivors are available, with Assign / Remove actions.
export class TowerPanel {
  constructor(net, worldView, getAvailableCount) {
    this.net = net;
    this.world = worldView;
    this.getAvailableCount = getAvailableCount;
    this.structureId = null;
    this.panel = document.getElementById('towerpopup');
    this.info = document.getElementById('tp-info');
    this.open = false;

    document.getElementById('tp-assign').addEventListener('click', () => {
      if (this.structureId) this.net.send(C2S.GARRISON, { structureId: this.structureId, action: 'assign' });
    });
    document.getElementById('tp-remove').addEventListener('click', () => {
      if (this.structureId) this.net.send(C2S.GARRISON, { structureId: this.structureId, action: 'remove' });
    });
    document.getElementById('tp-close').addEventListener('click', () => this.close());
  }

  show(structureId) {
    this.structureId = structureId;
    this.open = true;
    this.panel.classList.remove('hidden');
    this.refresh();
  }

  close() {
    this.open = false;
    this.structureId = null;
    this.panel.classList.add('hidden');
  }

  // Re-read counts from the latest world/entity state (called on updates).
  refresh() {
    if (!this.open || !this.structureId) return;
    const s = this.world.structureData[this.structureId];
    if (!s) { this.close(); return; }
    const garrisoned = s.garrison ? 1 : 0;
    const available = this.getAvailableCount(s);
    const title = document.querySelector('#towerpopup h3');
    if (title) title.textContent = s.type === 'garden' ? 'Garden' : 'Watchtower';
    const role = s.type === 'garden' ? 'Gardener' : 'Gunner';
    this.info.innerHTML =
      `<div>${role}: <b>${garrisoned} / 1</b></div>` +
      `<div>Available survivors: <b>${available}</b></div>` +
      (s.type === 'garden' ? `<div style="color:#888;font-size:11px">(tended garden grows 2× faster)</div>` : '');
    document.getElementById('tp-assign').disabled = garrisoned >= 1 || available <= 0;
    document.getElementById('tp-remove').disabled = garrisoned === 0;
  }
}
