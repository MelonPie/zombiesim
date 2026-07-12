import { defineConfig } from 'vite';

// Client lives in /client; shared modules are imported from /shared via relative paths.
export default defineConfig({
  root: 'client',
  // In production the app is served under a Traefik path prefix (e.g. /zombiesim),
  // injected at build time via VITE_BASE_PATH. Defaults to '/' for local dev.
  base: process.env.VITE_BASE_PATH || '/',
  publicDir: 'public', // client/public: GLB models + other static assets
  server: {
    port: 5173,
    proxy: {
      // WebSocket connections to the game server during dev.
      '/ws': {
        target: 'ws://localhost:8080',
        ws: true,
      },
    },
  },
  resolve: {
    alias: {
      '@shared': new URL('./shared', import.meta.url).pathname,
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      // Multi-page: the game (index.html) + the standalone asset/debug viewer
      // + the bug tracker. All must be listed or the unlisted one is dropped
      // from the build.
      input: {
        main: new URL('./client/index.html', import.meta.url).pathname,
        debug: new URL('./client/debug.html', import.meta.url).pathname,
        bugs: new URL('./client/bugs.html', import.meta.url).pathname,
      },
    },
  },
});
