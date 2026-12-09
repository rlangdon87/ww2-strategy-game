// Click check + screenshots for the Spearheads prototype. Usage: node tools/spearheads/shots.mjs [baseUrl] [outDir]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? '/tmp/spear';
const errors = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(base + 'spearheads.html?battle=ring');
await page.waitForTimeout(600);
await page.screenshot({ path: `${out}-1-ring.png` });
const coach1 = await page.locator('.coach.on b').textContent().catch(() => '');
if (!/Cut across their way home/.test(coach1)) errors.push('lesson 1 coach step 1 missing: ' + coach1);
if (!(await page.locator('#layer .target').count())) errors.push('no glowing target on the map');
if (!(await page.locator('#layer .home').count())) errors.push('no way-home lines in lesson 1');
// Drag Guderian to the coast near Abbeville in two moves.
async function drag(gid, mx, my) {
  const k = await page.evaluate(([x, y]) => window.__spear.cellAt(x, y), [mx, my]);
  const to = await page.evaluate((k) => window.__spear.screenOf(k), k);
  const box = await page.locator(`.piece[data-g=${gid}] .stand`).boundingBox();
  if (!box || !to) { errors.push(`drag ${gid}: no box/target`); return; }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move((box.x + to[0]) / 2, (box.y + to[1]) / 2, { steps: 5 });
  await page.mouse.move(to[0], to[1], { steps: 5 });
  return to;
}
await drag('g', 330, 520);
await page.waitForTimeout(200);
await page.screenshot({ path: `${out}-2-drag.png` });
await page.mouse.up();
await page.waitForTimeout(2500);
const g1 = await page.evaluate(() => window.__spear.ui.s.groups[0].trail.length);
if (g1 < 3) errors.push('drag did not move Guderian');
await page.screenshot({ path: `${out}-3-moved.png` });
await drag('g', 200, 505);
await page.mouse.up();
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}-4-ring.png` });
if (!/CUT OFF/.test(await page.locator('#moment').textContent())) errors.push('no CUT OFF moment');
if (!/no way home/i.test(await page.locator('.coach.on b').textContent().catch(() => ''))) errors.push('coach did not move to the cut-off step');
if (!(await page.locator('.endday.glow').count())) errors.push('End day not glowing');
const trapped = await page.evaluate(() => window.__spear.ui.s.armies.filter((a) => a.str > 0).length);
const ringsNow = await page.evaluate(() => document.querySelectorAll('.ringcell').length);
if (!ringsNow) errors.push('no ring drawn after reaching the coast');
// End the day.
await page.click('[data-act=end]');
await page.waitForTimeout(3000);
await page.screenshot({ path: `${out}-5-night.png` });
await page.click('[data-act=dawn]').catch(() => errors.push('no night card'));
await page.click('[data-act=end]');
await page.waitForTimeout(4200);
if (!/win/i.test(await page.locator('#modal .box h2').textContent().catch(() => ''))) errors.push('lesson 1 did not end in a win');
await page.screenshot({ path: `${out}-5b-win.png` });
// Lesson 2: break, block its way home, surrender.
await page.goto(base + 'spearheads.html?battle=finish');
await page.waitForTimeout(500);
async function dragTo(gid, k) {
  const to = await page.evaluate((k) => window.__spear.screenOf(k), k);
  const box = await page.locator(`.piece[data-g=${gid}] .stand`).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await page.mouse.move(to[0], to[1], { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(400);
}
const a9 = await page.evaluate(() => window.__spear.ui.s.armies.find((a) => a.id === 'a9').cell);
await dragTo('g', a9);
await page.click('[data-act=go]').catch(() => errors.push('lesson 2: no Attack button'));
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}-8-l2-broken.png` });
const spot = await page.evaluate(() => { const t = document.querySelector('#layer .target'); return t ? window.__spear.cellAt(+t.getAttribute('cx'), +t.getAttribute('cy')) : null; });
if (spot === null) errors.push('lesson 2: no block-here target');
else {
  await dragTo('r', spot);
  await page.waitForTimeout(2000);
  const a9b = await page.evaluate(() => window.__spear.ui.s.armies.find((a) => a.id === 'a9').cell);
  // Select by its card, then click the army (the other way to give an order).
  await page.locator('.gcard[data-g=r] b').click();
  const at = await page.evaluate((k) => window.__spear.screenOf(k), a9b);
  await page.mouse.click(at[0], at[1]);
  await page.waitForTimeout(300);
  await page.click('[data-act=go]').catch(() => errors.push('lesson 2: no Finish button'));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}-9-l2-surrender.png` });
  if (!/SURRENDERED/.test(await page.locator('#moment').textContent())) errors.push('lesson 2: no SURRENDERED moment');
  if (await page.locator('#modal.on').count()) errors.push('lesson 2: the day ended by itself');
  if (!/Surrendered/.test(await page.locator('.coach.on b').textContent().catch(() => ''))) errors.push('lesson 2: step 4 not shown');
}
// Battle 3: select a group and preview an attack on Sedan.
await page.goto(base + 'spearheads.html?battle=sedan');
await page.waitForTimeout(500);
await page.locator('.gcard[data-g=g] b').click();
await page.waitForTimeout(200);
const sedan = await page.evaluate(() => window.__spear.screenOf(window.__spear.cellAt(702, 574)));
await page.mouse.move(sedan[0], sedan[1]);
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}-6-odds.png` });
if (!(await page.locator('.card.on').count())) errors.push('no attack card on hover');
await page.mouse.click(sedan[0], sedan[1]);
await page.waitForTimeout(200);
await page.click('[data-act=go]').catch(() => errors.push('no Attack button'));
await page.waitForTimeout(3000);
await page.screenshot({ path: `${out}-7-broken.png` });
console.log('trapped', trapped, 'ringcells', ringsNow);
await browser.close();
if (errors.length) { console.error('ERRORS:\n' + errors.join('\n')); process.exit(1); }
console.log('ok');
