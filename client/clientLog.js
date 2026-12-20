// Lightweight client-side ring buffer of recent user actions + captured errors.
// Attached to bug reports so we can see what the player did and what broke.

const MAX = 60;
const buffer = [];

export function logClient(action, detail = null) {
  buffer.push({ ts: new Date().toISOString(), action, detail });
  if (buffer.length > MAX) buffer.shift();
}

export function getClientLog() {
  return buffer.slice();
}

// Capture runtime errors so they ride along with the next bug report. Safe to
// call more than once per page (the game and the bug-report module both do).
let captureInstalled = false;
export function installErrorCapture() {
  if (captureInstalled) return;
  captureInstalled = true;
  window.addEventListener('error', (e) => {
    logClient('error', { message: e.message, source: e.filename, line: e.lineno, col: e.colno });
  });
  window.addEventListener('unhandledrejection', (e) => {
    logClient('unhandledrejection', { reason: String(e.reason && (e.reason.message || e.reason)) });
  });
  const origErr = console.error.bind(console);
  console.error = (...args) => {
    logClient('console.error', { text: args.map((a) => (a && a.message) || String(a)).join(' ').slice(0, 300) });
    origErr(...args);
  };
}
