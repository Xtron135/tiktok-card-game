import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';
import { readdirSync } from 'node:fs';

const here = import.meta.dirname;

// Multi-page build: every page is its own .html (TikTok LIVE Studio Link source only accepts .html URLs).
export default defineConfig({
  root: here,
  base: './',
  plugins: [svelte()],
  build: {
    outDir: resolve(here, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        game: resolve(here, 'game.html'),
        control: resolve(here, 'control.html'),
        studio: resolve(here, 'studio.html'),
        ...Object.fromEntries(readdirSync(resolve(here, 'overlay')).filter((f) => f.endsWith('.html')).map((f) => [`overlay-${f.slice(0, -5)}`, resolve(here, 'overlay', f)])),
      },
    },
  },
  server: { port: 5173, proxy: { '/ws': { target: 'ws://127.0.0.1:7420', ws: true }, '/api': { target: 'http://127.0.0.1:7430' } } },
});
