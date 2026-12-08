import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The build stamp shown in the game: the short commit id and the build date.
let commit = 'dev';
try { commit = execSync('git rev-parse --short HEAD').toString().trim(); } catch { /* not a git checkout */ }
const stamp = `${commit} · ${new Date().toISOString().slice(0, 10)}`;

// Relative base so the built game works from any hosting path (GitHub Pages, a Claude page, a zip).
export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(stamp) },
  // Two pages: the main game, and the Spearheads battle-feel prototype.
  build: { rollupOptions: { input: { index: resolve(__dirname, 'index.html'), spearheads: resolve(__dirname, 'spearheads.html') } } },
});
