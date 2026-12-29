// Which file an address means. Traefik has already stripped the /zombiesim prefix.
// A new page needs its name here and in rollupOptions.input of vite.config.js; the locked ones ask for
// the password first (debugLock.js).

export const OPEN_PAGES = ['survival', 'story', 'llmzombie', 'bugs', 'credits', 'login'];
export const LOCKED_PAGES = ['settings', 'debug', 'battle', 'longsim', 'survivors', 'pathdebug', 'llm'];
const PAGES = [...OPEN_PAGES, ...LOCKED_PAGES];

export function pageOf(urlPath) {
  if (urlPath === '/') return '/index.html'; // the main menu
  const name = urlPath.replace(/^\/|\/$/g, '');
  if (name === 'music') return '/settings.html'; // where the music was chosen before
  return PAGES.includes(name) ? `/${name}.html` : urlPath;
}
