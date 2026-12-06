import { defineConfig } from 'vite';

// Relative base so the built game works from any hosting path (GitHub Pages, a Claude page, a zip).
export default defineConfig({
  base: './',
});
