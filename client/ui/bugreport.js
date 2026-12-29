// Shared 🐞 bug report button + modal, usable from every page (survival, horde,
// asset viewer, pathfinding level, bug tracker). Self-contained like devbar.js:
// injects its own markup AND styles, so a page only has to import and mount it.
//
// Pages that own a WebGL renderer should call setScreenshotSource() with their
// own capture: the drawing buffer is cleared after each present, so the frame
// must be re-rendered right before reading pixels.

import { getClientLog, installErrorCapture } from '../clientLog.js';

const BASE = import.meta.env.BASE_URL || '/';

const style = document.createElement('style');
style.textContent = `
  #bugbtn {
    position: fixed; right: 14px; bottom: 14px; z-index: 15;
    background: rgba(40,40,48,0.85); color: #eee; border: 1px solid #666;
    padding: 7px 12px; border-radius: 5px; cursor: pointer;
    font-family: system-ui, sans-serif; font-size: 12px;
  }
  #bugbtn:hover { border-color: #f1c40f; color: #f1c40f; }
  #bugmodal {
    position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%);
    background: rgba(20,20,24,0.98); border: 2px solid #555; border-radius: 8px;
    padding: 18px; z-index: 40; width: 380px;
    font-family: system-ui, sans-serif; color: #eee;
  }
  #bugmodal.hidden { display: none; }
  #bugmodal h3 { font-size: 15px; color: #f1c40f; margin: 0 0 10px; }
  #bugtext {
    width: 100%; height: 120px; resize: vertical; background: #15151a;
    color: #eee; border: 1px solid #555; border-radius: 4px; padding: 8px;
    font-family: inherit; font-size: 13px; box-sizing: border-box;
  }
  .bug-buttons { display: flex; gap: 8px; margin-top: 10px; justify-content: flex-end; }
  .bug-buttons button {
    background: #2a2a30; color: #eee; border: 1px solid #555; border-radius: 4px;
    padding: 7px 16px; cursor: pointer; font-family: inherit; font-size: 12px;
  }
  .bug-buttons button:hover { border-color: #f1c40f; }
  #bugsubmit { background: #2e7d46; border-color: #2ecc71; }
  /* fallback toast for pages without a HUD (the dev pages) */
  #bugtoasts {
    position: fixed; right: 14px; bottom: 56px; z-index: 41;
    display: flex; flex-direction: column; gap: 6px; align-items: flex-end;
    font-family: system-ui, sans-serif; pointer-events: none;
  }
  #bugtoasts .bug-toast {
    background: rgba(20,20,24,0.95); color: #eee; font-size: 12px;
    border-left: 3px solid #f1c40f; border-radius: 3px; padding: 7px 12px;
  }
`;
document.head.appendChild(style);

// Downscaled JPEG of a canvas — keeps the report small enough for the server's
// 2 MB body cap. Assumes the caller re-rendered the frame first.
export function captureCanvas(canvas) {
  try {
    const scale = Math.min(1, 960 / canvas.width);
    const c = document.createElement('canvas');
    c.width = Math.round(canvas.width * scale);
    c.height = Math.round(canvas.height * scale);
    c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.7);
  } catch (e) {
    console.warn('screenshot capture failed:', e);
    return null;
  }
}

// Mount the button + modal. `page` labels where the report came from (shown on
// /bugs); onOpen/onClose let a page release/restore pointer lock; `toast` lets
// the game route feedback through its HUD; `facts` says how the page is doing (frame rate, graphics settings).
export function mountBugReport({ page, playerId = null, conn = () => null, onOpen, onClose, toast, facts } = {}) {
  installErrorCapture(); // idempotent — dev pages get error capture too

  const btn = document.createElement('button');
  btn.id = 'bugbtn';
  btn.title = 'Report a bug';
  btn.textContent = '🐞 Report Bug';

  const modal = document.createElement('div');
  modal.id = 'bugmodal';
  modal.className = 'hidden';
  modal.innerHTML = `
    <h3>Report a Bug</h3>
    <textarea id="bugtext" maxlength="4000" placeholder="Describe what went wrong…"></textarea>
    <div class="bug-buttons">
      <button id="bugsubmit">Submit</button>
      <button id="bugcancel">Cancel</button>
    </div>`;

  document.body.append(btn, modal);
  const text = modal.querySelector('#bugtext');

  let open = false;
  let screenshot = null;
  let moment = null; // a promise of the name under which the server keeps what the game was doing at the press
  let client = null;
  // default: whatever canvas the page has (already-presented buffer). Pages
  // that clear their drawing buffer must override this via setScreenshotSource.
  let screenshotSource = () => {
    const canvas = document.querySelector('canvas');
    return canvas ? captureCanvas(canvas) : null;
  };
  // resolved lazily so pages can mount before they know the player's id
  let playerIdSource = typeof playerId === 'function' ? playerId : () => playerId;

  const notify = (msg, color) => (toast ? toast(msg, color) : fallbackToast(msg, color));

  const handle = {
    get isOpen() { return open; },
    open() {
      if (open) return;
      moment = keepMoment();
      try { client = facts?.() || null; } catch { client = null; } // before the picture, which costs a frame
      screenshot = screenshotSource(); // the view as it was when 🐞 was pressed
      open = true;
      modal.classList.remove('hidden');
      text.value = '';
      text.focus();
      onOpen?.();
    },
    close() {
      if (!open) return;
      open = false;
      screenshot = null;
      modal.classList.add('hidden');
      onClose?.();
    },
    setScreenshotSource(fn) { screenshotSource = fn || (() => null); },
    setPlayerId(v) { playerIdSource = typeof v === 'function' ? v : () => v; },
  };

  // While somebody types, the game goes on. Without an answer the server looks when the report arrives.
  function keepMoment() {
    return fetch(`${BASE}report/moment`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ page: page || location.pathname, playerId: playerIdSource(), conn: conn() }),
    }).then((r) => r.json()).then((r) => r.moment, () => null);
  }

  async function submit() {
    const report = text.value.trim();
    if (!report) { handle.close(); return; }
    const body = {
      report,
      page: page || location.pathname,
      playerId: playerIdSource(),
      conn: conn(), // whose report it is, also after a death (another body, another id)
      clientLog: getClientLog(),
      screenshot,
      client,
    };
    const kept = moment;
    handle.close();
    body.moment = await kept;
    try {
      const res = await fetch(`${BASE}report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      notify(res.ok ? 'Thanks — bug report submitted' : 'Could not submit report',
        res.ok ? '#2ecc71' : '#e74c3c');
    } catch {
      notify('Could not submit report', '#e74c3c');
    }
  }

  btn.addEventListener('click', () => handle.open());
  modal.querySelector('#bugsubmit').addEventListener('click', submit);
  modal.querySelector('#bugcancel').addEventListener('click', () => handle.close());
  // Escape closes from anywhere, including while typing in the textarea (the
  // game's own keydown handler ignores keys typed into text fields).
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && open) { text.blur(); handle.close(); }
  });

  return handle;
}

function fallbackToast(msg, color = '#f1c40f') {
  let host = document.getElementById('bugtoasts');
  if (!host) {
    host = document.createElement('div');
    host.id = 'bugtoasts';
    document.body.appendChild(host);
  }
  const el = document.createElement('div');
  el.className = 'bug-toast';
  el.style.borderLeftColor = color;
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .4s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 400);
  }, 2600);
}
