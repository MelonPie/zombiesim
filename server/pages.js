// Which file an address means. Traefik has already stripped the /zombiesim prefix.
// A new page needs its name here and in rollupOptions.input of vite.config.js.

const PAGES = ['survival', 'story', 'llmzombie', 'debug', 'bugs', 'credits', 'battle', 'longsim', 'survivors', 'pathdebug', 'llm', 'music'];

export function pageOf(urlPath) {
  if (urlPath === '/') return '/index.html'; // the main menu
  const name = urlPath.replace(/^\/|\/$/g, '');
  return PAGES.includes(name) ? `/${name}.html` : urlPath;
}
