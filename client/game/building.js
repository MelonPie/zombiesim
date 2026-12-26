import * as THREE from 'three';
import { makeStructure } from '../render/assets.js';
import { BUILD_RECIPES } from '@shared/recipes.js';
import { VOXEL, structHalf } from '@shared/constants.js';
import { NOT_SOLID, bedTurn } from '@shared/solids.js';
import { floorFor } from '@shared/voxel.js';
import { axisOf } from '@shared/glass.js';
import { baseInTheWay, TOO_CLOSE } from '@shared/bases.js';
import { gameFx } from '@shared/inventions.js';

// Build-mode placement: shows a ghost of the selected structure under the cursor,
// tints it by validity (must sit on a safe building footprint), and places on click.
export class BuildPlacer {
  constructor(scene, buildCamera, worldView, buildMenu, net, sfx) {
    this.scene = scene;
    this.cam = buildCamera;
    this.world = worldView;
    this.menu = buildMenu;
    this.net = net;
    this.sfx = sfx;
    this.ghost = null;
    this.ghostFor = null;
    this.own = new Set(); // materials that belong to the ghost alone
    this.valid = false;
    this.why = null; // what is said when one clicks all the same, where red alone does not tell
    this.onRefused = () => {};
    this.rot = 0;
    this.body = () => null; // where the player stands: upstairs one builds upstairs

    window.addEventListener('keydown', (e) => {
      if (!this.menu.open || !this.menu.selected) return;
      if (e.code !== 'KeyR') return;
      const step = ['glass', 'bed'].includes(BUILD_RECIPES[this.menu.selected]?.structure) ? Math.PI / 2 : Math.PI / 4; // panes and beds stand square to the grid
      this.rot = (Math.round(this.rot / step) + 1) * step;
    });
  }

  // Called by main on mouse click while in build mode.
  tryPlace() {
    if (!this.menu.selected || !this.ghost) return;
    if (!this.valid) { if (this.why) this.onRefused(this.why); return; }
    const p = this.ghost.position;
    this.net.place(this.menu.selected, p.x, p.z, this.rot);
    this.lastKey = `${Math.round(p.x / 0.5)},${Math.round(p.z / 0.5)}`;
    this.sfx.place();
  }

  // Begin click-drag placement (place a line of the selected structure).
  beginDrag() { this.dragging = true; this.lastKey = null; this.tryPlace(); }
  endDrag() { this.dragging = false; }

  // The marker of a base about to be placed, for its border: { x, z, ok } or null.
  get base() {
    if (!this.ghost || BUILD_RECIPES[this.ghostFor].structure !== 'base') return null;
    return { x: this.ghost.position.x, z: this.ghost.position.z, ok: this.valid };
  }

  update() {
    this.why = null;
    const recipe = this.menu.selected ? BUILD_RECIPES[this.menu.selected] : null;
    if (!recipe) {
      this._clearGhost();
      return;
    }
    if (this.ghostFor !== this.menu.selected) {
      this._clearGhost();
      this.ghost = makeStructure(recipe.structure, recipe.def ? { look: recipe.def.look, name: recipe.def.name, fx: gameFx(recipe.def) } : null);
      this.scene.add(this.ghost);
      this.ghostFor = this.menu.selected;
    }
    const pt = this.cam.groundPoint();
    if (!pt) return;
    // snap to the CENTER of a voxel cell (Minecraft-wall style), sit on the ground
    const gx = (Math.floor(pt.x / VOXEL) + 0.5) * VOXEL;
    const gz = (Math.floor(pt.z / VOXEL) + 0.5) * VOXEL;
    if (recipe.structure === 'glass') { this._glass(gx, gz); this._drag(gx, gz); return; }
    // a ceiling fixture hangs from the roof over the cell, not on its floor —
    // and cannot be placed at all where the sky is (mirrors World.handlePlace)
    const body = this.body(), floor = body && this.world.vctx ? floorFor(this.world.vctx, body, gx, gz) : undefined;
    const ceil = recipe.ceiling ? this.world.ceilingY(gx, gz, floor) : null;
    const ground = floor ?? this.world.baseOf({ x: gx, z: gz, type: recipe.structure });
    const gy = recipe.ceiling ? (ceil ?? ground + 3) : ground;
    this.ghost.position.set(gx, gy, gz);
    const bed = recipe.structure === 'bed';
    if (bed) this.rot = bedTurn(this.rot);
    this.ghost.rotation.y = this.rot;

    // validity: build anywhere except on a solid cell (wall voxel / structure)
    const half = NOT_SOLID[recipe.structure] ? 0 : structHalf(recipe.structure) - 0.03;
    this.valid = !this.world.cellSolid(gx, gz, floor, half, !!recipe.ceiling) && !(recipe.ceiling && ceil === null) && (!bed || this.world.bedFree(gx, gz, this.rot, floor, body));
    const base = recipe.structure === 'base';
    if (base && this.valid && baseInTheWay(Object.values(this.world.structureData), gx, gz)) { this.valid = false; this.why = TOO_CLOSE; }
    this._tint(this.valid ? 0x2ecc71 : 0xe74c3c);

    if (!bed && !base) this._drag(gx, gz); // one bed or marker a click
  }

  // A pane goes into the lowest free place of the cell and turns itself along the wall of a house.
  _glass(x, z) {
    const s = this.world.paneSpot(x, z, this.rot, this.body());
    this.ghost.position.set(x, s ? s.gy * VOXEL : this.world.groundY(x, z), z);
    this.ghost.rotation.y = (s ? s.axis : axisOf(this.rot)) === 'x' ? 0 : Math.PI / 2;
    this.valid = !!s;
    this._tint(s ? 0x2ecc71 : 0xe74c3c);
  }

  // drag-to-place: lay a line of the selected structure as the cursor moves
  _drag(gx, gz) {
    if (this.dragging && this.valid) {
      const k = `${Math.round(gx / VOXEL)},${Math.round(gz / VOXEL)}`;
      if (k !== this.lastKey) this.tryPlace();
    }
  }

  // A model arrives after the ghost was made and shares its materials with every copy in the world,
  // so whatever is not the ghost's own yet is replaced by a see-through copy before it is coloured.
  _tint(color) {
    this.ghost.traverse((o) => {
      if (!o.material || o.userData.sharedMaterial) return; // a flame
      o.material = Array.isArray(o.material) ? o.material.map((m) => this._own(m)) : this._own(o.material);
      for (const m of [o.material].flat()) m.emissive?.setHex(color);
    });
  }

  _own(m) {
    if (this.own.has(m)) return m;
    const c = m.clone();
    c.transparent = true;
    c.opacity = 0.6;
    this.own.add(c);
    return c;
  }

  // Public: remove the placement ghost (e.g. when leaving build mode).
  clear() {
    this._clearGhost();
  }

  _clearGhost() {
    if (this.ghost) {
      this.scene.remove(this.ghost);
      for (const m of this.own) m.dispose(); // textures and geometry are shared, they stay
      this.own.clear();
      this.ghost = null;
      this.ghostFor = null;
    }
  }
}
