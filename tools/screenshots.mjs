#!/usr/bin/env node
// Takes a standard set of screenshots of the built game, for reviewers and for every pull request.
//   npm run build && npx vite preview --port 4173 &   then   node tools/screenshots.mjs [outDir]
// Env: URL (default http://localhost:4173/), CHROME (a Chrome binary, if Playwright's own browser is not installed).
// Each step is tried on its own; a step that fails is noted and the rest still run, so a UI change never blocks a PR.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

// require() so a globally installed Playwright works too (it honours NODE_PATH; import does not).
const { chromium } = createRequire(import.meta.url)('playwright');

const out = process.argv[2] || 'screenshots';
const url = process.env.URL || 'http://localhost:4173/';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME, args: ['--no-sandbox'] } : {});
const failed = [];
const errors = [];

async function session(name, viewport, steps) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  for (const [label, fn] of steps) {
    try {
      await fn(page);
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(out, `${name}-${label}.png`) });
    } catch (e) {
      failed.push(`${name}-${label}: ${String(e.message).split('\n')[0]}`);
    }
  }
  await page.close();
}

const click = (sel) => async (page) => { await page.click(sel, { timeout: 5000 }); };
const closeOverlays = async (page) => {
  // The enemy turn report can appear a moment after the map does.
  await page.waitForTimeout(1500);
  for (let i = 0; i < 4; i++) {
    const btn = page.locator('[data-action="close-overlay"]:visible, [data-action="skip-tutorial"]:visible').first();
    if (!(await btn.count())) break;
    await btn.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(200);
  }
};
const startBattle = (scn, side) => async (page) => {
  await page.click(`[data-scn="${scn}"]`, { timeout: 5000 });
  await page.click(`[data-side="${side}"]`, { timeout: 5000 });
  await page.click('[data-action="begin"]', { timeout: 5000 });
};
const pickPlan = async (page) => {
  await page.locator('[data-action="pick-plan"]').first().click({ timeout: 5000 });
  await closeOverlays(page);
};

const desktop = { width: 1440, height: 900 };
await session('desktop', desktop, [
  ['01-start', async () => {}],
  ['02-plans', startBattle('sedan-1940', 'german')],
  ['03-map', pickPlan],
  ['04-unit-selected', async (page) => { await page.locator('g.unit.mine').first().click({ timeout: 5000 }); }],
  ['05-next-phase', click('[data-action="next"]')],
]);
await session('campaign', desktop, [
  ['01-plans', startBattle('france-1940', 'allied')],
  ['02-map', pickPlan],
  ['03-europe', async (page) => {
    // A turning-point card may be open: take the first option so the map is free.
    const card = page.locator('[data-action="card-pick"]:visible').first();
    if (await card.count()) await card.click({ timeout: 2000 });
    await closeOverlays(page);
    await page.click('.zoom [data-action="europe"]', { timeout: 5000 }); }],
]);
await session('tablet', { width: 1024, height: 768 }, [
  ['01-start', async () => {}],
  ['02-map', async (page) => { await startBattle('sedan-1940', 'german')(page); await pickPlan(page); }],
]);

await browser.close();
console.log(`screenshots saved to ${out}`);
if (failed.length) console.log(`steps that could not run:\n  ${failed.join('\n  ')}`);
if (errors.length) console.log(`page errors:\n  ${errors.join('\n  ')}`);
// Page errors are real bugs: fail the job so they show on the PR.
process.exit(errors.length ? 1 : 0);
