#!/usr/bin/env node
// Takes a standard set of screenshots of the built game, for reviewers and for every pull request.
//   npm run build && npx vite preview --port 4173 &   then   node tools/screenshots.mjs [outDir]
// Env: URL (default http://localhost:4173/), CHROME (a Chrome binary, if Playwright's own browser is not installed),
// ONLY (comma-separated session names to run, for a quick local check).
// Each step is tried on its own; a step that fails is noted and the rest still run, so a UI change never blocks a PR.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

// require() so a globally installed Playwright works too (it honours NODE_PATH; import does not).
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const out = process.argv[2] || 'screenshots';
const url = process.env.URL || 'http://localhost:4173/';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME, args: ['--no-sandbox'] } : {});
const failed = [];
const errors = [];
// Word budgets (round 10.5c): every panel marked data-budget="N" data-panel="name" has its visible words counted
// on each screenshot. The biggest count per panel is reported, and a panel over its budget is flagged.
const words = new Map(); // panel -> { budget, max, where }
async function countWords(page, where) {
  const found = await page.evaluate(() => [...document.querySelectorAll('[data-budget]')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }).map((el) => {
    // The coach's one-time tips (round 11.9) are not counted: budgets are for what a player sees every turn.
    const tips = [...el.querySelectorAll('.kc-line')].map((t) => (t.innerText.match(/[A-Za-z][A-Za-z'’-]+/g) || []).length).reduce((a, b) => a + b, 0);
    return { panel: el.getAttribute('data-panel') || '?', budget: Number(el.getAttribute('data-budget')), n: (el.innerText.match(/[A-Za-z][A-Za-z'’-]+/g) || []).length - tips };
  }));
  for (const f of found) {
    const cur = words.get(f.panel);
    if (!cur || f.n > cur.max) words.set(f.panel, { budget: f.budget, max: f.n, where });
  }
}

// `viewport` is a size, or { device: 'iPhone 13' } to emulate a phone (touch, mobile viewport).
async function session(name, viewport, steps) {
  if (process.env.ONLY && !process.env.ONLY.split(',').includes(name)) return; // ONLY=key,cover: just those sessions
  const ctx = viewport.device ? await browser.newContext({ ...devices[viewport.device], deviceScaleFactor: 1 }) : null;
  const page = ctx ? await ctx.newPage() : await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(url, { waitUntil: 'networkidle' });
  // The enemy-turn film (round 11.16) is on by default; only its own session plays it, so the other sessions'
  // checks of the Since card after a turn don't wait up to 20 seconds for it.
  await page.evaluate((film) => { localStorage.clear(); if (!film) localStorage.setItem('ww2-film', 'off'); }, name === 'film');
  await page.reload({ waitUntil: 'networkidle' });
  for (const [label, fn] of steps) {
    try {
      await fn(page);
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(out, `${name}-${label}.png`) });
      await countWords(page, `${name}-${label}`).catch(() => {});
    } catch (e) {
      failed.push(`${name}-${label}: ${String(e.message).split('\n')[0]}`);
    }
  }
  await page.close();
  if (ctx) await ctx.close();
}

const click = (sel) => async (page) => { await page.click(sel, { timeout: 5000 }); };
// A bottom-bar button, on the bar or behind More when the bar is full (CI's fonts are wider, so either can happen).
const barClick = async (page, sel) => {
  if (!(await page.locator(`.actionbar ${sel}:visible`).count())) {
    await page.click('.actionbar [data-action="more"]', { timeout: 3000 });
    await page.waitForTimeout(150);
  }
  await page.locator(`.actionbar ${sel}:visible`).first().click({ timeout: 5000 });
};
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
// The first of `hexes` whose middle is on screen and not under a panel, with where to click it.
const openHex = (page, hexes) => page.evaluate((hexes) => {
  for (const h of hexes) {
    const el = document.querySelector(`polygon.hex[data-hex="${h}"]`);
    if (!el) continue;
    const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    if (x > 0 && y > 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y) === el) return { hex: h, x, y };
  }
  return null;
}, hexes);
const pickPlan = async (page) => {
  // Round 11.11: a plan is reviewed on the map first; Start with this plan begins the battle.
  await page.locator('[data-action="pick-plan"]').first().click({ timeout: 5000 });
  await page.click('[data-action="confirm-plan"]', { timeout: 5000 });
  await closeOverlays(page);
};

const desktop = { width: 1440, height: Number(process.env.DESK_H || 900) };
await session('desktop', desktop, [
  ['01-start', async () => {}],
  ['02-plans', startBattle('sedan-1940', 'german')],
  ['03-map', pickPlan],
  ['03b-orders', async (page) => { await page.click('.dock-tab[data-card="orders"]', { timeout: 5000 }); }],
  ['03c-order-hover', async (page) => { await page.locator('.otile').nth(3).hover({ timeout: 5000 }); }],
  ['03d-aim-hover', async (page) => { await page.locator('.aim-main').hover({ timeout: 5000 }); }],
  ['03e-goal', async (page) => { await page.mouse.move(5, 400); await page.click('.dock-tab[data-card="goal"]', { timeout: 5000 }); }],
  ['03f-advice', async (page) => { await page.click('.dock-tab[data-card="advice"]', { timeout: 5000 }); }],
  ['04-unit-selected', async (page) => { await page.locator('g.unit.mine').first().click({ timeout: 5000 }); }],
  ['05-next-phase', click('[data-action="next"]')],
  ['06-enemy-hover', async (page) => { await page.keyboard.press('Escape'); await page.locator('g.unit.foe').first().hover({ timeout: 5000, force: true }); }],
  ['07-roll-call', async (page) => { await page.mouse.move(5, 400); await page.click('.dock-tab[data-card="units"]', { timeout: 5000 }); }],
  ['08-hq-supply', async (page) => {
    // Select the headquarters (flag counter): supply line now, best spot, threat haze; then hover a hex it can reach.
    await page.locator('g.unit.mine', { has: page.locator('text=/HQ|Gp/') }).first().click({ timeout: 5000 }).catch(async () => { await page.locator('g.unit.mine').last().click({ timeout: 5000 }); });
    const reach = page.locator('polygon.reach').nth(3);
    if (await reach.count()) await reach.hover({ force: true, timeout: 3000 }).catch(() => {});
  }],
  ['09-box-select', async (page) => {
    await page.keyboard.press('Escape');
    const btn = page.locator('.box-btn');
    if (!(await btn.count())) return;
    await btn.click({ timeout: 3000 });
    const b = await page.evaluate(() => { const bs = [...document.querySelectorAll('g.unit.mine')].map((e) => e.getBoundingClientRect()).filter((r) => r.y > 80 && r.bottom < innerHeight - 120 && r.x > 0 && r.right < innerWidth); return bs.length ? { x1: Math.min(...bs.map((r) => r.x)) - 12, y1: Math.min(...bs.map((r) => r.y)) - 12, x2: Math.max(...bs.map((r) => r.right)) + 12, y2: Math.max(...bs.map((r) => r.bottom)) + 12 } : null; });
    if (!b) return;
    await page.mouse.move(b.x1, b.y1); await page.mouse.down(); await page.mouse.move(b.x2, b.y2, { steps: 8 }); await page.mouse.up();
  }],
  ['10-supply', async (page) => {
    // Supply on the map: green edge of your supply, hatched outside it, gold scissors where you could cut the enemy off.
    await page.keyboard.press('Escape');
    await page.click('.zoom .sup-btn', { timeout: 5000 });
    await page.mouse.move(5, 400);
    await page.waitForTimeout(1500);
  }],
  ['11-menu-turns', async (page) => { await page.click('.zoom .sup-btn', { timeout: 5000 }); await page.click('[data-action="menu"]', { timeout: 5000 }); }],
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

// Phone (fan feature S2): the map should keep at least 70% of the screen; panels open as a bottom sheet.
await session('phone', { device: 'iPhone 13' }, [
  ['01-start', async () => {}],
  ['02-map', async (page) => { await startBattle('sedan-1940', 'german')(page); await pickPlan(page); }],
  ['03-panels', async (page) => {
    const x = page.locator('.sheet-x:visible');
    if (await x.count()) await x.click({ timeout: 3000 });
    await page.click('.panels-chip', { timeout: 5000 });
  }],
  ['04-move', async (page) => {
    const x = page.locator('.sheet-x:visible');
    if (await x.count()) await x.click({ timeout: 3000 });
    await page.click('[data-action="next"]', { timeout: 5000 });
    await page.locator('g.unit.mine').first().click({ timeout: 5000 });
  }],
  ['05-more', click('[data-action="more"]')],
]);
await session('phone-landscape', { device: 'iPhone 13 landscape' }, [
  ['01-map', async (page) => { await startBattle('sedan-1940', 'german')(page); await pickPlan(page); }],
]);

// Challenge a friend: the invite a challenge link opens, then the briefing once accepted.
await session('challenge', desktop, [
  ['01-invite', async (page) => {
    await page.goto(`${url}?battle=sedan-1940&side=german&seed=4242&diff=normal&luck=steady&plan=gq2&vs=9&trail=1,4,6,8,9`, { waitUntil: 'networkidle' });
  }],
  ['02-briefing', click('[data-action="accept-challenge"]')],
]);

// Known results (round 11.0): the setting on the start screen, the commander card, a reserve on the plate, the planner.
await session('known', desktop, [
  ['01-start', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' }); // ?debug exposes the game, to set up an attack below
    await page.click('[data-scn="sedan-1940"]', { timeout: 5000 });
    await page.click('[data-side="german"]', { timeout: 5000 });
    await page.click('[data-combat="known"]', { timeout: 5000 });
    await page.evaluate(() => document.querySelector('details.whatifs')?.setAttribute('open', ''));
  }],
  ['02-plans', click('[data-action="begin"]')],
  ['03-reserve', async (page) => { await pickPlan(page); await page.locator('g.unit.mine').first().click({ timeout: 5000 }); }],
  ['04-planner', async (page) => {
    // Three panzer corps next to a French unit in the attack phase (turn 1 has no attack without moving first).
    await page.evaluate(() => {
      const w = window.__ww2; const g = w.ui.game;
      const at = (h) => g.units.find((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1]);
      const nb = ([c, r]) => { const o = r & 1 ? [[c, r - 1], [c + 1, r - 1], [c, r + 1], [c + 1, r + 1]] : [[c - 1, r - 1], [c, r - 1], [c - 1, r + 1], [c, r + 1]]; return [[c - 1, r], [c + 1, r], ...o]; };
      const foe = g.units.find((u) => u.id === 'a-9-xli') ?? g.units.find((u) => u.side === 'allied' && u.onMap);
      const spots = nb(foe.hex).filter((h) => !at(h));
      ['g-xix', 'g-xli', 'g-xiv'].forEach((id, i) => { const u = g.units.find((x) => x.id === id); if (u && spots[i]) u.hex = spots[i]; });
      g.phase = 'combat'; w.ui.selected = null; w.render();
    });
    await page.locator('polygon.attackable').first().dispatchEvent('click', undefined, { timeout: 5000 });
    await page.mouse.move(5, 400);
  }],
]);

// Real-mouse checks (round 12): the plate's Hold in reserve and release must take a real click at desktop and
// tablet widths (the plate lets clicks through to the map, so a button there once could not be clicked).
// A failure here fails the job, like a page error.
for (const [w, h] of [[1440, 900], [1024, 768]]) {
  await session(`mouse-${w}`, { width: w, height: h }, [
    ['01-hold', async (page) => {
      await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
      await startBattle('sedan-1940', 'german')(page); // Known results is the default
      await pickPlan(page);
      // Select a German unit that can go into reserve, in the Orders step.
      const id = await page.evaluate(() => {
        const w = window.__ww2; const g = w.ui.game;
        for (const u of g.units.filter((x) => x.side === 'german' && x.onMap)) {
          w.ui.selected = u.id; w.render();
          if (document.querySelector('.ucard [data-action="reserve"]:not([disabled])')) return u.id;
        }
        return null;
      });
      if (!id) { errors.push(`mouse-${w}: no unit offers Hold in reserve on its plate`); return; }
      const box = await page.locator('.ucard [data-action="reserve"]').first().boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(200);
      const held = await page.evaluate((uid) => window.__ww2.ui.game.units.find((u) => u.id === uid).reserveSet !== undefined, id);
      if (!held) errors.push(`mouse-${w}: a real click on Hold in reserve did nothing`);
    }],
    ['02-release', async (page) => {
      const btn = page.locator('.ucard [data-action="reserve"]').first();
      const id = await btn.getAttribute('data-unit');
      const box = await btn.boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(200);
      const held = await page.evaluate((uid) => window.__ww2.ui.game.units.find((u) => u.id === uid).reserveSet !== undefined, id);
      if (held) errors.push(`mouse-${w}: a real click on release did nothing`);
    }],
  ]);
}

// Click checks for the guided battle's skip and the next game's mode (round 12): Skip the guide asks on the
// opening card, Leave closes the coach, and New game afterwards starts in Known results, the default.
await session('guide-skip', desktop, [
  ['01-asking', async (page) => {
    await page.click('[data-action="tutorial"]', { timeout: 5000 });
    await page.waitForTimeout(600);
    await page.click('.gd-card [data-action="guide-skip"]', { timeout: 5000 });
    await page.waitForTimeout(200);
    if (!(await page.locator('.gd-card.asking').count())) errors.push('guide-skip: Skip the guide on the opening card did not ask to leave');
  }],
  ['02-new-game', async (page) => {
    await page.click('.gd-card [data-action="guide-leave"]', { timeout: 5000 });
    await page.waitForTimeout(200);
    if (await page.locator('.gd-card, .gd-bubble').count()) errors.push('guide-skip: Leave did not close the coach');
    await page.click('[data-action="menu"]', { timeout: 5000 });
    await page.click('[data-action="new"]', { timeout: 5000 });
    if (await page.locator('[data-action="new"]:visible').count()) await page.click('[data-action="new"]', { timeout: 2000 }).catch(() => {});
    await page.click('[data-scn="sedan-1940"]', { timeout: 5000 });
    const mode = await page.locator('[data-combat].on').getAttribute('data-combat', { timeout: 5000 });
    if (mode !== 'known') errors.push(`guide-skip: New game after the guided battle starts in ${mode}, not Known results`);
  }],
]);

// Click check for the Pursue card (round 12): Stop here takes a real click and ends the pursuit in the saved
// game too, so a reload can't bring it back.
await session('pursuit', desktop, [
  ['01-pursue', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    // A German unit that has just advanced after a Broken result, with somewhere ahead to pursue into.
    const ok = await page.evaluate(() => {
      const w = window.__ww2; const g = w.ui.game;
      const nb = ([c, r]) => { const o = r & 1 ? [[c, r - 1], [c + 1, r - 1], [c, r + 1], [c + 1, r + 1]] : [[c - 1, r - 1], [c, r - 1], [c - 1, r + 1], [c, r + 1]]; return [[c - 1, r], [c + 1, r], ...o]; };
      g.phase = 'combat';
      for (const u of g.units.filter((x) => x.side === 'german' && x.onMap)) {
        for (const from of nb(u.hex)) {
          u.advanced = true;
          g.pursuit = { hex: [...u.hex], left: 1, side: 'german', turn: g.turn, from };
          w.ui.pursuer = u.id; w.ui.pursueFrom = from; w.ui.selected = null; w.render();
          if (document.querySelector('[data-action="stop-pursuit"]')) return true;
        }
      }
      return false;
    });
    if (!ok) throw new Error('could not set up a pursuit');
  }],
  ['02-stop', async (page) => {
    const box = await page.locator('[data-action="stop-pursuit"]').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(200);
    const left = await page.evaluate(() => ({ saved: !!window.__ww2.ui.game.pursuit, card: !!document.querySelector('.pursue-card') }));
    if (left.card) errors.push('pursuit: a real click on Stop here did not close the Pursue card');
    if (left.saved) errors.push('pursuit: Stop here left the pursuit in the saved game');
  }],
]);

// Click check for the second lesson (round 11.3): the start screen's link opens the Allied guided battle on its
// opening card, and the coach is the French general.
await session('allied-lesson', desktop, [
  ['01-opening', async (page) => {
    await page.click('.start [data-action="tutorial-allies"]', { timeout: 5000 });
    await page.waitForTimeout(600);
    const title = await page.locator('.gd-card .gd-title').textContent({ timeout: 5000 }).catch(() => '');
    if (!/Hold the Dyle line/.test(title || '')) errors.push(`allied-lesson: the start screen link opened "${title}", not the Allied lesson`);
  }],
  ['02-coach', async (page) => {
    await page.click('.gd-card .gd-btn', { timeout: 5000 });
    await page.waitForTimeout(400);
    const who = await page.locator('.gd-bubble .gd-who').textContent({ timeout: 5000 }).catch(() => '');
    if (!/Blanchard/.test(who || '')) errors.push(`allied-lesson: the Allied coach is "${who}", not Blanchard`);
  }],
]);

// The hidden reserve reveal (round 11.4): an attack that meets a hidden reserve turns the result card's "?" over,
// with the same flip on the map, and a redraw does not start it again.
await session('reveal', desktop, [
  ['01-flip', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    // Deployments vary with the seed, so try each French unit on a copy of the game until one setup really brings the
    // reserve in: three panzer corps against it (a reserve only joins an attack that would succeed) and another
    // Allied unit beside it (Allied reserves reach 1 hex), hidden in reserve long ago.
    const foeHex = await page.evaluate(() => {
      const w = window.__ww2; const world = w.ui.world;
      const nb = ([c, r]) => { const o = r & 1 ? [[c, r - 1], [c + 1, r - 1], [c, r + 1], [c + 1, r + 1]] : [[c - 1, r - 1], [c, r - 1], [c - 1, r + 1], [c, r + 1]]; return [[c - 1, r], [c + 1, r], ...o]; };
      const PZ = ['g-xix', 'g-xli', 'g-xiv'];
      const setup = (g, foeId) => {
        const at = (h) => g.units.find((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1]);
        const foe = g.units.find((u) => u.id === foeId);
        const free = nb(foe.hex).filter((h) => h[0] >= 0 && h[1] >= 0 && h[0] < world.cols && h[1] < world.rows && !at(h));
        const pz = PZ.map((id) => g.units.find((x) => x.id === id));
        const res = g.units.find((u) => u.side === 'allied' && u.onMap && u.id !== foeId && !world.rules.unitTypes[u.type].hq && !free.some((h) => h[0] === u.hex[0] && h[1] === u.hex[1]));
        if (free.length < 4 || pz.some((u) => !u?.onMap) || !res) return false;
        pz.forEach((u, i) => { u.hex = free[i]; });
        res.hex = free[3]; res.reserveSet = -5; delete res.reserveSpotted;
        g.phase = 'combat';
        return true;
      };
      for (const cand of w.ui.game.units.filter((u) => u.side === 'allied' && u.onMap && !world.rules.unitTypes[u.type].hq)) {
        const copy = w.cloneState(w.ui.game);
        if (!setup(copy, cand.id)) continue;
        if (!w.attack(world, copy, PZ, cand.id)?.reserve?.joined) continue;
        setup(w.ui.game, cand.id);
        w.ui.selected = null; w.render();
        return cand.hex.join(',');
      }
      return null;
    });
    if (!foeHex) throw new Error('could not set up a hidden reserve that joins');
    await page.locator(`g[data-hex="${foeHex}"] polygon.attackable`).first().dispatchEvent('click', undefined, { timeout: 5000 });
    await page.locator('[data-action="attack"]:visible').first().click({ timeout: 5000 });
    await page.waitForTimeout(150);
    const joined = await page.evaluate(() => !!window.__ww2.ui.lastOutcome?.reserve?.joined);
    if (!joined) throw new Error('the reserve did not join (rules changed?)');
    const now = await page.evaluate(() => ({ card: !!document.querySelector('.kn-flip.anim'), map: !!document.querySelector('.kn-reveal-map') }));
    if (!now.card) errors.push('reveal: the result card has no turning "?" when a hidden reserve joined');
    if (!now.map) errors.push('reveal: no reveal mark on the map when a hidden reserve joined');
    await page.evaluate(() => window.__ww2.render()); // a redraw mid-turn carries the flip on
    await page.waitForTimeout(1100);
    await page.evaluate(() => window.__ww2.render());
    if (await page.locator('.kn-flip.anim').count()) errors.push('reveal: the flip starts again on every redraw');
    if (!(await page.locator('.kn-flip .kn-back').count())) errors.push('reveal: the turned card does not show the reserve');
  }],
]);

// Click check for the commander choice (round 11.5): picking the other commander shows how that one plays.
await session('commander', desktop, [
  ['01-pick', async (page) => {
    await page.click('[data-scn="france-1940"]', { timeout: 5000 });
    await page.click('[data-side="german"]', { timeout: 5000 });
    const other = page.locator('.cmdr-opt:not(.on)').first();
    const id = await other.getAttribute('data-cmdr', { timeout: 5000 });
    await other.click({ timeout: 5000 });
    await page.waitForTimeout(200);
    if (!(await page.locator(`.cmdr-how[data-cmdr-how="${id}"]`).count())) errors.push(`commander: picking ${id} did not show how that commander plays`);
  }],
]);

// Click check for Further reading (round 11.5): the start screen's link opens the books, Escape closes them.
// Skipped when the bibliography isn't in this build (the link only shows with it).
await session('reading', desktop, [
  ['01-open', async (page) => {
    const link = page.locator('.start [data-action="reading"]');
    if (!(await link.count())) return;
    await link.click({ timeout: 5000 });
    await page.waitForTimeout(200);
    const books = await page.locator('.reading .rd-list li').count();
    if (books < 5) errors.push(`reading: Further reading opened with ${books} books`);
  }],
  ['02-close', async (page) => {
    if (!(await page.locator('.reading').count())) return;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    if (await page.locator('.reading').count()) errors.push('reading: Escape did not close Further reading');
  }],
]);

// Dice on the same track as known results (round 11.6): the dice planner shows the rolls on the result track.
await session('dice', desktop, [
  ['01-planner', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await page.click('[data-scn="sedan-1940"]', { timeout: 5000 });
    await page.click('[data-side="german"]', { timeout: 5000 });
    await page.click('[data-combat="dice"]', { timeout: 5000 });
    await page.click('[data-action="begin"]', { timeout: 5000 });
    await pickPlan(page);
    await page.evaluate(() => {
      const w = window.__ww2; const g = w.ui.game;
      const at = (h) => g.units.find((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1]);
      const nb = ([c, r]) => { const o = r & 1 ? [[c, r - 1], [c + 1, r - 1], [c, r + 1], [c + 1, r + 1]] : [[c - 1, r - 1], [c, r - 1], [c - 1, r + 1], [c, r + 1]]; return [[c - 1, r], [c + 1, r], ...o]; };
      const foe = g.units.find((u) => u.id === 'a-9-xli') ?? g.units.find((u) => u.side === 'allied' && u.onMap);
      const spots = nb(foe.hex).filter((h) => !at(h));
      ['g-xix', 'g-xli'].forEach((id, i) => { const u = g.units.find((x) => x.id === id); if (u && spots[i]) u.hex = spots[i]; });
      g.phase = 'combat'; w.ui.selected = null; w.render();
    });
    await page.locator('polygon.attackable').first().dispatchEvent('click', undefined, { timeout: 5000 });
    await page.mouse.move(5, 400);
    const rolls = await page.locator('.card.planner .kn-track.dice u').count();
    if (rolls !== 6) errors.push(`dice: the dice planner's track shows ${rolls} rolls, not 6`);
  }],
]);

// Click check for the Key (round 11.7, one map language): it lists the marks on the map now, each row's swatch drawn
// with the map's own classes; "All marks" lists every row; the card never runs off a 1440x900 screen.
await session('key', desktop, [
  ['01-now', async (page) => {
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    await page.click('[data-action="next"]', { timeout: 5000 }); // the Move step: a selected unit shows where it can go
    await page.locator('g.unit.mine').first().click({ timeout: 5000 });
    await page.click('.key-toggle', { timeout: 5000 });
    await page.mouse.move(5, 400);
    const rows = await page.locator('.key .kr').evaluateAll((els) => els.map((e) => e.getAttribute('data-key-row')));
    if (!rows.includes('move')) errors.push(`key: a unit is selected but the Key does not list "Can move here" (rows: ${rows.join(', ')})`);
    if (await page.locator('.key .kr:not(.now)').count()) errors.push('key: the Key lists marks that are not on the map');
  }],
  ['02-all', async (page) => {
    await page.click('[data-action="key-all"]', { timeout: 5000 });
    const n = await page.locator('.key .kr').count();
    if (n < 40) errors.push(`key: "All marks" shows only ${n} rows`);
    const box = await page.locator('.key').boundingBox();
    if (!box || box.y < 0 || box.y + box.height > 900 || box.x < 0 || box.x + box.width > 1440) errors.push(`key: the Key runs off a 1440x900 screen (${JSON.stringify(box)})`);
  }],
  ['03-supply', async (page) => {
    await page.click('[data-action="key-all"]', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.click('.zoom .sup-btn', { timeout: 5000 });
    await page.mouse.move(5, 400);
    await page.waitForTimeout(800);
    if (!(await page.locator('.key .kr[data-key-row="nosup"]').count())) errors.push('key: supply is shown but the Key does not list "Outside your supply"');
  }],
]);

// Click check for the battle plan on the map (round 11.11): pointing at an opening plan draws its arrows and goal on
// the map, beside the panel, never under it; picking it opens a review with the plan drawn into the map (the Key lists
// its marks); Back and Escape return to the plans; Start with this plan begins the battle.
const planSketchReport = (tag) => async (page) => page.evaluate((tag) => {
  const panel = document.querySelector('.dialog.plans.side')?.getBoundingClientRect();
  const arrows = [...document.querySelectorAll('.plan-sketch .plan-arrow, .plan-sketch .plan-goal')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
  const out = [];
  if (!arrows.length) out.push(`${tag}: no plan drawn on the map`);
  if (panel) for (const r of arrows) if (r.left + 2 < panel.right && r.top < panel.bottom) { out.push(`${tag}: part of the plan is drawn under the panel`); break; }
  return out;
}, tag);
await session('plan-sketch', desktop, [
  ['01-list', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' }); // ?debug: to read which plan the battle starts with
    await startBattle('france-1940', 'german')(page);
    if (!(await page.locator('.dialog.plans.side').count())) errors.push('plan-sketch: the plans are not in a side panel');
    if (await page.locator('.actionbar:visible').count()) errors.push('plan-sketch: the turn\'s buttons show while plans are picked');
  }],
  ['02-hover', async (page) => {
    await page.locator('[data-action="pick-plan"]').first().hover({ timeout: 5000 });
    await page.waitForTimeout(300);
    if (!(await page.locator('#hl-layer .plan-arrow').count())) errors.push('plan-sketch: pointing at a plan draws no arrows on the map');
    errors.push(...await planSketchReport('plan-sketch hover')(page));
    await page.locator('[data-action="pick-plan"]').nth(1).hover({ timeout: 5000 });
    await page.waitForTimeout(300);
    const goals = await page.locator('#hl-layer .plan-tag text').allTextContents();
    if (!goals.some((t) => /Belgium/.test(t))) errors.push(`plan-sketch: pointing at the second plan does not show its goal (${goals.join(', ')})`);
  }],
  ['03-review', async (page) => {
    await page.locator('[data-action="pick-plan"]').nth(2).click({ timeout: 5000 });
    await page.mouse.move(1000, 880);
    await page.waitForTimeout(300);
    if (!(await page.locator('.dialog.plans.review [data-action="confirm-plan"]').count())) errors.push('plan-sketch: picking a plan does not open the review');
    if (!(await page.locator('svg.map .plan-layer .plan-arrow').count())) errors.push('plan-sketch: the plan under review is not drawn on the map');
    errors.push(...await planSketchReport('plan-sketch review')(page));
    await page.click('.key-toggle', { timeout: 5000 });
    const rows = await page.locator('.key .kr').evaluateAll((els) => els.map((e) => e.getAttribute('data-key-row')));
    for (const r of ['plan-route', 'plan-move', 'plan-goal']) if (!rows.includes(r)) errors.push(`plan-sketch: the Key does not list "${r}" while a plan is reviewed (rows: ${rows.join(', ')})`);
    await page.click('[data-action="key"]', { timeout: 5000 }).catch(() => {});
  }],
  ['04-back', async (page) => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    if (await page.locator('.dialog.plans.review').count()) errors.push('plan-sketch: Escape does not go back to the plans');
    await page.locator('[data-action="pick-plan"]').first().click({ timeout: 5000 });
    await page.locator('.plan-go [data-action="plan-back"]').click({ timeout: 5000 });
    if (await page.locator('.dialog.plans.review').count()) errors.push('plan-sketch: Back to the plans does not go back');
  }],
  ['05-start', async (page) => {
    await page.locator('[data-action="pick-plan"]').first().click({ timeout: 5000 });
    await page.click('[data-action="confirm-plan"]', { timeout: 5000 });
    await page.waitForTimeout(300);
    if (await page.locator('.dialog.plans').count()) errors.push('plan-sketch: Start with this plan does not start the battle');
    if (await page.locator('.planning').count()) errors.push('plan-sketch: the map stays set aside after the battle starts');
    const plan = await page.evaluate(() => window.__ww2?.ui.game.plans?.german ?? null);
    if (plan !== 'g1') errors.push(`plan-sketch: started with ${plan}, not the plan reviewed (g1)`);
    await closeOverlays(page);
    // The goal tab, not France's long Orders hand (its word budget is the desktop session's to report).
    await page.click('.dock-tab[data-card="goal"]', { timeout: 3000 }).catch(() => {});
  }],
]);

// Click check for the move preview (round 11.12): with a unit selected in Move, pointing at a gold hex draws where it
// would go and its supply line from there (the line from where it stands steps back), and enemy units that could
// reach it there get red arrows; leaving the hex clears it.
await session('move-preview', desktop, [
  ['01-preview', async (page) => {
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    await page.click('[data-action="next"]', { timeout: 5000 });
    await page.waitForTimeout(700);
    await page.locator('g.unit.mine').first().click({ timeout: 5000 });
    const n = await page.locator('polygon.reach').count();
    if (!n) { errors.push('move-preview: the selected unit shows no gold hexes'); return; }
    let shown = 0, threats = 0, best = 0;
    for (let i = 0; i < Math.min(n, 30); i++) {
      await page.locator('polygon.reach').nth(i).hover({ force: true, timeout: 3000 });
      await page.waitForTimeout(170); // the preview waits for the pointer to rest
      const r = await page.evaluate(() => ({ dest: document.querySelectorAll('#hl-layer .mv-dest').length, line: document.querySelectorAll('#hl-layer .supline.pv').length, thr: document.querySelectorAll('#hl-layer .threat').length, faded: !!document.querySelector('svg.map.mv-previewing') }));
      if (r.dest && r.line && r.faded) shown++;
      if (r.thr > threats) { threats = r.thr; best = i; }
    }
    if (!shown) errors.push('move-preview: pointing at a gold hex shows no preview (destination, supply line)');
    await page.locator('polygon.reach').nth(best).hover({ force: true, timeout: 3000 });
    await page.waitForTimeout(250);
  }],
  ['02-clear', async (page) => {
    await page.mouse.move(700, 880); // the bottom bar: off the map
    await page.waitForTimeout(200);
    if (await page.locator('#hl-layer .mv-dest').count()) errors.push('move-preview: the preview stays after the pointer leaves the hex');
    if (await page.locator('svg.map.mv-previewing').count()) errors.push('move-preview: the supply line stays faded after the preview clears');
  }],
]);

// Click check for plan vs reality (round 11.13): two tanks get arrow orders in Orders; in Attack each arrow shows as
// given (dashed line, hollow ring, "N to go" or "there" or "stalled") beside where the tanks really went, and the
// live arrow steps aside; it is still there in Exploit and gone once the turn is over.
await session('plan-vs', desktop, [
  ['01-orders', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' }); // ?debug: to select the tanks by id
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    const tanks = await page.evaluate(() => { const { game, world } = window.__ww2.ui; return game.units.filter((u) => u.side === 'german' && u.onMap && world.rules.unitTypes[u.type].exploits).slice(0, 2).map((u) => ({ id: u.id, hex: u.hex })); });
    for (const [i, t] of tanks.entries()) {
      const intent = i ? 'cautious' : 'bold';
      await page.evaluate((id) => { const w = window.__ww2; w.ui.selected = id; w.render(); }, t.id);
      try { await barClick(page, `[data-action="arrow-mode"][data-intent="${intent}"]`); } catch { errors.push(`plan-vs: no ${intent} arrow button for ${t.id}, on the bar or behind More`); continue; }
      // Aim 4-6 hexes west, at a hex no panel covers (fonts and panels differ between machines).
      const [x, y] = t.hex, spot = await openHex(page, [[x - 6, y + 2 * i], [x - 5, y + 2 * i], [x - 6, y + 1], [x - 5, y], [x - 4, y + 2 * i], [x - 4, y]].map((h) => h.join(',')));
      if (!spot) { errors.push(`plan-vs: no open hex west of ${t.id} to aim its arrow at`); continue; }
      await page.mouse.click(spot.x, spot.y);
      await page.waitForTimeout(150);
    }
    const n = await page.evaluate(() => (window.__ww2.ui.game.arrows ?? []).length);
    if (n !== 2) errors.push(`plan-vs: expected 2 arrow orders, found ${n}`);
  }],
  ['02-attack', async (page) => {
    await page.click('[data-action="next"]', { timeout: 5000 }); // Move: the arrows carry themselves out
    await page.waitForTimeout(700);
    await page.click('[data-action="next"]', { timeout: 5000 }); // Attack
    await page.waitForTimeout(700);
    await page.mouse.move(700, 880);
    const r = await page.evaluate(() => ({ plan: document.querySelectorAll('svg.map .pvr-plan, svg.map .pvr-goal').length, tags: [...document.querySelectorAll('svg.map .pvr-tag text')].map((t) => t.textContent), live: document.querySelectorAll('svg.map path.intent').length }));
    if (r.tags.length !== 2) errors.push(`plan-vs: in Attack, ${r.tags.length} of 2 arrow orders show plan vs reality (${r.tags.join(', ')})`);
    if (!r.tags.every((t) => /^(there|stalled|\d+ to go)$/.test(t))) errors.push(`plan-vs: unexpected words at the targets (${r.tags.join(', ')})`);
    if (r.live) errors.push('plan-vs: the live arrow still draws over plan vs reality');
  }],
  ['03-next-turn', async (page) => {
    // Next, pressed again when it asks to confirm (Skip attacking, the end-of-turn check), until the step changes.
    const step = async () => {
      const at = await page.evaluate(() => `${window.__ww2.ui.game.turn}|${window.__ww2.ui.game.side}|${window.__ww2.ui.game.phase}`);
      for (let i = 0; i < 3; i++) {
        await page.locator('[data-action="next"]:visible, [data-action="end-anyway"]:visible').first().click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(700);
        if (await page.evaluate((at) => `${window.__ww2.ui.game.turn}|${window.__ww2.ui.game.side}|${window.__ww2.ui.game.phase}` !== at, at)) return;
      }
    };
    await step(); // Exploit
    if (await page.evaluate(() => window.__ww2.ui.game.phase) !== 'exploit') errors.push('plan-vs: could not reach Exploit');
    if (!(await page.locator('svg.map .pvr-tag').count())) errors.push('plan-vs: plan vs reality is gone in Exploit');
    await step(); // End turn: the computer moves
    await page.waitForTimeout(3500);
    await closeOverlays(page);
    if (await page.locator('svg.map .pvr-tag').count()) errors.push('plan-vs: last turn\'s plan vs reality is still on the map');
  }],
]);

// Click check for the 1940 ghost (round 11.14, commander play groundwork): while you play, the real 1940 front for this
// turn is drawn as grey dots with its date, and after a turn the Since card gives the pace against 1940 in days.
await session('ghost-1940', desktop, [
  ['01-line', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' }); // ?debug: to read the turn
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    if (!(await page.locator('svg.map .front-1940 .f40').count())) errors.push('ghost-1940: no 1940 front on the map in turn 1');
    const tag = await page.locator('svg.map .front-1940 .f40-tag').first().textContent({ timeout: 3000 }).catch(() => '');
    if (!/^1940 · \d{1,2} [A-Z][a-z]{2}$/.test(tag ?? '')) errors.push(`ghost-1940: the 1940 line's tag reads "${tag}", not "1940 · <day> <month>"`);
    const dashed = await page.evaluate(() => [...document.querySelectorAll('svg.map .front-1940 path')].some((p) => !/^0(px)?[ ,]/.test(getComputedStyle(p).strokeDasharray)));
    if (dashed) errors.push('ghost-1940: the 1940 line is dashed; it should be dots (dashes mean maybe / not yet)');
  }],
  ['02-pace', async (page) => {
    const turn = await page.evaluate(() => window.__ww2.ui.game.turn);
    for (let i = 0; i < 12 && (await page.evaluate(() => window.__ww2.ui.game.turn)) === turn; i++) {
      await page.locator('[data-action="next"]:visible, [data-action="end-anyway"]:visible').first().click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(700);
    }
    await page.waitForTimeout(2500);
    await closeOverlays(page);
    // A quiet enemy turn (no moves seen) doesn't open the Since card by itself: open it from its tab.
    if (!(await page.locator('.since:visible').count())) await page.click('.dock-tabs .dock-tab[data-card="report"]', { timeout: 5000 }).catch(() => {});
    const pace = await page.locator('.since .since-1940').first().textContent({ timeout: 3000 }).catch(() => '');
    if (!/(ahead of|behind) 1940|1940's pace/.test(pace ?? '')) errors.push(`ghost-1940: the Since card in turn 2 gives no pace against 1940 ("${pace}")`);
    if (!(await page.locator('svg.map .front-1940 .f40').count())) errors.push('ghost-1940: the 1940 front is gone in turn 2');
  }],
]);

// Click checks for the round 13 screens fixes: a card that makes an order free opens it, glowing, ready to play; a
// two-player game reloaded on the pass-the-device cover stays covered; a save exported on the plan screen reopens
// the plan pick when imported.
// Click check for the UX reviewer's "8" list (round 13): city names stay at their city at full size, the move
// warning shows beside the pointer, zoom keeps the middle of the screen still (also at full zoom), the wheel
// scrolls and a pinch (Ctrl + wheel) zooms, picking a unit you can see leaves the map still, and a long bar message wraps instead of being cut.
await session('ux8', desktop, [
  ['01-labels', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' }); // ?debug: to read the map and the zoom
    await startBattle('sedan-1940', 'allied')(page); // Germany moves first: a busy front at Sedan
    await pickPlan(page);
    for (let i = 0; i < 40 && (await page.evaluate(() => window.__ww2.ui.aiQueued || window.__ww2.ui.game.side !== 'allied')); i++) await page.waitForTimeout(250);
    await closeOverlays(page);
    const bad = await page.evaluate(() => {
      const w = window.__ww2.ui.world, out = [];
      for (const t of document.querySelectorAll('svg.map .ctag[data-city]')) {
        const c = w.map.cities.find((x) => x.name === t.dataset.city);
        const hex = c && document.querySelector(`polygon.hex[data-hex="${c.hex[0]},${c.hex[1]}"]`);
        if (!hex) continue;
        const h = hex.getBoundingClientRect(), r = t.querySelector('rect.tag').getBoundingClientRect();
        if (r.right < 0 || r.left > innerWidth || r.bottom < 0 || r.top > innerHeight) continue;
        const hx = h.x + h.width / 2, hy = h.y + h.height / 2;
        const gap = Math.hypot(Math.max(r.left - hx, 0, hx - r.right), Math.max(r.top - hy, 0, hy - r.bottom));
        if (gap > h.width * 1.05) out.push(`${t.dataset.city} sits ${Math.round(gap / h.width * 10) / 10} hexes from its city`);
        if (+getComputedStyle(t).opacity < 0.99) out.push(`${t.dataset.city} is faded`);
        const fs = parseFloat(t.querySelector('text.city').style.fontSize), z = window.__ww2.ui.zoom;
        if (fs * z < 10.5) out.push(`${t.dataset.city} is shrunk (${Math.round(fs * z)} px)`);
      }
      return out;
    });
    for (const b of bad) errors.push(`ux8: city name ${b}`);
  }],
  ['02-preview-tag', async (page) => {
    // Play to the Move step and point at gold hexes: one tag beside the hex says what the move does.
    for (let i = 0; i < 4 && (await page.evaluate(() => window.__ww2.ui.game.phase)) !== 'move'; i++) { await page.locator('[data-action="next"]:visible').first().click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(500); }
    await page.locator('g.unit.mine').first().click({ timeout: 5000 });
    const n = await page.locator('polygon.reach').count();
    let tag = '';
    for (let i = 0; i < Math.min(n, 12) && !tag; i++) {
      await page.locator('polygon.reach').nth(i).hover({ force: true, timeout: 3000 });
      await page.waitForTimeout(170);
      tag = await page.evaluate(() => document.querySelector('#hl-layer .mv-tag text')?.textContent ?? '');
    }
    if (!n) errors.push('ux8: no gold hexes to point at');
    else if (!/^(⚠|✓) /.test(tag)) errors.push(`ux8: pointing at a gold hex shows no move tag beside it (${tag})`);
  }],
  ['03-camera', async (page) => {
    await page.keyboard.press('Escape');
    await page.mouse.move(700, 880);
    const at = () => page.evaluate(() => {
      const w = document.querySelector('.mapwrap').getBoundingClientRect(), el = document.querySelector('svg.map g.unit .ua-body').getBoundingClientRect();
      return { dx: el.x + el.width / 2 - (w.x + w.width / 2), dy: el.y + el.height / 2 - (w.y + w.height / 2), z: window.__ww2.ui.zoom };
    });
    // Zoom in to the top and back out: the middle of the screen stays put.
    for (const act of ['zoom-in', 'zoom-in', 'zoom-in', 'zoom-out']) {
      const a = await at();
      await page.click(`[data-action="${act}"]`, { timeout: 3000 });
      await page.waitForTimeout(300);
      const b = await at(), k = b.z / a.z;
      if (Math.abs(b.dx - a.dx * k) > 4 || Math.abs(b.dy - a.dy * k) > 4) errors.push(`ux8: ${act} at zoom ${a.z.toFixed(2)} moves the middle of the map (${Math.round(b.dx - a.dx * k)}, ${Math.round(b.dy - a.dy * k)} px)`);
    }
    // The wheel scrolls the map (Rob: zooming on the wheel spoiled browsing); Ctrl + wheel (a pinch) zooms.
    const z0 = (await at()).z;
    const sc = () => page.evaluate(() => { const w = document.querySelector('.mapwrap'); return w.scrollTop; });
    await page.mouse.move(720, 450);
    const t0 = await sc();
    for (const dy of [100, 120, 54]) { await page.mouse.wheel(0, dy); await page.waitForTimeout(150); }
    const z1 = (await at()).z, t1 = await sc();
    if (z1 !== z0) errors.push(`ux8: the mouse wheel zooms (${z0.toFixed(2)} to ${z1.toFixed(2)}) instead of scrolling the map`);
    if (!(t1 > t0)) errors.push('ux8: the mouse wheel does not scroll the map down');
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, 100);
    await page.keyboard.up('Control');
    await page.waitForTimeout(300);
    if (!((await at()).z < z1)) errors.push('ux8: Ctrl + wheel (pinch) does not zoom out');
    // Picking a unit in the middle of the screen leaves the map where it is.
    const unit = await page.evaluate(() => {
      const w = document.querySelector('.mapwrap').getBoundingClientRect();
      const els = [...document.querySelectorAll('svg.map g.unit.mine .ua-body')].map((e) => e.getBoundingClientRect()).filter((r) => r.x > w.x + 360 && r.right < w.right - 360 && r.y > w.y + 160 && r.bottom < w.bottom - 220);
      return els[0] ? { x: els[0].x + els[0].width / 2, y: els[0].y + els[0].height / 2 } : null;
    });
    if (!unit) { errors.push('ux8: no unit of yours in the middle of the screen to pick'); return; }
    const s0 = await page.evaluate(() => { const w = document.querySelector('.mapwrap'); return [w.scrollLeft, w.scrollTop]; });
    await page.mouse.click(unit.x, unit.y);
    await page.waitForTimeout(300);
    const s1 = await page.evaluate(() => { const w = document.querySelector('.mapwrap'); return [w.scrollLeft, w.scrollTop, !!window.__ww2.ui.selected]; });
    if (!s1[2]) errors.push('ux8: clicking a unit did not pick it');
    else if (s1[0] !== s0[0] || s1[1] !== s0[1]) errors.push(`ux8: picking a unit you can see moves the map (${s1[0] - s0[0]}, ${s1[1] - s0[1]} px)`);
  }],
  ['04-bar-wrap', async (page) => {
    // The longest of the real confirmations (input.ts), with three corps names.
    await page.evaluate(() => { const w = window.__ww2; w.ui.notice = "4 of your units near the enemy haven't moved yet (XVIII Corps, XIV Motorised Corps, XLI Panzer Corps…). Press the button again to finish moving anyway."; w.render(); });
    await page.waitForTimeout(200);
    const r = await page.evaluate(() => { const e = document.querySelector('.actionbar .ab-sub'); return e ? { cut: e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2 } : null; });
    if (!r) errors.push('ux8: no bar message to check');
    else if (r.cut) errors.push('ux8: a long bar message is cut off');
  }],
]);

// Click check for the front view (round 11.20, commander play groundwork): in the campaign, the flag button by the
// zoom buttons shows one token per army over the faded corps, yours with a strength bar; clicking a token goes back
// to the corps, centred on that army. The quick battle (no armies in its data) has no flag button.
await session('front', desktop, [
  ['01-armies', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' }); // ?debug: to read the army of each corps
    await startBattle('france-1940', 'german')(page);
    await pickPlan(page);
    for (let i = 0; i < 2; i++) { await page.click('[data-action="zoom-out"]', { timeout: 3000 }); await page.waitForTimeout(250); }
    const btn = page.locator('.zoom [data-action="front"]');
    if (!(await btn.count())) { errors.push('front: no front view button in the campaign'); return; }
    await btn.click({ timeout: 3000 });
    await page.waitForTimeout(400);
    const r = await page.evaluate(() => ({
      mine: document.querySelectorAll('svg.map .army-token.mine').length,
      bars: document.querySelectorAll('svg.map .army-token.mine .at-fill').length,
      foeBars: document.querySelectorAll('svg.map .army-token.foe .at-fill').length,
      dim: !!document.querySelector('svg.map .front-dim g.unit'),
      plates: document.querySelectorAll('svg.map .plates').length,
    }));
    if (r.mine < 5) errors.push(`front: only ${r.mine} of your armies show as tokens`);
    if (r.bars !== r.mine) errors.push('front: your army tokens have no strength bar');
    if (r.foeBars) errors.push("front: enemy army tokens show a strength you can't know");
    if (!r.dim) errors.push('front: the corps are not faded under the armies');
    if (r.plates) errors.push('front: corps nameplates still show in the front view');
  }],
  ['02-open-army', async (page) => {
    // The army token farthest from the middle of the screen, so a click that doesn't centre it shows.
    const id = await page.evaluate(() => {
      const r = document.querySelector('.mapwrap').getBoundingClientRect(), cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      const d = (e) => { const b = e.getBoundingClientRect(); return Math.hypot(b.x + b.width / 2 - cx, b.y + b.height / 2 - cy); };
      return [...document.querySelectorAll('svg.map .army-token.mine')].sort((a, b) => d(b) - d(a))[0]?.getAttribute('data-army') ?? null;
    });
    if (!id) { errors.push('front: no army token to open'); return; }
    await page.locator(`svg.map .army-token[data-army="${id}"]`).dispatchEvent('click'); // a real click would scroll it into view first
    await page.waitForTimeout(400);
    const r = await page.evaluate((id) => {
      const { ui } = window.__ww2, w = ui.world;
      const ids = w.scenario.units.filter((u) => u.army === id).map((u) => u.id);
      const wrap = document.querySelector('.mapwrap').getBoundingClientRect();
      const near = ui.game.units.filter((u) => ids.includes(u.id) && u.onMap).map((u) => document.querySelector(`g.unit[data-hex="${u.hex[0]},${u.hex[1]}"]`)?.getBoundingClientRect()).filter(Boolean)
        .some((b) => Math.abs(b.x + b.width / 2 - (wrap.x + wrap.width / 2)) < wrap.width * 0.2 && Math.abs(b.y + b.height / 2 - (wrap.y + wrap.height / 2)) < wrap.height * 0.2);
      return { tokens: document.querySelectorAll('svg.map .army-token').length, near };
    }, id);
    if (r.tokens) errors.push('front: clicking an army token does not go back to the corps');
    if (!r.near) errors.push("front: after clicking an army, none of its corps is near the middle of the screen");
  }],
  ['03-quick-none', async (page) => {
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('ww2-film', 'off'); localStorage.setItem('ww2-front', 'on'); });
    await page.reload({ waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    if (await page.locator('.zoom [data-action="front"]').count()) errors.push('front: the quick battle (no armies in its data) shows the front view button');
    if (await page.locator('svg.map .army-token').count()) errors.push('front: army tokens in a battle without armies');
  }],
]);

await session('round13', desktop, [
  ['01-free-order', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' }); // ?debug: to hand the Allies their turning point
    await startBattle('sedan-1940', 'allied')(page);
    await pickPlan(page);
    // Play to turn 2, when the Germans are over the Meuse and "Counterattack at Sedan" comes (handed over if not).
    for (let i = 0; i < 12 && (await page.evaluate(() => window.__ww2.ui.game.turn)) === 1; i++) {
      if (!(await page.evaluate(() => window.__ww2.ui.aiQueued || window.__ww2.ui.game.side !== 'allied'))) await page.locator('[data-action="next"]:visible, [data-action="end-anyway"]:visible').first().click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(600);
    }
    for (let i = 0; i < 40 && (await page.evaluate(() => window.__ww2.ui.aiQueued || window.__ww2.ui.game.side !== 'allied')); i++) await page.waitForTimeout(250);
    const ok = await page.evaluate(() => { const w = window.__ww2; const g = w.ui.game; if (g.side !== 'allied' || g.phase !== 'command') return false; if (g.pendingCard !== 'sedanCounter') { g.pendingCard = 'sedanCounter'; w.render(); } return true; });
    if (!ok) { errors.push('round13: the Allies are not in their Orders step on turn 2'); return; }
    await page.locator('[data-action="card-pick"][data-opt="0"]').click({ timeout: 3000 });
    await page.waitForTimeout(400);
    const why = await page.locator('.otile[data-ini="counter"]').getAttribute('title').catch(() => '');
    if (await page.locator('.otile.off[data-ini="counter"]').count()) { errors.push(`round13: Counterattack cannot be played on turn 2 (${why}), so the free-order check could not run`); return; }
    if (!(await page.locator('.otile.free-now').count())) errors.push('round13: after "Counterattack now" the free order does not glow in Orders');
    if (!(await page.locator('.dock-tab .tab-free').count())) errors.push('round13: the Orders tab has no FREE tag while a free order waits');
    if (!(await page.locator('.ocard [data-action="play"]').count())) errors.push('round13: the free order is not open, ready to play, after the card');
  }],
  ['02-cover-reload', async (page) => {
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('ww2-film', 'off'); });
    await page.reload({ waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'both')(page);
    for (let i = 0; i < 6; i++) {
      const b = page.locator('[data-action="pick-plan"]:visible, [data-action="confirm-plan"]:visible, [data-action="close-overlay"]:visible').first();
      if (!(await b.count())) break;
      await b.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(300);
    }
    // Through the first player's turn: Next (pressed again when it asks to confirm), plus any card or note on the way.
    for (let i = 0; i < 30 && !(await page.locator('.overlay.solid').count()); i++) {
      await page.locator('[data-action="card-pick"]:visible, [data-action="end-anyway"]:visible, [data-action="next"]:visible, [data-action="close-overlay"]:visible, [data-action="since-ok"]:visible').first().click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(500);
    }
    if (!(await page.locator('.overlay.solid').count())) { errors.push('round13: no pass-the-device cover after the first player ends the turn'); return; }
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    if (!(await page.locator('.overlay.solid [data-action="close-overlay"]').count())) errors.push('round13: reloading on the pass-the-device cover shows the other side (the cover is gone)');
  }],
  ['03-import-plan', async (page) => {
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('ww2-film', 'off'); });
    await page.reload({ waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'german')(page);
    await page.click('[data-action="menu"]', { timeout: 3000 });
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.click('.menu [data-action="export"]', { timeout: 3000 })]);
    const file = join(out, 'round13-plan-save.json');
    await dl.saveAs(file);
    await pickPlan(page);
    await page.setInputFiles('#import-file', file);
    await page.waitForTimeout(800);
    if (!(await page.locator('[data-action="pick-plan"]:visible').count())) errors.push('round13: importing a save made on the plan screen skips the plan pick');
  }],
]);

// Click check for "the move that would have won" (round 11.15): a quick battle played to the end studies itself on the
// end screen; Show me plays the line with the change on the map, step by step, then as it went, and Done goes back.
await session('study', desktop, [
  ['01-end', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' }); // ?debug: to read the game and the study
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    for (let i = 0; i < 140 && !(await page.evaluate(() => window.__ww2.ui.game?.gameOver)); i++) {
      await page.locator('[data-action="next"]:visible, [data-action="end-anyway"]:visible, [data-action="close-overlay"]:visible, [data-action="skip-tutorial"]:visible').first().click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(400);
    }
    if (!(await page.evaluate(() => window.__ww2.ui.game?.gameOver))) { errors.push('study: could not play the quick battle to the end'); return; }
    await page.waitForTimeout(800);
    if (!(await page.locator('.study-card').count())) errors.push('study: the end screen has no "move that would have won" card');
  }],
  ['02-found', async (page) => {
    for (let i = 0; i < 120; i++) { if (await page.evaluate(() => window.__ww2.ui.study && window.__ww2.ui.study.status !== 'running')) break; await page.waitForTimeout(1000); }
    const st = await page.evaluate(() => ({ status: window.__ww2.ui.study?.status, verdict: window.__ww2.ui.study?.result?.verdict }));
    if (st.status !== 'done') { errors.push(`study: the study did not finish (${st.status})`); return; }
    const card = await page.locator('.study-card').innerText().catch(() => '');
    if (st.verdict === 'none') { if (!/No single change/.test(card)) errors.push('study: nothing found, but the card does not say so'); return; }
    if (!(await page.locator('.study-card [data-action="study-show"]').count())) errors.push(`study: a change was found (${st.verdict}) but there is no Show me button`);
  }],
  ['03-replay', async (page) => {
    if (!(await page.locator('.study-card [data-action="study-show"]').count())) return;
    await page.click('.study-card [data-action="study-show"]', { timeout: 5000 });
    await page.waitForTimeout(500);
    if (!(await page.locator('svg.map .study-layer .study-change').count())) errors.push('study: Show me does not mark the change on the map');
    for (let i = 0; i < 12 && (await page.locator('.actionbar [data-action="study-next"]').count()); i++) { await page.click('.actionbar [data-action="study-next"]'); await page.waitForTimeout(300); }
    const bar = await page.locator('.actionbar').innerText().catch(() => '');
    if (!/Played on:/.test(bar)) errors.push('study: the last step of the replay does not give the result played on');
  }],
  ['04-as-it-went', async (page) => {
    if (!(await page.locator('.actionbar [data-action="study-line"]').count())) return;
    await page.locator('.actionbar [data-action="study-line"]').first().click({ timeout: 3000 });
    await page.waitForTimeout(400);
    if (!/As it went/.test(await page.locator('.actionbar .ab-title').innerText().catch(() => ''))) errors.push('study: "Show it as it went" does not switch to the line without the change');
    await page.locator('.actionbar [data-action="study-done"]').first().click({ timeout: 3000 });
    await page.waitForTimeout(400);
    if (!(await page.locator('.study-card').count())) errors.push('study: Done does not go back to the result');
    if (await page.evaluate(() => !!window.__ww2.ui.studyView || !window.__ww2.ui.game.gameOver)) errors.push('study: the real game is not back after the replay');
  }],
]);

// Click check for the enemy-turn film (round 11.16, commander play groundwork): after the computer's turn, what you
// saw of it plays on the map under a caption bar, 20 seconds at most, and then the Since card opens. Watch again
// plays it again, Skip ends it, and the Menu turns it off.
await session('film', desktop, [
  ['01-playing', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' }); // ?debug: to read the turn and the film
    // The campaign as the Allies: Germany moves first, along the whole front, so the film has several sectors.
    await startBattle('france-1940', 'allied')(page);
    await page.locator('[data-action="pick-plan"]').first().click({ timeout: 5000 });
    await page.click('[data-action="confirm-plan"]', { timeout: 5000 });
    let started = false;
    for (let turn = 0; turn < 3 && !started; turn++) {
      const t0 = await page.evaluate(() => window.__ww2.ui.game.turn);
      for (let i = 0; i < 12; i++) {
        const st = await page.evaluate(() => ({ turn: window.__ww2.ui.game.turn, side: window.__ww2.ui.game.side, busy: window.__ww2.ui.aiQueued }));
        if (st.turn !== t0 || st.side !== 'allied' || st.busy || turn === 0) break;
        await page.locator('[data-action="next"]:visible, [data-action="end-anyway"]:visible').first().click({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(500);
      }
      for (let i = 0; i < 80 && (await page.evaluate(() => window.__ww2.ui.aiQueued || window.__ww2.ui.game.side !== 'allied')); i++) await page.waitForTimeout(250);
      started = await page.evaluate(() => !!window.__ww2.ui.film);
      if (!started) await closeOverlays(page);
    }
    if (!started) { errors.push('film: no film after three enemy turns'); return; }
    await page.waitForTimeout(1200);
    if (!(await page.locator('.film-bar .fm-title').count())) errors.push('film: no caption bar while the film plays');
    if (!(await page.locator('svg.map .film-mv').count())) errors.push('film: no unit slides on the map');
    if (await page.locator('.since').count()) errors.push('film: the Since card is open over the film');
  }],
  ['02-ends', async (page) => {
    const total = await page.evaluate(() => window.__ww2.ui.film?.total ?? 0);
    if (total > 20000) errors.push(`film: the film runs ${Math.round(total / 1000)} s, over 20 s`);
    for (let i = 0; i < 90 && (await page.evaluate(() => !!window.__ww2.ui.film)); i++) await page.waitForTimeout(250);
    if (await page.evaluate(() => !!window.__ww2.ui.film)) errors.push('film: the film did not end by itself');
    await page.waitForTimeout(300);
    if (await page.locator('.film-bar, svg.map .film-mv').count()) errors.push('film: the film bar or sliding units stay after the film');
    if (!(await page.locator('.since [data-action="film-again"]').count())) errors.push('film: the Since card has no Watch again after the film');
  }],
  ['03-again-skip', async (page) => {
    // A turning-point card waits for the film to end; choose on it first.
    if (await page.locator('[data-action="card-pick"]:visible').count()) { await page.locator('[data-action="card-pick"]:visible').first().click({ timeout: 3000 }); await page.waitForTimeout(800); }
    await page.click('.since [data-action="film-again"]', { timeout: 3000 });
    await page.waitForTimeout(600);
    if (!(await page.locator('.film-bar').count())) errors.push('film: Watch again does not play the film');
    await page.click('.film-bar [data-action="film-skip"]', { timeout: 3000 });
    await page.waitForTimeout(300);
    if ((await page.locator('.film-bar').count()) || (await page.evaluate(() => !!window.__ww2.ui.film))) errors.push('film: Skip does not end the film');
    if (!(await page.locator('.since').count())) errors.push('film: the Since card is not back after Skip');
  }],
  ['04-menu-off', async (page) => {
    await page.click('[data-action="menu"]', { timeout: 3000 });
    const btn = page.locator('.menu [data-action="film-toggle"]');
    if (!/: on$/.test((await btn.innerText().catch(() => '')).trim())) errors.push('film: the Menu does not show the film as on');
    await btn.click({ timeout: 3000 });
    await page.waitForTimeout(200);
    const v = await page.evaluate(() => localStorage.getItem('ww2-film'));
    if (v !== 'off') errors.push(`film: the Menu switch does not turn the film off (${v})`);
  }],
]);

// Click check for the plan's three goals (round 11.17, commander play groundwork): in the campaign, three numbered
// bullseyes lead the aim strip (the next one to win with its words) and ring each goal's place on the map; pointing at
// one lights its place.
await session('goals', desktop, [
  ['01-strip', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' }); // ?debug: to read the plan
    await startBattle('france-1940', 'german')(page);
    await pickPlan(page);
    const n = await page.locator('.aimstrip .goal-chip').count();
    if (n !== 3) errors.push(`goals: the aim strip shows ${n} goals, not 3`);
    const next = (await page.locator('.aimstrip .goal-chip.next .goal-t').first().textContent({ timeout: 2000 }).catch(() => '')) ?? '';
    if (!next.trim()) errors.push('goals: the next goal has no words in the aim strip');
    const marks = await page.locator('svg.map .goal-mark').count();
    if (marks < 2) errors.push(`goals: ${marks} goal markers on the map, expected one per goal with a place`);
  }],
  ['02-hover', async (page) => {
    await page.locator('.aimstrip .goal-chip.next').first().hover({ timeout: 3000 });
    await page.waitForTimeout(400);
    if (!(await page.locator('#hl-layer *').count())) errors.push('goals: pointing at a goal does not light its place on the map');
  }],
]);

// Click check for "nothing covered at 1440x900" (round 11.8): the selected unit, the attack target, the attackers and
// the planner are never under the HUD (top bar, aim strip, reserve pill, dock, right column, zoom, bar, unit plate) or
// the hover tooltip. Targets are placed under where the planner opens, under the reserve pill and in the middle.
const coverReport = (tag) => async (page) => page.evaluate((tag) => {
  const ui = window.__ww2.ui, g = ui.game;
  const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05; };
  const HUD = ['.topbar', '.aimstrip', '.res-pill', '.left-col > *', '.right-col > *', '.zoom', '.key-toggle', '.key', '.status.on', '.actionbar', '.ucard', '.toast', '.replay-bar'];
  const covers = HUD.flatMap((s) => [...document.querySelectorAll(s)].filter(vis).map((e) => ({ name: s, r: e.getBoundingClientRect(), el: e })));
  const unitBox = (id) => { const u = g.units.find((x) => x.id === id && x.onMap); const el = u && document.querySelector(`g.unit[data-hex="${u.hex[0]},${u.hex[1]}"] .ua-body`); return el ? { name: u.name, r: el.getBoundingClientRect() } : null; };
  const ov = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const things = [['selected', ui.selected], ['target', ui.target], ...[...(ui.attackers ?? [])].map((id) => ['attacker', id])].filter(([, id]) => id).map(([what, id]) => ({ what, ...unitBox(id) })).filter((t) => t.r);
  const out = [];
  for (const t of things) {
    const area = t.r.width * t.r.height;
    for (const c of covers) { const o = ov(t.r, c.r); if (o / area > 0.15) out.push(`${tag}: ${t.what} ${t.name} is ${Math.round(100 * o / area)}% under ${c.name}`); }
    if (t.r.right < 0 || t.r.left > innerWidth || t.r.bottom < 52 || t.r.top > innerHeight) out.push(`${tag}: ${t.what} ${t.name} is off screen`);
  }
  const planner = document.querySelector('.card.planner');
  if (planner && vis(planner)) {
    // A tall planner scrolls inside the right column; what counts is the part you can see, and its buttons.
    const full = planner.getBoundingClientRect(), col = planner.closest('.right-col')?.getBoundingClientRect() ?? full;
    const pr = { left: full.left, right: full.right, top: Math.max(full.top, col.top), bottom: Math.min(full.bottom, col.bottom) };
    for (const c of covers) { if (c.el === planner || c.el.contains(planner)) continue; if (ov(pr, c.r) / ((pr.right - pr.left) * (pr.bottom - pr.top)) > 0.05) out.push(`${tag}: the planner is under ${c.name}`); }
    if (pr.bottom > innerHeight || pr.top < 52) out.push(`${tag}: the planner runs off the screen`);
    // The bar of buttons sticks to the bottom of the column (its own padding may tuck under the edge): the Attack
    // button itself must be in sight.
    const btn = planner.querySelector('.planner-foot [data-action="attack"]')?.getBoundingClientRect();
    if (btn && (btn.bottom > Math.min(innerHeight, col.bottom) + 1 || btn.top < col.top)) out.push(`${tag}: the planner's Attack button is out of sight`);
  }
  return out;
}, tag);
await session('cover', desktop, [
  ['01-move', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    await page.click('[data-action="next"]', { timeout: 5000 });
    const n = await page.evaluate(() => window.__ww2.ui.game.units.filter((u) => u.side === 'german' && u.onMap).length);
    for (let i = 0; i < n; i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(200); errors.push(...await coverReport(`cover: Tab to unit ${i + 1}`)(page)); }
  }],
  ['02-attack-right', async (page) => {
    // Two panzers beside an enemy, scrolled to where the planner opens, at the top and in the middle; then a click.
    await page.keyboard.press('Escape');
    for (const fid of ['a-9-xi', 'a-9-xli']) for (const [sx, sy] of [[1250, 300], [700, 115], [720, 450]]) {
      const hex = await page.evaluate(([fid, sx, sy]) => {
        const w = window.__ww2; const g = w.ui.game;
        const at = (h) => g.units.find((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1]);
        const nb = ([c, r]) => { const o = r & 1 ? [[c, r - 1], [c + 1, r - 1], [c, r + 1], [c + 1, r + 1]] : [[c - 1, r - 1], [c, r - 1], [c - 1, r + 1], [c, r + 1]]; return [[c - 1, r], [c + 1, r], ...o]; };
        const foe = g.units.find((u) => u.id === fid && u.onMap);
        if (!foe) return null;
        const spots = nb(foe.hex).filter((h) => !at(h));
        ['g-xix', 'g-xli'].forEach((id, i) => { const u = g.units.find((x) => x.id === id); if (u && spots[i]) { u.hex = spots[i]; u.attacked = false; } });
        g.phase = 'combat'; w.ui.endCheck = null; w.ui.selected = null; w.ui.target = null; w.ui.lastOutcome = null; w.render();
        const el = document.querySelector(`g.unit[data-hex="${foe.hex[0]},${foe.hex[1]}"]`); const wrap = document.querySelector('.mapwrap'); const r = el.getBoundingClientRect();
        wrap.scrollLeft += r.x + r.width / 2 - sx; wrap.scrollTop += r.y + r.height / 2 - sy;
        return foe.hex.join(',');
      }, [fid, sx, sy]);
      if (!hex) continue;
      await page.waitForTimeout(150);
      const t = page.locator(`g[data-hex="${hex}"] polygon.attackable`).first();
      if (!(await t.count())) { errors.push(`cover: no red outline on ${fid}`); continue; }
      await t.dispatchEvent('click');
      await page.waitForTimeout(250);
      const box = await page.locator(`g.unit[data-hex="${hex}"] .ua-body`).first().boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); // hover the target: the tooltip shows
      await page.waitForTimeout(150);
      errors.push(...await coverReport(`cover: attack on ${fid} placed at ${sx},${sy}`)(page));
      await page.keyboard.press('Escape');
    }
    // Leave the last one open for the screenshot.
    await page.locator('polygon.attackable').first().dispatchEvent('click');
  }],
]);

// Click check for the coach's tips in a first Known game (round 11.9): the planner's first open shows the track tip;
// Got it puts it away for good; Menu brings the tips back.
const openKnownAttack = async (page) => {
  await page.evaluate(() => {
    const w = window.__ww2; const g = w.ui.game;
    const at = (h) => g.units.find((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1]);
    const nb = ([c, r]) => { const o = r & 1 ? [[c, r - 1], [c + 1, r - 1], [c, r + 1], [c + 1, r + 1]] : [[c - 1, r - 1], [c, r - 1], [c - 1, r + 1], [c, r + 1]]; return [[c - 1, r], [c + 1, r], ...o]; };
    const foe = g.units.find((u) => u.id === 'a-9-xli') ?? g.units.find((u) => u.side === 'allied' && u.onMap);
    const spots = nb(foe.hex).filter((h) => !at(h));
    ['g-xix', 'g-xli'].forEach((id, i) => { const u = g.units.find((x) => x.id === id); if (u && spots[i]) { u.hex = spots[i]; u.attacked = false; } });
    g.phase = 'combat'; w.ui.endCheck = null; w.ui.selected = null; w.ui.target = null; w.ui.lastOutcome = null; w.render();
  });
  await page.locator('polygon.attackable').first().dispatchEvent('click', undefined, { timeout: 5000 });
  await page.mouse.move(5, 400);
};
await session('coach', desktop, [
  ['01-track', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    await openKnownAttack(page);
    if (!(await page.locator('.card.planner .kc-line[data-coach="track"]').count())) errors.push("coach: the first Known planner shows no track tip");
  }],
  ['02-got-it', async (page) => {
    await page.click('.kc-line[data-coach="track"] [data-action="coach-ok"]', { timeout: 5000 });
    if (await page.locator('.kc-line[data-coach="track"]').count()) errors.push('coach: Got it did not put the track tip away');
    await page.keyboard.press('Escape');
    await openKnownAttack(page);
    if (await page.locator('.kc-line[data-coach="track"]').count()) errors.push('coach: the track tip came back after Got it');
  }],
  ['03-menu-again', async (page) => {
    await page.keyboard.press('Escape');
    await page.click('[data-action="menu"]', { timeout: 5000 });
    await page.click('[data-action="coach-reset"]', { timeout: 5000 });
    await openKnownAttack(page);
    if (!(await page.locator('.kc-line[data-coach="track"]').count())) errors.push("coach: Menu's Show the coach's tips again did not bring the track tip back");
  }],
]);

// Click check for two players on one device in a Known game (round 11.10): ending a turn hides the board behind a
// solid pass-the-device screen that says reserves stay secret; the next player's button starts their turn.
await session('two-player', desktop, [
  ['01-handoff', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await page.click('[data-scn="sedan-1940"]', { timeout: 5000 });
    await page.click('[data-side="both"]', { timeout: 5000 });
    await page.click('[data-action="begin"]', { timeout: 5000 });
    await closeOverlays(page);
    const first = await page.evaluate(() => window.__ww2.ui.game.side);
    for (let i = 0; i < 8; i++) {
      if (await page.evaluate((first) => window.__ww2.ui.game.side !== first, first)) break;
      const anyway = page.locator('[data-action="end-anyway"]:visible');
      if (await anyway.count()) await anyway.click({ timeout: 3000 }); else await page.click('[data-action="next"]', { timeout: 5000 });
      await page.waitForTimeout(700); // the Next button ignores a second press within 600 ms
    }
    const ov = page.locator('.overlay.solid');
    if (!(await ov.count())) { errors.push(`two-player: no pass-the-device screen after the ${first} turn`); return; }
    const text = await ov.innerText();
    if (!/Pass the device to/.test(text) || !(await ov.locator('.handoff-secret').count())) errors.push('two-player: the pass-the-device screen does not say reserves stay secret');
    const bg = await ov.evaluate((e) => getComputedStyle(e).backgroundColor);
    if (/rgba\(.*,\s*0?\.\d+\)$/.test(bg)) errors.push(`two-player: the pass-the-device screen is see-through (${bg})`);
  }],
  ['02-start', async (page) => {
    await page.click('.overlay.solid [data-action="close-overlay"]', { timeout: 5000 });
    await page.waitForTimeout(300);
    if (await page.locator('.overlay.solid').count()) errors.push("two-player: the next player's button did not start their turn");
    await closeOverlays(page);
  }],
]);

// Click check for the cost against 1940 (round 11.5): the campaign's end screen folds it away under History's
// verdict, and a click opens losses, surrenders and the Dunkirk evacuation beside 1940.
await session('verdict-cost', desktop, [
  ['01-open', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await startBattle('france-1940', 'german')(page);
    await pickPlan(page);
    await page.evaluate(() => {
      const w = window.__ww2; const g = w.ui.game;
      g.stepsLost = { german: 9, allied: 31 };
      g.log.push({ turn: 3, side: 'german', text: 'The Netherlands surrenders. Germany gains 3 points.' });
      g.turn = 15; g.gameOver = true; w.ui.overlay = null; w.render();
    });
    await page.click('.vd-cost summary', { timeout: 5000 });
    await page.waitForTimeout(200);
    const rows = await page.locator('.vd-cost[open] .vd-cost-row').count();
    if (rows < 2) errors.push(`verdict-cost: opening the cost against 1940 shows ${rows} rows, expected losses and surrenders`);
    await page.locator('.hverdict').scrollIntoViewIfNeeded();
  }],
]);

// Click checks for the bug tester's 9 list (round 11.22): the map can't be dragged off the battle and its edge room
// is land, not a pale band; the score knob stays inside the bar past its range; the Attack bar says when the
// selected unit can't attack; a failed import shows on the plan panel; on a phone the unit plate hides under the
// attack sheet.
await session('bugs9', desktop, [
  ['01-plan-notice', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'german')(page);
    await page.locator('#import-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"not":"a save"}') });
    await page.waitForTimeout(400);
    if (!(await page.locator('.plan-side .plan-notice:visible').count())) errors.push('bugs9: a bad import shows nothing on the plan panel');
    await pickPlan(page);
  }],
  ['02-pan-limit', async (page) => {
    const wrap = page.locator('.mapwrap');
    const box = await wrap.boundingBox();
    // Drag towards the bottom right many times: far past the battle without the limit.
    for (let i = 0; i < 12; i++) {
      await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.7);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.3, { steps: 4 });
      await page.mouse.up();
    }
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const w = document.querySelector('.mapwrap'), wr = w.getBoundingClientRect();
      const hexes = [...document.querySelectorAll('polygon.hex')].map((e) => e.getBoundingClientRect());
      const inView = hexes.filter((h) => h.right > wr.left && h.left < wr.right && h.bottom > wr.top && h.top < wr.bottom).length;
      const sv = document.querySelector('svg.map').getBoundingClientRect();
      return { inView, coversR: sv.right >= wr.right - 1, coversB: sv.bottom >= wr.bottom - 1 };
    });
    if (r.inView < 40) errors.push(`bugs9: dragging far to the bottom right leaves only ${r.inView} hexes in view`);
    if (!r.coversR || !r.coversB) errors.push('bugs9: the map picture stops short of the screen edge (pale band)');
  }],
  ['03-score-knob', async (page) => {
    await page.evaluate(() => {
      const w = window.__ww2; const g = w.ui.game;
      for (const u of g.units) if (u.side === 'allied' && !w.ui.world.rules.unitTypes[u.type].hq) { u.steps = 0; u.onMap = false; }
      for (const p of w.ui.world.scenario.places) g.owners[`${p.hex[0]},${p.hex[1]}`] = 'german';
      w.ui.centerOn = null; w.render();
    });
    await page.waitForTimeout(1300);
    const r = await page.evaluate(() => {
      const t = document.querySelector('.tug-track')?.getBoundingClientRect(), m = document.querySelector('.tug-mark')?.getBoundingClientRect();
      return t && m ? { over: Math.max(t.left - m.left, m.right - t.right), score: document.querySelector('.tug-mark b')?.textContent } : null;
    });
    if (!r) errors.push('bugs9: no score bar');
    else if (r.over > 1.5) errors.push(`bugs9: at ${r.score} the score knob runs ${r.over.toFixed(0)} px outside the bar`);
  }],
  ['04-attack-bar', async (page) => {
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('ww2-film', 'off'); }); // a fresh battle
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    const id = await page.evaluate(() => {
      const w = window.__ww2; const g = w.ui.game;
      const foes = g.units.filter((u) => u.onMap && u.side === 'allied');
      const d = (a, b) => { const q = (h) => { const x = h[0] - (h[1] - (h[1] & 1)) / 2; return [x, h[1], -x - h[1]]; }; const [a1, a2, a3] = q(a), [b1, b2, b3] = q(b); return Math.max(Math.abs(a1 - b1), Math.abs(a2 - b2), Math.abs(a3 - b3)); };
      const u = g.units.find((x) => x.onMap && x.side === 'german' && !w.ui.world.rules.unitTypes[x.type].hq && foes.every((f) => d(f.hex, x.hex) > 1));
      g.phase = 'combat'; w.ui.endCheck = null; w.ui.target = null; w.ui.selected = u.id; w.render();
      return u.id;
    });
    const title = (await page.locator('.actionbar .ab-title').first().textContent({ timeout: 3000 })) ?? '';
    if (/outlined in red to attack/.test(title) || !/can't attack/.test(title)) errors.push(`bugs9: the Attack bar for ${id}, with no enemy beside it, says "${title}"`);
  }],
]);
await session('bugs9-phone', { device: 'iPhone 13' }, [
  ['01-sheet', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    await openKnownAttack(page);
    // With one of the attackers selected too, as when you pick a corps and then its target: its plate exists.
    await page.evaluate(() => { const w = window.__ww2; w.ui.selected = 'g-xix'; w.render(); });
    await page.waitForTimeout(300);
    if (!(await page.locator('.card.planner:visible').count())) { errors.push('bugs9-phone: the attack sheet did not open'); return; }
    if (!(await page.locator('.ucard').count())) { errors.push('bugs9-phone: no unit plate drawn, so the check proves nothing'); return; }
    if (await page.locator('.ucard:visible').count()) errors.push('bugs9-phone: the unit plate shows under the attack sheet');
  }],
]);
// Commander play (Round 11.25): the France campaign as Germany, commanded. The 1940 plan is drawn as arrows; an
// arrow's card changes how hard it pushes and, with a click on a city, where it goes; Go plays your staff's turn as a
// film and then the enemy's; the debrief says what each operation did; a crisis pause asks before the reserve goes in;
// Hands-on gives the turn back to unit-by-unit play.
const cmdState = (page) => page.evaluate(() => { const u = window.__ww2.ui; return { film: !!u.film, own: !!u.film?.own, q: u.aiQueued, run: !!u.cmd?.running, deb: !!u.cmd?.debrief, pause: !!u.cmd?.pause, side: u.game.side, turn: u.game.turn }; });
const waitDebrief = async (page, skip) => {
  for (let i = 0; i < 160; i++) {
    const st = await cmdState(page);
    if (st.deb && !st.film && !st.q && !st.run) return true;
    if (skip && st.film) await page.click('[data-action="film-skip"]', { timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(250);
  }
  return false;
};
await session('commander', desktop, [
  ['01-plan', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await page.click('[data-scn="france-1940"]', { timeout: 5000 });
    await page.click('[data-side="german"]', { timeout: 5000 });
    if (!(await page.locator('[data-action="pick-command"][data-command="on"]').count())) { errors.push('commander: the start screen does not offer Command the front for the France campaign'); return; }
    await page.click('[data-action="pick-command"][data-command="on"]');
    await page.click('[data-action="begin"]', { timeout: 5000 });
    await page.waitForTimeout(800);
    await page.click('[data-action="zoom-out"]');
    await page.waitForTimeout(300);
    const arrows = await page.locator('svg.map .op-arrow').count();
    if (arrows < 3) errors.push(`commander: the 1940 plan shows ${arrows} operation arrows, expected at least 3`);
    if (!(await page.locator('.cmd-bar [data-action="cmd-go"]').count())) errors.push('commander: no Go button on the plan bar');
    if (!/Plan/.test(await page.locator('.stepper.cmd-steps li.now').innerText().catch(() => ''))) errors.push('commander: the top bar does not show the Plan step');
  }],
  ['02-card', async (page) => {
    await page.locator('svg.map .op-label').first().click({ force: true, timeout: 5000 });
    await page.waitForTimeout(250);
    const id = await page.locator('.cmd-card').getAttribute('data-op', { timeout: 3000 }).catch(() => null);
    if (!id) { errors.push('commander: clicking an operation label opens no card'); return; }
    await page.click('.cmd-card [data-action="cmd-push"][data-push="allout"]');
    await page.waitForTimeout(200);
    const push = await page.evaluate((id) => window.__ww2.ui.game.ops.find((o) => o.id === id)?.push, id);
    if (push !== 'allout') errors.push(`commander: All-out on the card left the operation at "${push}"`);
    if (!(await page.locator(`svg.map .op-arrow.allout[data-op="${id}"]`).count())) errors.push('commander: the arrow does not show All-out');
    // A click on a city (or beside it) sends the army there.
    const hexes = await page.evaluate(() => {
      const w = window.__ww2, laon = w.ui.world.scenario.places.find((p) => p.name === 'Laon').hex;
      const q = (h) => { const x = h[0] - (h[1] - (h[1] & 1)) / 2; return [x, h[1], -x - h[1]]; };
      const d = (a, b) => { const [a1, a2, a3] = q(a), [b1, b2, b3] = q(b); return Math.max(Math.abs(a1 - b1), Math.abs(a2 - b2), Math.abs(a3 - b3)); };
      return [...document.querySelectorAll('polygon.hex[data-hex]')].map((e) => e.getAttribute('data-hex')).filter((k) => d(k.split(',').map(Number), laon) <= 1);
    });
    const at = await openHex(page, hexes);
    if (!at) { errors.push('commander: no clickable hex at or beside Laon'); return; }
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(300);
    const tgt = await page.evaluate((id) => window.__ww2.ui.game.ops.find((o) => o.id === id)?.target, id);
    if (tgt !== 'Laon') errors.push(`commander: clicking beside Laon with the card open aimed the operation at "${tgt}"`);
    await page.click('.cmd-card [data-action="cmd-close"]');
  }],
  ['03-film', async (page) => {
    await page.evaluate(() => localStorage.setItem('ww2-film', 'on'));
    await page.click('[data-action="cmd-go"]', { timeout: 5000 });
    let own = false;
    for (let i = 0; i < 40 && !own; i++) { await page.waitForTimeout(250); own = (await cmdState(page)).own; }
    if (!own) { errors.push("commander: Go plays no film of your staff's turn"); return; }
    const cap = await page.locator('.film-bar .card-h').innerText().catch(() => '');
    if (!/your staff/i.test(cap)) errors.push(`commander: the film of your turn is captioned "${cap}"`);
  }],
  ['04-debrief', async (page) => {
    if (!(await waitDebrief(page, true))) { errors.push('commander: no debrief after your turn and the enemy turn'); return; }
    const st = await cmdState(page);
    if (st.side !== 'german' || st.turn !== 2) errors.push(`commander: after the debrief it is ${st.side}'s turn ${st.turn}, expected German turn 2`);
    const lines = await page.locator('.cmd-debrief .db-line').count();
    if (lines < 3) errors.push(`commander: the debrief has ${lines} lines, expected one per operation`);
    if (!(await page.locator('.cmd-debrief .db-sum').count())) errors.push('commander: the debrief has no losses and score line');
    if (!/Debrief/.test(await page.locator('.stepper.cmd-steps li.now').innerText().catch(() => ''))) errors.push('commander: the top bar does not show the Debrief step');
  }],
  ['05-plan-again', async (page) => {
    await page.click('[data-action="cmd-plan"]', { timeout: 5000 });
    await page.waitForTimeout(300);
    for (let k = 0; k < 3; k++) { const c = page.locator('[data-action="card-pick"]').first(); if (!(await c.count())) break; await c.click(); await page.waitForTimeout(800); }
    if (!(await page.locator('.cmd-bar [data-action="cmd-go"]').count())) errors.push('commander: Plan after the debrief does not bring back the plan bar');
  }],
  ['06-pause', async (page) => {
    // A crisis pause as the staff hands it over (the engine side is tested by the AI lane): the card asks, Carry on
    // plays the rest of the turn.
    await page.evaluate(() => localStorage.setItem('ww2-film', 'off'));
    await page.evaluate(() => {
      const w = window.__ww2, g = w.ui.game, u = g.units.find((x) => x.onMap && x.side === 'german' && !w.ui.world.rules.unitTypes[x.type].hq);
      w.ui.cmd.before = { turn: g.turn, steps: { german: 0, allied: 0 }, owners: { ...g.owners }, total: 0 };
      w.ui.cmd.snap = { side: 'allied', turn: g.turn, total: 0, rows: [], owners: { ...g.owners }, units: [] };
      w.ui.cmd.pause = { crisis: { kind: 'river', opId: g.ops[0].id, hex: u.hex, unitId: u.id, attackers: [], reserve: [{ id: u.id, hex: u.hex }], text: `${u.name} is stopped by the Meuse: there is no bridge.`, at: 0, n: 0, turn: g.turn }, first: { moves: [], attacks: [], logFrom: g.log.length, actions: [], pauses: [], paused: true } };
      w.render();
    });
    await page.waitForTimeout(300);
    if (!(await page.locator('.cmd-pause [data-action="cmd-commit"]').count()) || !(await page.locator('.cmd-pause [data-action="cmd-carry"]').count())) { errors.push('commander: the crisis pause card has no Carry on and Throw in the reserve'); return; }
    await page.click('.cmd-pause [data-action="cmd-carry"]');
    if (!(await waitDebrief(page, true))) errors.push('commander: Carry on at the pause does not play the turn on to the debrief');
    else if (await page.locator('.cmd-pause').count()) errors.push('commander: the pause card stays after Carry on');
  }],
  ['07-hands-on', async (page) => {
    await page.click('[data-action="cmd-plan"]', { timeout: 5000 });
    for (let k = 0; k < 3; k++) { const c = page.locator('[data-action="card-pick"]').first(); if (!(await c.count())) break; await c.click(); await page.waitForTimeout(800); }
    await page.locator('.cmd-bar [data-action="cmd-hands-on"]').click({ timeout: 5000 }).catch(async () => { await page.click('.cmd-bar [data-action="more"]'); await page.click('[data-action="cmd-hands-on"]'); });
    await page.waitForTimeout(300);
    if (await page.locator('.cmd-bar').count()) errors.push('commander: Hands-on keeps the plan bar');
    if (!(await page.locator('.actionbar [data-action="next"]').count())) errors.push('commander: Hands-on gives no Next button for unit-by-unit play');
  }],
]);
// Commander play's front door (Round 11.27, Rob couldn't find it): the start screen card sets up the France
// campaign as Germany with Command the front; the Menu entry opens that setup over a game in progress (Back to my
// game keeps it); and an open tab learns of a newer build (Reload, Later).
await session('front-door', desktop, [
  ['01-card', async (page) => {
    const card = page.locator('.start [data-action="pick-commander"]');
    if (!(await card.count())) { errors.push('front-door: no "command the front" card on the start screen'); return; }
    await card.click();
    await page.waitForTimeout(200);
    if (!(await page.locator('.scn.on[data-scn="france-1940"]').count())) errors.push('front-door: the card does not pick the France campaign');
    if (!(await page.locator('[data-action="pick-side"][data-side="german"].on').count())) errors.push('front-door: the card does not pick Germany');
    if (!(await page.locator('[data-action="pick-command"][data-command="on"].on').count())) errors.push('front-door: the card does not pick Command the front');
    await page.click('[data-action="begin"]', { timeout: 5000 });
    await page.waitForTimeout(800);
    if (!(await page.locator('.cmd-bar [data-action="cmd-go"]').count())) errors.push('front-door: starting from the card does not open the commander plan (no Go)');
    await page.click('[data-action="menu"]');
    if (await page.locator('.menu [data-action="menu-commander"]').count()) errors.push('front-door: the Menu offers command the front during a commander game');
    await page.click('[data-action="menu"]');
  }],
  ['02-menu', async (page) => {
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('ww2-film', 'off'); });
    await page.reload({ waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    await page.click('[data-action="menu"]');
    const item = page.locator('.menu [data-action="menu-commander"]');
    if (!(await item.count())) { errors.push('front-door: no "command the front" entry in the Menu'); return; }
    await item.click();
    await page.waitForTimeout(200);
    if (!(await page.locator('.start [data-action="pick-command"][data-command="on"].on').count())) errors.push('front-door: the Menu entry does not open the setup with Command the front picked');
    const back = page.locator('.start [data-action="close-overlay"]');
    if (!(await back.count())) { errors.push('front-door: no Back to my game over a game in progress'); return; }
    await back.click();
    await page.waitForTimeout(200);
    if (await page.locator('.start').count()) errors.push('front-door: Back to my game leaves the start screen open');
  }],
  // Round 11.29: the setup offers the staff's plans (1940 first, then Gelb I and Two thrusts); a foot-soldier reserve gets a tip.
  ['03-plans', async (page) => {
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('ww2-film', 'off'); });
    await page.reload({ waitUntil: 'networkidle' });
    await page.click('.start [data-action="pick-commander"]');
    const plans = page.locator('[data-action="pick-cmdplan"]');
    if ((await plans.count()) < 3) { errors.push(`front-door: the commander setup offers ${await plans.count()} plans, expected all three German plans`); return; }
    if (!/1940/.test(await plans.first().innerText())) errors.push('front-door: the 1940 plan is not offered first');
    const two = page.locator('[data-action="pick-cmdplan"]', { hasText: 'Two thrusts' });
    if (!(await two.count())) { errors.push('front-door: Two thrusts is not offered'); return; }
    await two.click();
    await page.click('[data-action="begin"]', { timeout: 5000 });
    await page.waitForTimeout(800);
    if (!/Two thrusts/.test(await page.locator('.cmd-bar').innerText().catch(() => ''))) errors.push('front-door: starting on Two thrusts does not say so on the plan bar');
    const arrows = await page.locator('svg.map .op-arrow').count();
    if (arrows < 3) errors.push(`front-door: Two thrusts shows ${arrows} operation arrows, expected at least 3`);
    // An army of foot soldiers held back as the reserve: the card says what it can answer.
    const opened = await page.evaluate(() => { const el = document.querySelector('[data-action="cmd-op"][data-op="op-de-12a"], [data-action="cmd-op"][data-op="op-rest"]'); el?.dispatchEvent(new MouseEvent('click', { bubbles: true })); return !!el; });
    if (!opened) { errors.push('front-door: no operation to open on the plan'); return; }
    await page.waitForTimeout(200);
    const res = page.locator('.cmd-card [data-action="cmd-reserve"]');
    if (!(await res.count())) { errors.push('front-door: the operation card has no Hold back as reserve'); return; }
    await res.click();
    await page.waitForTimeout(200);
    if (!(await page.locator('.cmd-card .cc-res-tip').count())) errors.push('front-door: a reserve card says nothing about what the reserve can answer');
  }],
  ['04-new-build', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    // A game in progress, to see it come back after Reload.
    if (!(await page.locator('[data-action="menu"]').count())) { await startBattle('sedan-1940', 'german')(page); await pickPlan(page); }
    if (await page.evaluate(() => window.__ww2.checkForUpdate(true))) errors.push('front-door: the same build is reported as a newer version');
    await page.route('**/index.html?check=*', (r) => r.fulfill({ contentType: 'text/html', body: '<script type="module" src="./assets/index-N3wBu1ld.js"></script>' }));
    if (!(await page.evaluate(() => window.__ww2.checkForUpdate(true)))) errors.push('front-door: a newer build is not noticed');
    await page.evaluate(() => window.__ww2.render());
    if (!(await page.locator('.new-build [data-action="reload-build"]').count())) { errors.push('front-door: no Reload notice for a newer build'); return; }
    // Reload: the page loads again and the game in progress comes back.
    await Promise.all([page.waitForEvent('load', { timeout: 8000 }), page.click('.new-build [data-action="reload-build"]')]);
    await page.waitForTimeout(500);
    if (!(await page.locator('[data-action="menu"]').count())) errors.push('front-door: after Reload the game in progress does not come back');
    // Later: the notice goes for this visit.
    await page.evaluate(async () => { await window.__ww2.checkForUpdate(true); window.__ww2.render(); });
    if (!(await page.locator('.new-build').count())) { errors.push('front-door: no Reload notice after reloading (route still serves a newer build)'); return; }
    await page.click('.new-build [data-action="later-build"]');
    await page.waitForTimeout(200);
    if (await page.locator('.new-build').count()) errors.push('front-door: Later does not hide the notice');
    await page.unroute('**/index.html?check=*');
  }],
]);
// "They'll strike back" (Round 11.26): a city taken this turn that the seen enemy can attack next turn gets a line by
// it, until a second unit stands beside the one in it.
await session('strikeback', desktop, [
  ['01-warn', async (page) => {
    await page.goto(`${url}?debug`, { waitUntil: 'networkidle' });
    await startBattle('sedan-1940', 'german')(page);
    await pickPlan(page);
    const r = await page.evaluate(() => {
      const w = window.__ww2, g = w.ui.game, rules = w.ui.world.rules;
      const q = (h) => { const x = h[0] - (h[1] - (h[1] & 1)) / 2; return [x, h[1], -x - h[1]]; };
      const d = (a, b) => { const [a1, a2, a3] = q(a), [b1, b2, b3] = q(b); return Math.max(Math.abs(a1 - b1), Math.abs(a2 - b2), Math.abs(a3 - b3)); };
      const at = (h) => g.units.find((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1]);
      const fighting = (s) => g.units.filter((u) => u.onMap && u.side === s && !rules.unitTypes[u.type].hq && rules.unitTypes[u.type].attackPerStep > 0);
      // An Allied city with another Allied unit within 2 of it: its own garrison is beaten (taken off the map), a
      // German unit moves in, and no other German fighting unit stands beside it.
      const p = w.ui.world.scenario.places.find((x) => x.hex && g.owners[`${x.hex[0]},${x.hex[1]}`] === 'allied'
        && fighting('allied').some((a) => d(a.hex, x.hex) <= 2 && d(a.hex, x.hex) > 0));
      if (!p) return null;
      const held = at(p.hex);
      if (held) held.onMap = false;
      const [a, b] = fighting('german').filter((u) => d(u.hex, p.hex) > 1);
      for (const u of fighting('german')) if (u !== a && u !== b && d(u.hex, p.hex) <= 1) u.onMap = false;
      g.phase = 'move';
      a.hex = [...p.hex]; g.owners[`${p.hex[0]},${p.hex[1]}`] = 'german';
      w.ui.centerOn = p.hex; w.render();
      return { name: p.name, hex: p.hex, b: b.id, support: rules.combat.supportShift ?? 0 };
    });
    if (!r) { errors.push('strikeback: no Allied city to test with'); return; }
    await page.waitForTimeout(300);
    const tag = await page.locator('svg.map .sb-tag').count();
    if (!tag) errors.push(`strikeback: taking ${r.name} with the enemy in reach shows no warning by the city`);
    // With the support rule on (rules.combat.supportShift), the line says what a second unit is worth.
    else if (r.support && !/harder to shift/.test(await page.locator('svg.map .sb-tag').first().textContent())) errors.push('strikeback: the warning does not say a second unit makes the city harder to shift');
    // A second unit beside it: the line goes.
    await page.evaluate((r) => {
      const w = window.__ww2, g = w.ui.game, [c, row] = r.hex;
      const odd = row & 1, ds = odd ? [[1, 0], [-1, 0], [0, -1], [1, -1], [0, 1], [1, 1]] : [[1, 0], [-1, 0], [-1, -1], [0, -1], [-1, 1], [0, 1]];
      const free = ds.map(([dc, dr]) => [c + dc, row + dr]).find((h) => !g.units.some((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1]));
      g.units.find((u) => u.id === r.b).hex = free; w.render();
    }, r);
    await page.waitForTimeout(300);
    if (await page.locator('svg.map .sb-tag').count()) errors.push('strikeback: the warning stays after a second unit moves beside the city');
  }],
]);
await browser.close();
console.log(`screenshots saved to ${out}`);
// The word-budget table: on the run's summary page when run in GitHub Actions, and in words.md beside the shots.
const rows = [...words].sort((a, b) => a[0].localeCompare(b[0])).map(([panel, w]) => `| ${panel} | ${w.max} | ${w.budget} | ${w.max > w.budget ? '⚠ over' : 'ok'} | ${w.where} |`);
const table = ['### Words on screen per panel (most seen)', '', '| Panel | Words | Budget | | Screenshot |', '|---|---|---|---|---|', ...rows, ''].join('\n');
writeFileSync(join(out, 'words.md'), table);
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
for (const [panel, w] of words) if (w.max > w.budget) console.log(`::warning title=Word budget::${panel} shows ${w.max} words (budget ${w.budget}) in ${w.where}`);
if (failed.length) console.log(`steps that could not run:\n  ${failed.join('\n  ')}`);
if (errors.length) console.log(`page errors:\n  ${errors.join('\n  ')}`);
// Page errors are real bugs: fail the job so they show on the PR.
process.exit(errors.length ? 1 : 0);
