import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';

// The build stamp shown in the game: the short commit id and the build date.
let commit = 'dev';
try { commit = execSync('git rev-parse --short HEAD').toString().trim(); } catch { /* not a git checkout */ }
const stamp = `${commit} · ${new Date().toISOString().slice(0, 10)}`;

// Relative base so the built game works from any hosting path (GitHub Pages, a Claude page, a zip).
export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(stamp) },
});
