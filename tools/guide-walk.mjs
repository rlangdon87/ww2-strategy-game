#!/usr/bin/env node
// Plays the guided first battle through the real coach, beat by beat, the way a newcomer would (one wrong
// click on purpose, to check the rails and hint). Fails if the end card is not reached or the page errors.
// Usage: npx vite build && npx vite preview --port 4173, then node tools/guide-walk.mjs [outDir] [W H]
// Env: URL (default http://localhost:4173/). Needs the engine to set the battle up (bridges blown, scripted turn).
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
// require() so a globally installed Playwright works too (it honours NODE_PATH; import does not).
const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] || '/tmp/guide-walk';
mkdirSync(out, { recursive: true });
const W = Number(process.argv[3] || 1280), H = Number(process.argv[4] || 800);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: W, height: H } });
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`${process.env.URL || 'http://localhost:4173/'}?debug`, { waitUntil: 'networkidle' });
await p.evaluate(() => { localStorage.clear(); localStorage.setItem('ww2-panels', 'on'); }); await p.reload({ waitUntil: 'networkidle' });
await p.click('[data-action="tutorial"]'); await p.waitForTimeout(1200);
const st = () => p.evaluate(() => { const u = window.__ww2.ui; const s = document.querySelector('.gd-say, .gd-title, .gd-endcard h2'); return { say: s?.textContent, i: u.guide?.i, phase: u.game.phase, turn: u.game.turn, side: u.game.side, sel: u.selected, over: u.game.gameOver, ai: u.aiQueued, replay: !!u.replay, hint: (u.guide?.hintUntil ?? 0) > Date.now() }; });
const hexOf = (id) => p.evaluate((id) => window.__ww2.ui.game.units.find((u) => u.id === id)?.hex.join(','), id);
const clickUnit = async (id) => { const h = await hexOf(id); await p.click(`g.unit[data-hex="${h}"]`, { force: true }); };
let last = '', n = 0; const t0 = Date.now(); let railTried = false, replayed = false;
for (let k = 0; k < 400; k++) {
  await p.waitForTimeout(400);
  const s = await st();
  if (s.say !== last) { n++; last = s.say; console.log(String(n).padStart(2), `beat ${s.i}`, `T${s.turn} ${s.side} ${s.phase}`, '|', s.say); await p.screenshot({ path: `${out}/${String(n).padStart(2, '0')}.png` }); }
  if (s.over && /Sedan/.test(s.say || '')) break;
  const say = s.say || '';
  try {
    if (s.hint) { console.log('   hint:', say); await p.waitForTimeout(2600); continue; }
    if (/13 May 1940/.test(say)) await p.click('.gd-card .gd-btn');
    else if (/Your aim|Take Sedan. Hold|Still on track|Each crossing needs/.test(say)) await p.click('.gd-bubble .gd-btn');
    else if (/bridge is down/.test(say)) await p.click('[data-ini="pontoon"]');
    else if (/tap your tanks/.test(say)) await clickUnit('g-t-1pz');
    else if (/Next: Move|Next: Attack|Next: Exploit|End your turn/.test(say)) await p.click('.actionbar [data-action="next"]');
    else if (/Tap Grossdeutschland/.test(say)) {
      if (!railTried) { railTried = true; await clickUnit('g-t-1pz'); await p.waitForTimeout(300); const s2 = await st(); console.log('   rails test: clicked tanks instead; selected =', s2.sel, 'hint =', s2.hint); continue; }
      await clickUnit('g-t-gd');
    }
    else if (/Onto the heights/.test(say)) await p.click('polygon.hex[data-hex="24,36"]', { force: true });
    else if (/Next unit/.test(say)) await p.locator('[data-action="next-unit"]:visible').first().click();
    else if (/over your bridge/.test(say)) await p.click('polygon.hex[data-hex="24,35"]', { force: true });
    else if (/see your odds/.test(say)) await clickUnit('a-t-55di');
    else if (/Untick the infantry|Tick them back/.test(say)) await p.click('[data-action="toggle-attacker"][data-unit="g-t-gd"]');
    else if (/Attack!/.test(say)) await p.click('[data-action="attack"]');
    else if (/Move your tanks in/.test(say)) await p.click('[data-action="advance"][data-unit="g-t-1pz"]');
    else if (/Tap Hold/.test(say)) await p.locator('[data-action="hold"][data-unit="g-t-1pz"]:visible').first().click();
    else if (/Watch what they did/.test(say)) { if (!replayed) { replayed = true; await p.click('[data-action="replay"]'); } }
    else if (/Back to your turn/.test(say)) await p.click('[data-action="replay-end"]');
    else if (/Green helped/.test(say)) await p.click('.card.since .since-lines');
    else if (/Your call|Bonus move/.test(say)) { await p.click('.actionbar [data-action="next"]').catch(() => {}); }
  } catch (e) { console.log('   action failed:', e.message.split('\n')[0]); }
}
await p.waitForTimeout(800);
await p.screenshot({ path: `${out}/99-end.png` });
const end = await st();
console.log('END', JSON.stringify(end));
console.log('time', ((Date.now() - t0) / 1000).toFixed(0), 's; errors:', errs.length ? errs.join(' | ') : 'none');
await b.close();
process.exit(end.over && /Sedan is yours/.test(end.say || '') && !errs.length ? 0 : 1);
