import { defineConfig } from 'vite';

// client/public/errors.js in front of everything else on every page: errors reach the server by themselves (#74).
// A plain script and no module, so that it hears of modules that fail or never arrive.
let base = '/';
const errorsFirst = {
  name: 'errors-first',
  configResolved(c) { base = c.base; },
  transformIndexHtml: () => [{ tag: 'script', attrs: { src: `${base}errors.js?v=${Date.now()}` }, injectTo: 'head-prepend' }],
};

// Client lives in /client; shared modules are imported from /shared via relative paths.
export default defineConfig({
  root: 'client',
  plugins: [errorsFirst],
  // In production the app is served under a Traefik path prefix (e.g. /zombiesim),
  // injected at build time via VITE_BASE_PATH. Defaults to '/' for local dev.
  base: process.env.VITE_BASE_PATH || '/',
  publicDir: 'public', // client/public: GLB models + other static assets
  // Cache buster for public/ assets. Vite content-hashes its own bundle output,
  // but files in public/ keep their names — re-importing a character rewrites
  // zombie_romero.glb in place, and a browser holding the old copy has no way to
  // notice. Stamping the build into their URLs makes a deploy fetch them afresh.
  define: {
    __BUILD__: JSON.stringify(String(Date.now())),
  },
  server: {
    port: 5173,
    proxy: {
      // WebSocket connections to the game server during dev.
      '/ws': {
        target: 'ws://localhost:8080',
        ws: true,
      },
      // Asset override config (debug viewer + game startup). The prefix also
      // covers /asset-config/models — deliberately NOT /models or /assets,
      // which would shadow static GLBs / vite's hashed bundles.
      '/asset-config': {
        target: 'http://localhost:8080',
      },
      // Bug reports: POST /report from the 🐞 button (every page), and
      // /reports + /reports/review + /reports/comment for the tracker — one
      // prefix covers all.
      '/report': {
        target: 'http://localhost:8080',
      },
      // Errors of the browser (client/public/errors.js)
      '/client-error': {
        target: 'http://localhost:8080',
      },
      // Ollama connection + models for the organized horde (the /llm dev tab).
      // Deliberately NOT /llm, which would shadow the llm.html page itself.
      '/llm-config': {
        target: 'http://localhost:8080',
      },
      // What can be continued in story mode; not /story, that is the page
      '/story-data': {
        target: 'http://localhost:8080',
      },
      // The main menu makes the profile
      '/profile': {
        target: 'http://localhost:8080',
      },
      // Which modes the main menu shows; not /settings, that is the page
      '/game-settings': {
        target: 'http://localhost:8080',
      },
      // The password of the debug pages
      '/debug-login': {
        target: 'http://localhost:8080',
      },
      // What the main menu plays; not /music, that is the folder of the tracks
      '/music-config': {
        target: 'http://localhost:8080',
      },
      // Log and state of the long time simulation; not /longsim, that is the page
      '/longsim-data': {
        target: 'http://localhost:8080',
      },
    },
  },
  resolve: {
    alias: {
      '@shared': new URL('./shared', import.meta.url).pathname,
    },
  },
  build: {
    sourcemap: true, // for scripts/errors.mjs, which turns the places in a stack back into ours
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      // Multi-page: the main menu (index.html), Survival (survival.html) + the standalone asset/debug viewer
      // + the bug tracker + the horde wave-survival mode. All must be listed
      // or the unlisted one is dropped from the build.
      input: {
        main: new URL('./client/index.html', import.meta.url).pathname,
        survival: new URL('./client/survival.html', import.meta.url).pathname,
        debug: new URL('./client/debug.html', import.meta.url).pathname,
        bugs: new URL('./client/bugs.html', import.meta.url).pathname,
        credits: new URL('./client/credits.html', import.meta.url).pathname,
        llmzombie: new URL('./client/llmzombie.html', import.meta.url).pathname,
        story: new URL('./client/story.html', import.meta.url).pathname,
        pathdebug: new URL('./client/pathdebug.html', import.meta.url).pathname,
        survivors: new URL('./client/survivors.html', import.meta.url).pathname,
        battle: new URL('./client/battle.html', import.meta.url).pathname,
        longsim: new URL('./client/longsim.html', import.meta.url).pathname,
        llm: new URL('./client/llm.html', import.meta.url).pathname,
        login: new URL('./client/login.html', import.meta.url).pathname,
        settings: new URL('./client/settings.html', import.meta.url).pathname,
      },
    },
  },
});
