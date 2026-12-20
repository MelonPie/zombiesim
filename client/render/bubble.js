import * as THREE from 'three';

// A speech bubble over someone's head: a camera-facing sprite with the text drawn on
// a small canvas. Every bubble owns its texture, so whoever removes one calls dispose.
export function makeBubble(text, { alarm = false } = {}) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = '600 34px system-ui, sans-serif';
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 44, h = 72;
  canvas.width = w; canvas.height = h;
  ctx.font = font; // resizing the canvas reset it
  ctx.fillStyle = alarm ? 'rgba(176,32,24,0.94)' : 'rgba(18,20,24,0.86)';
  ctx.beginPath();
  ctx.roundRect(2, 2, w - 4, 54, 14);
  ctx.moveTo(w / 2 - 10, 55); ctx.lineTo(w / 2, 70); ctx.lineTo(w / 2 + 10, 55);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, 30);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false, transparent: true }));
  const size = 0.0058;
  s.scale.set(w * size, h * size, 1);
  s.position.y = 2.72; // above the health bar
  s.renderOrder = 5;
  s.userData.dispose = () => { map.dispose(); s.material.dispose(); };
  return s;
}
