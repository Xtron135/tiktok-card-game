import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';

const here = import.meta.dirname;

// Multi-page build: every page is its own .html (TikTok LIVE Studio Link source only accepts .html URLs).
export default defineConfig({
  root: here,
  base: './',
  plugins: [svelte()],
  build: {
    outDir: resolve(here, 'dist'),
    emptyOutDir: true,
    rollupOptions: { input: { game: resolve(here, 'game.html') } },
  },
  server: { port: 5173, proxy: { '/ws': { target: 'ws://127.0.0.1:7420', ws: true } } },
});
