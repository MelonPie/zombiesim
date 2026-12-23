import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// the camera's own arithmetic, without a browser: every corner of the picture lies within reach()
test('the page draws as far as the picture reaches, corners included', async () => {
  const THREE = await import('three'), src = readFileSync(new URL('../client/longsim/view.js', import.meta.url), 'utf8');
  const body = /reach\(most = 140\) \{([\s\S]*?)\n  \}/.exec(src)[1], reach = new Function('most', body);
  for (const tilt of [0.4, 0.7, 0.9, 1.08, 1.3, 1.5]) for (const dist of [8, 20, 45, 80, 110]) for (const aspect of [1, 1.6, 2.2]) {
    const camera = new THREE.PerspectiveCamera(50, aspect, 0.1, 500), h = Math.cos(tilt) * dist;
    camera.position.set(0, Math.sin(tilt) * dist, h); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    const r = reach.call({ camera, tilt, dist }, 140);
    assert.ok(r <= 140);
    if (r === 140) continue;
    for (const [x, y] of [[-1, 1], [1, 1], [-1, -1], [1, -1], [0, 1]]) {
      const d = new THREE.Vector3(x, y, 0.5).unproject(camera).sub(camera.position), t = -camera.position.y / d.y, p = camera.position.clone().addScaledVector(d, t);
      assert.ok(t > 0 && Math.hypot(p.x, p.z) <= r, `tilt ${tilt} dist ${dist} aspect ${aspect}: ${Math.hypot(p.x, p.z).toFixed(0)} m seen, ${r.toFixed(0)} drawn`);
    }
  }
});
