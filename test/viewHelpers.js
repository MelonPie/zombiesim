// The meshers of client/render in node: '@shared' resolved, and a canvas that draws nothing.
import { register } from 'node:module';
const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);
export const load = async (u, c, next) => { const r = await next(u, c); return u.includes('/client/') ? { ...r, source: 'import.meta.env ??= { BASE_URL: "/" };' + r.source } : r; };`)}`);
const px = new Proxy({}, { get: (_, k) => (k === 'getImageData' || k === 'createImageData' ? (a, b, w, h) => ({ data: new Uint8ClampedArray(4 * (w || a) * (h || b)).fill(90) }) : /Gradient/.test(k) ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
globalThis.Image ??= class { set src(_) { queueMicrotask(() => this.onerror?.()); } };
const canvas = () => ({ width: 0, height: 0, getContext: () => px, style: {}, addEventListener() {}, removeEventListener() {} });
globalThis.document ??= { createElement: canvas, createElementNS: canvas };
