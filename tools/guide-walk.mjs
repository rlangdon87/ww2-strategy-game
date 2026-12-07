#!/usr/bin/env node
// Plays a guided battle through the real coach, beat by beat, the way a newcomer would (one wrong click on
// purpose, to check the rails and hint). Fails if the end card is not reached or the page errors.
// Usage: npx vite build && npx vite preview --port 4173, then node tools/guide-walk.mjs [outDir] [W H]
// Env: URL (default http://localhost:4173/); LESSON=allies plays the second lesson (Gembloux, as the Allies).
// It reads each beat's spot and wait words from the scenario data, so a new lesson needs no new code here.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
// require() so a globally installed Playwright works too (it honours NODE_PATH; import does not).
const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] || '/tmp/guide-walk';
mkdirSync(out, { recursive: true });
const W = Number(process.argv[3] || 1280), H = Number(process.argv[4] || 800);
const allies = process.env.LESSON === 'allies';
const END = allies ? /Gembloux held/ : /Sedan is yours/;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: W, height: H } });
p.setDefaultTimeout(5000);
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`${process.env.URL || 'http://localhost:4173/'}?debug`, { waitUntil: 'networkidle' });
await p.evaluate(() => { localStorage.clear(); localStorage.setItem('ww2-panels', 'on'); }); await p.reload({ waitUntil: 'networkidle' });
await p.click(`[data-action="${allies ? 'tutorial-allies' : 'tutorial'}"]`); await p.waitForTimeout(1200);
const st = () => p.evaluate(() => {
  const u = window.__ww2.ui; const s = document.querySelector('.gd-say, .gd-title, .gd-endcard h2');
  const beats = u.world.scenario.guide ?? []; const beat = u.guide && !u.guide.off ? beats[u.guide.i] : null;
  return { say: s?.textContent, i: u.guide?.i, beat, phase: u.game.phase, turn: u.game.turn, side: u.game.side, sel: u.selected, over: u.game.gameOver, ai: u.aiQueued, replay: !!u.replay, replayEnd: !!u.replay && !u.replay.playing && u.replay.i >= u.replay.steps.length - 1, hint: (u.guide?.hintUntil ?? 0) > Date.now() };
});
const hexOf = (id) => p.evaluate((id) => window.__ww2.ui.game.units.find((u) => u.id === id)?.hex.join(','), id);
const placeHex = (name) => p.evaluate((n) => window.__ww2.ui.world.scenario.places.find((x) => x.name === n)?.hex.join(','), name);
const clickUnit = async (id) => { const h = await hexOf(id); await p.click(`g.unit[data-hex="${h}"]`, { force: true }); };
const clickHex = async (h) => { await p.click(`polygon.hex[data-hex="${h}"]`, { force: true }); };
const visible = (sel) => p.locator(`${sel}:visible`).first();
let last = '', n = 0; const t0 = Date.now(); let railTried = false, replayed = false;
for (let k = 0; k < 400; k++) {
  await p.waitForTimeout(400);
  const s = await st();
  if (s.say !== last) { n++; last = s.say; console.log(String(n).padStart(2), `beat ${s.i}`, `T${s.turn} ${s.side} ${s.phase}`, '|', s.say); await p.screenshot({ path: `${out}/${String(n).padStart(2, '0')}.png` }); }
  if (s.over && END.test(s.say || '')) break;
  if (s.hint) { console.log('   hint:', s.say); await p.waitForTimeout(2600); continue; }
  if (s.ai || !s.beat) continue;
  const sp = s.beat.spot ?? {}, [wait, arg] = s.beat.wait.split(':');
  try {
    if (sp.ui === 'replay') {
      if (!replayed) { replayed = true; await visible('[data-action="replay"]').click(); }
      else if (s.replayEnd) await visible('[data-action="replay-end"]').click().catch(() => {});
      continue;
    }
    if (sp.ui === 'since') { await p.click('.card.since .since-lines'); continue; }
    // A beat with a button in its bubble or card (show-only): press it.
    if (s.beat.btn || wait === 'next') { await visible('.gd-card .gd-btn, .gd-bubble .gd-btn').click({ timeout: 5000 }); continue; }
    if (sp.ui === 'order') { await visible(`[data-ini="${sp.id}"]`).click(); continue; }
    if (sp.ui === 'next') { await p.click('.actionbar [data-action="next"]'); continue; }
    if (sp.ui === 'nextUnit') { await visible('[data-action="next-unit"]').click(); continue; }
    if (sp.ui === 'attack') { await visible('[data-action="attack"]').click(); continue; }
    if (sp.ui === 'attacker') { await visible(`[data-action="toggle-attacker"][data-unit="${sp.unit}"]`).click(); continue; }
    if (sp.ui === 'advance') { await visible(`[data-action="advance"][data-unit="${sp.unit}"]`).click(); continue; }
    if (sp.ui === 'hold') { await visible(`[data-action="hold"][data-unit="${sp.unit}"]`).click(); continue; }
    if (sp.ui === 'none' || wait === 'gameover') { await p.click('.actionbar [data-action="next"]').catch(() => {}); continue; }
    // A unit or hex on the map. Once, on a unit beat with rails, click somewhere else first to check the hint.
    if (sp.unit || sp.hex || sp.place) {
      if (!railTried && s.beat.rails && sp.unit && wait === 'select') {
        railTried = true;
        const other = await p.evaluate((id) => { const g = window.__ww2.ui.game; return g.units.find((u) => u.onMap && u.side === g.side && u.id !== id)?.id; }, sp.unit);
        if (other) { await clickUnit(other); await p.waitForTimeout(300); const s2 = await st(); console.log('   rails test: clicked', other, 'instead; selected =', s2.sel, 'hint =', s2.hint); continue; }
      }
      if (sp.unit && (wait === 'select' || wait === 'plan' || wait === 'order' || !sp.hex)) await clickUnit(sp.unit);
      else await clickHex(sp.hex ? sp.hex.join(',') : await placeHex(sp.place));
      continue;
    }
  } catch (e) { console.log('   action failed:', e.message.split('\n')[0]); }
}
await p.waitForTimeout(800);
await p.screenshot({ path: `${out}/99-end.png` });
const end = await st();
console.log('END', JSON.stringify({ ...end, beat: end.beat?.id }));
console.log('time', ((Date.now() - t0) / 1000).toFixed(0), 's; errors:', errs.length ? errs.join(' | ') : 'none');
await b.close();
process.exit(end.over && END.test(end.say || '') && !errs.length ? 0 : 1);
