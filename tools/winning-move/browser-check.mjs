#!/usr/bin/env node
// Checks studyBattle in a real browser on Web Workers: plays a lost quick battle in Node (a weak "player" against
// the computer), builds tools/winning-move/check with Vite, opens it in Chromium and times the study.
//   node tools/winning-move/browser-check.mjs [seed=7] [side=allied] [workers=<n>]
import { build as esbuild } from 'esbuild';
import { build } from 'vite';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const o = Object.fromEntries(process.argv.slice(2).map((x) => x.split('=')));
const dir = mkdtempSync(join(tmpdir(), 'wm-check-'));
await esbuild({ entryPoints: [join(here, 'harness.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'harness.mjs'), logLevel: 'error' });
const h = await import(join(dir, 'harness.mjs'));
const input = h.playGame({ scn: o.scn ?? 'quick', side: o.side ?? 'allied', seed: Number(o.seed ?? 7), player: 'easy', enemy: 'normal', combat: 'known' });
const out = join(dir, 'dist');
await build({ root, base: './', logLevel: 'error', build: { outDir: out, emptyOutDir: true, rollupOptions: { input: join(here, 'check/index.html') } } });
const page = join(out, 'tools/winning-move/check');
writeFileSync(join(page, 'input.json'), JSON.stringify(input));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const server = createServer((req, res) => {
  const path = join(out, decodeURIComponent(req.url.split('?')[0]));
  if (!existsSync(path)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' });
  res.end(readFileSync(path));
}).listen(0);
const port = server.address().port;
const require = createRequire(join(root, 'package.json'));
const { chromium } = require('playwright');
const browser = await chromium.launch();
const tab = await browser.newPage();
const errors = [];
tab.on('pageerror', (e) => errors.push(String(e)));
await tab.goto(`http://localhost:${port}/tools/winning-move/check/index.html${o.workers ? `?workers=${o.workers}` : ''}`);
await tab.waitForFunction(() => window.__study, null, { timeout: 15 * 60 * 1000, polling: 1000 });
const r = await tab.evaluate(() => window.__study);
await browser.close();
server.close();
if (r.error || errors.length) { console.error('FAILED', r.error ?? '', errors.join('\n')); process.exit(1); }
const m = r.result;
console.log(`${input.final.log.at(-1).text}\n${m.verdict}: ${m.short}\n${m.text}\n${m.why}\nrobust ${m.robust} turning ${m.turning} | ${m.studied.tries} replays in ${(r.ms / 1000).toFixed(1)} s on ${r.cores} cores`);
if (o.save) writeFileSync(o.save, JSON.stringify({ input, result: m }));
