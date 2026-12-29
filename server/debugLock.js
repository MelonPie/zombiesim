// The password in front of the debug pages (#84): what it covers, and the cookie that remembers it.
// It keeps visitors out and nobody else: the repo is public, and the password is right here.
import { createHash } from 'crypto';
import { LOCKED_PAGES } from './pages.js';

const PASSWORD = 'romero', COOKIE = 'zs_debug';
const DAYS = 400; // the most browsers allow
const VALUE = createHash('sha256').update(`zombiesim-debug:${PASSWORD}`).digest('hex');
const MODES = ['pathdebug', 'survivors', 'battle', 'longsim'];

export const rightPassword = (p) => typeof p === 'string' && p.trim() === PASSWORD;

// The whole Set-Cookie value. `prefix` is the X-Forwarded-Prefix of Traefik: other services share the host.
export function loginCookie({ prefix, https } = {}) {
  const path = typeof prefix === 'string' && /^\/[\w/-]*$/.test(prefix) ? prefix : '/';
  return [`${COOKIE}=${VALUE}`, `Path=${path}`, `Max-Age=${DAYS * 86400}`, 'HttpOnly', 'SameSite=Lax', ...(https ? ['Secure'] : [])].join('; ');
}

export const loggedIn = (headers) => String(headers.cookie || '').split(';').some((c) => c.trim() === `${COOKIE}=${VALUE}`);

export const lockedPage = (file) => LOCKED_PAGES.some((p) => file === `${p}.html`);
export const lockedMode = (mode) => MODES.includes(mode);
// The game and the menu read these two, only the debug pages write them.
const READABLE = ['/asset-config', '/music-config'];
export const lockedRequest = (method, path) => ['/llm-config', '/longsim-data', '/game-settings'].some((p) => path.startsWith(p))
  || (READABLE.includes(path) && method !== 'GET');
