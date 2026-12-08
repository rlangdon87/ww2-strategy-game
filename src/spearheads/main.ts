// Spearheads on the clock: the page. A tilted table map with standing pieces; drag a tank group to move it.
import './style.css';
import figDeArmor from '../../assets/spearheads/fig-de-armor.svg?url';
import figDeInf from '../../assets/spearheads/fig-de-infantry.svg?url';
import figFrArmor from '../../assets/spearheads/fig-fr-armor.svg?url';
import figFrInf from '../../assets/spearheads/fig-fr-infantry.svg?url';
import figUkInf from '../../assets/spearheads/fig-uk-infantry.svg?url';
import {
  MAP_W, MAP_H, N, Cell, land, center, hexPoints, neighbours, dist, SEA, ENGLAND, BORDER, RIVERS, FOREST, CITIES, cellAt,
} from './map';
import {
  State, Group, Army, Plan, Ev, newGame, planMove, doMove, reachable, digIn, setAir, passDay, whoNext, alliedTurn,
  endDay, rings, safeDist, wall, safeAt, alive, total, linkedCities, supplied, DAY_HOURS, DIG_HOURS, POINTS, placeName,
} from './model';
import { BATTLES } from './battles';

const TILT = 38;
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const pts = (p: [number, number][]) => p.map(([x, y]) => `${x},${y}`).join(' ');
const xy = (k: Cell) => center(k);

interface UI {
  s: State; sel: Group | null; plan: Plan | null; confirm: Plan | null; tip: number; busy: boolean;
  feed: Ev[]; night: Ev[] | null; flash: Cell | null; dragging: boolean; hoverCell: Cell | null;
}
let ui: UI;

// ---------- page skeleton ----------
function skeleton() {
  document.body.innerHTML = `
  <div class="stage" id="stage">
    <div class="plane" id="plane">
      <svg id="map" viewBox="0 0 ${MAP_W} ${MAP_H}">${baseMap()}<g id="cells">${cellPolys()}</g><g id="layer"></g></svg>
      <div id="pieces"></div>
    </div>
  </div>
  <header class="top">
    <div class="title"><b id="btitle"></b><span id="bday" class="muted"></span></div>
    <div class="vbar" id="vbar"></div>
    <div class="menu"><button data-act="battles">Battles</button><button data-act="restart">Restart</button><a href="./" class="back">Main game</a></div>
  </header>
  <aside class="left">
    <div class="tip" id="tip"></div>
    <div class="feed" id="feed"></div>
  </aside>
  <aside class="card" id="card"></aside>
  <footer class="bottom">
    <div class="clock" id="clock"></div>
    <div class="groups" id="groups"></div>
  </footer>
  <div class="modal" id="modal"></div>`;
  fit();
  window.addEventListener('resize', fit);
  document.body.addEventListener('click', onClick);
  const map = $('#map');
  map.addEventListener('pointermove', onHover);
  map.addEventListener('pointerleave', () => { if (!ui.dragging && !ui.confirm) { ui.plan = null; ui.hoverCell = null; renderLayer(); renderCard(); } });
  $('#pieces').addEventListener('pointerdown', onPieceDown);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { ui.sel = null; ui.plan = null; ui.confirm = null; render(); } });
}

function fit() {
  const W = window.innerWidth, H = window.innerHeight;
  const k = Math.min(W / (MAP_W * 0.92), (H - 150) / (MAP_H * 0.86));
  $('#plane').style.transform = `translate(-50%, -50%) scale(${k.toFixed(3)}) rotateX(${TILT}deg)`;
}

function baseMap(): string {
  const city = CITIES.map((c) => `<g class="city" data-city="${esc(c.name)}"><circle cx="${c.x}" cy="${c.y}" r="${c.big ? 7 : 5}"/><text x="${c.x}" y="${c.y - 11}">${esc(c.name)}</text></g>`).join('');
  return `
  <defs>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="9" height="9" fill="rgba(245,197,66,.08)"/><line x1="0" y1="0" x2="0" y2="9" stroke="rgba(214,160,30,.45)" stroke-width="2"/></pattern>
    <radialGradient id="vig" cx="50%" cy="50%" r="70%"><stop offset="60%" stop-color="rgba(0,0,0,0)"/><stop offset="100%" stop-color="rgba(0,0,0,.25)"/></radialGradient>
  </defs>
  <rect x="-400" y="-300" width="2240" height="1500" fill="#ece3cc"/>
  <polygon points="${pts(SEA)}" fill="#b6d0dc"/>
  <polygon points="${pts(ENGLAND)}" fill="#d9d2bf"/>
  <polygon points="${pts([...BORDER, [1840, 1000], [1840, -100]])}" fill="rgba(110,110,100,.13)"/>
  <polyline points="${pts(BORDER)}" fill="none" stroke="#8a7f6a" stroke-width="2.5" stroke-dasharray="10 6"/>
  <polygon points="${pts(FOREST)}" fill="#cbd9b2"/>
  <text x="815" y="510" class="region">Ardennes</text>
  <text x="1080" y="420" class="region">GERMANY</text>
  <text x="560" y="130" class="region sm">BELGIUM</text>
  <text x="420" y="860" class="region">FRANCE</text>
  <text x="60" y="380" class="region sea">The Channel</text>
  ${RIVERS.map((r) => `<polyline points="${pts(r)}" class="river"/>`).join('')}
  <g id="cities">${city}</g>`;
}

function cellPolys(): string {
  let out = '';
  for (let k = 0; k < N; k++) if (land[k]) out += `<polygon data-k="${k}" points="${hexPoints(k)}"/>`;
  return out;
}

// ---------- start ----------
function start(id: string) {
  const b = BATTLES.find((x) => x.id === id) ?? BATTLES[0];
  ui = { s: newGame(b, Math.floor(Math.random() * 1e9)), sel: null, plan: null, confirm: null, tip: 0, busy: false, feed: [], night: null, flash: null, dragging: false, hoverCell: null };
  localStorage.setItem('spear.last', b.id);
  $('#modal').className = 'modal';
  render();
}

function battlesModal() {
  const done = JSON.parse(localStorage.getItem('spear.best') ?? '{}') as Record<string, number>;
  $('#modal').className = 'modal on';
  $('#modal').innerHTML = `<div class="box wide">
    <h2>Spearheads on the clock <span class="proto">prototype</span></h2>
    <p class="muted">Drag tank groups. Every move leaves a supply trail the enemy can't cross. Both sides spend hours from the same day: whoever has used fewer hours moves next.</p>
    <div class="blist">${BATTLES.map((b) => `<button class="bpick" data-act="start" data-id="${b.id}"><b>${esc(b.title)}</b><span>${esc(b.blurb)}</span><i>${b.days} day${b.days > 1 ? 's' : ''} · win ${b.marks[0]}${done[b.id] !== undefined ? ` · your best ${done[b.id]}` : ''}</i></button>`).join('')}</div>
  </div>`;
}

// ---------- render ----------
function render() {
  const s = ui.s;
  $('#btitle').textContent = s.battle.title;
  $('#bday').textContent = ` · Day ${s.day} of ${s.days}`;
  renderPieces(); renderLayer(); renderVbar(); renderClock(); renderGroups(); renderTip(); renderFeed(); renderCard(); renderCities();
  $('#stage').classList.toggle('focus', !!ui.sel);
  if (ui.night) nightModal();
  else if (s.over) endModal();
}

function renderCities() {
  const linked = new Set(linkedCities(ui.s));
  document.querySelectorAll<SVGGElement>('#cities .city').forEach((g) => {
    const n = g.dataset.city!;
    g.classList.toggle('mine', ui.s.held.has(n) && !ui.s.startHeld.has(n));
    g.classList.toggle('linked', linked.has(n));
    g.classList.toggle('start', ui.s.startHeld.has(n));
  });
}

function piece(x: number, y: number, img: string, cls: string, label: string, badge: string, attrs = ''): string {
  return `<div class="piece ${cls}" style="left:${x}px;top:${y}px" ${attrs}><div class="stand"><img src="${img}" alt=""><div class="plate">${badge ? `<b>${badge}</b>` : ''}${esc(label)}</div></div></div>`;
}

function renderPieces() {
  const s = ui.s;
  let h = '';
  for (const g of s.groups) {
    const [x, y] = xy(g.cell);
    const cls = ['de', g.spent ? 'spent' : '', ui.sel === g ? 'sel' : '', !supplied(g) ? 'cut' : ''].join(' ');
    h += piece(x, y, figDeArmor, cls, g.name + (g.spent ? ' · spent today' : ''), String(g.str), `data-g="${g.id}"`);
    // Foot soldiers at the front of the safe part of the trail.
    const fi = Math.min(g.foot, g.trail.length) - 1;
    if (fi > 0 && g.trail[fi] !== g.cell) { const [fx, fy] = xy(g.trail[fi]); h += piece(fx, fy, figDeInf, 'de foot', '', ''); }
  }
  for (const a of alive(s)) {
    const [x, y] = xy(a.cell);
    const img = a.nat === 'uk' ? figUkInf : a.nat === 'be' ? figFrInf : figFrInf;
    const tgt = ui.plan?.target === a || ui.confirm?.target === a;
    h += piece(x, y, img, `al ${a.broken ? 'broken' : ''} ${tgt ? 'tgt' : ''}`, a.name + (a.broken ? ' · broken' : ''), String(a.broken ? 1 : a.str), `data-a="${a.id}"`);
  }
  for (const r of s.reserves) if (r.seen && r.str > 0) {
    const [x, y] = xy(r.cell);
    h += piece(x, y, figFrArmor, 'al reserve', `${r.name} · seen`, String(r.str));
  }
  $('#pieces').innerHTML = h;
}

function trailPath(g: Group, from: number, to: number): string {
  return g.trail.slice(from, to + 1).map((k, i) => `${i ? 'L' : 'M'}${xy(k).join(' ')}`).join(' ');
}

function renderLayer() {
  const s = ui.s;
  let h = '';
  const w = wall(s), d = safeDist(s, w);
  // Rings first (under everything).
  for (const r of rings(s)) {
    for (const c of r.cells) h += `<polygon points="${hexPoints(c)}" fill="url(#hatch)" class="ringcell"/>`;
    const a = r.armies[0];
    if (a) {
      const [x, y] = xy(a.cell);
      h += label(x, y + 40, `Trapped: ${r.armies.length} ${r.armies.length > 1 ? 'armies' : 'army'}${r.coastal && !s.battle.noSea ? ' · can escape by sea' : ''}`, 'gold');
    }
  }
  // Focus: fade the map, light up the reach.
  if (ui.sel && !s.over) {
    h += `<rect x="-400" y="-300" width="2240" height="1500" class="fog"/>`;
    for (const k of reachable(s, ui.sel)) h += `<polygon points="${hexPoints(k, 1)}" class="reach"/>`;
  }
  // Trails.
  for (const g of s.groups) {
    if (g.trail.length < 2) continue;
    const dim = ui.sel && ui.sel !== g ? ' dim' : '';
    // Safe part solid, stretched part dashed.
    let i = 0;
    while (i < g.trail.length - 1) {
      const safe = safeAt(g, i + 1);
      let j = i + 1;
      while (j < g.trail.length - 1 && safeAt(g, j + 1) === safe) j++;
      h += `<path d="${trailPath(g, i, j)}" class="trail ${safe ? 'safe' : 'stretched'}${dim}" filter="url(#glow)"/>`;
      i = j;
    }
    if (g.cut !== null) {
      const [x, y] = xy(g.trail[g.cut]);
      h += `<g class="cutmark"><circle cx="${x}" cy="${y}" r="14"/><path d="M${x - 7} ${y - 7} l14 14 M${x + 7} ${y - 7} l-14 14"/></g>`;
      if (!ui.sel || ui.sel === g) h += label(x, y + 30, 'Cut: dig in to re-open', 'red');
    }
  }
  // Your weak spot: the stretched trail cell nearest an Allied army.
  if (!ui.sel && s.battle.alliesActive !== false) {
    let best: { k: Cell; d: number } | null = null;
    for (const g of s.groups) {
      if (g.cut !== null) continue;
      g.trail.forEach((k, i) => {
        if (safeAt(g, i) || k === g.cell) return;
        for (const a of alive(s)) { if (a.broken) continue; const dd = dist(a.cell, k); if (dd <= 3 && (!best || dd < best.d)) best = { k, d: dd }; }
      });
    }
    if (best) {
      const [x, y] = xy((best as { k: Cell }).k);
      h += `<circle cx="${x}" cy="${y}" r="16" class="weak"/>` + label(x, y - 26, 'YOUR weak spot', 'red');
    }
  }
  // Broken armies: retreat arrow and "cut their way out here".
  for (const a of alive(s)) {
    if (!a.broken) continue;
    if (a.brokeFrom !== null && a.brokeFrom !== a.cell) {
      const [x1, y1] = xy(a.brokeFrom), [x2, y2] = xy(a.cell);
      h += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="retreat"/>`;
    }
    if (d[a.cell] !== Infinity) {
      const behind = neighbours(a.cell).filter((n) => land[n] && !w[n] && d[n] < d[a.cell]);
      for (const n of behind) h += `<polygon points="${hexPoints(n, 2)}" class="behind" filter="url(#glow)"/>`;
      const showLabel = !ui.sel || reachable(s, ui.sel).some((k) => behind.includes(k));
      if (behind.length && showLabel) { const [x, y] = xy(behind[0]); h += label(x, y + 30, 'Cut their way out here: +4', 'gold'); }
    }
  }
  // Move preview.
  const p = ui.confirm ?? ui.plan;
  if (p) {
    const path = p.path.map((k, i) => `${i ? 'L' : 'M'}${xy(k).join(' ')}`).join(' ');
    h += `<path d="${path}" class="preview${p.target ? ' attack' : ''}"/>`;
    const [x, y] = xy(p.path[p.path.length - 1]);
    const tight = DAY_HOURS - s.hours.de - p.hours;
    h += label(x, y - 34, `${p.hours} h${p.rivers ? ' · river' : ''}${tight < 0 ? ' · not enough hours' : ''}`, p.target ? 'red' : 'white');
  }
  if (ui.flash !== null) { const [x, y] = xy(ui.flash); h += `<circle cx="${x}" cy="${y}" r="24" class="flash"/>`; }
  $('#layer').innerHTML = h;
}

function label(x: number, y: number, text: string, tone: string): string {
  const w = text.length * 7.4 + 18;
  return `<g class="lbl ${tone}"><rect x="${x - w / 2}" y="${y - 13}" width="${w}" height="24" rx="7"/><text x="${x}" y="${y + 4}">${esc(text)}</text></g>`;
}

function renderVbar() {
  const s = ui.s, t = total(s), [win, big] = s.battle.marks;
  const max = Math.max(big * 1.15, t.all + t.trapped + 2);
  const seg = (v: number, cls: string, tip: string) => v > 0 ? `<i class="${cls}" style="width:${(v / max) * 100}%" title="${esc(tip)}"></i>` : '';
  const why = (kinds: string[]) => s.log.filter((e) => kinds.includes(e.kind) && /\+\d/.test(e.text)).map((e) => e.text).join('\n') || 'nothing yet';
  const cities = linkedCities(s);
  $('#vbar').innerHTML = `
    <div class="vtrack">
      ${seg(t.rings, 'v-ring', `Rings: ${t.rings}\n${why(['ring'])}`)}
      ${seg(t.surrendered, 'v-sur', `Finished armies: ${t.surrendered}\n${why(['surrender', 'destroyed'])}`)}
      ${seg(t.cities, 'v-city', `Cities your safe trails reach: ${cities.join(', ') || 'none'} (+${POINTS.city} each on the last day)`)}
      ${seg(t.trapped, 'v-trap', `Trapped now, surrendering soon: +${t.trapped}`)}
      <b class="mark" style="left:${(win / max) * 100}%" title="Win">${win}</b>
      <b class="mark big" style="left:${(big / max) * 100}%" title="Big win">${big}</b>
    </div>
    <div class="vkey"><span><i class="v-ring"></i>rings ${t.rings}</span><span><i class="v-sur"></i>finished ${t.surrendered}</span><span><i class="v-city"></i>cities ${t.cities}</span>${t.trapped ? `<span><i class="v-trap"></i>trapped +${t.trapped}</span>` : ''}<span class="tot">${t.all} pts</span></div>`;
}

function renderClock() {
  const s = ui.s, next = whoNext(s);
  const blocks = (used: number, cls: string, extra = 0) => Array.from({ length: DAY_HOURS }, (_, i) => `<i class="${i < used ? cls : i < used + extra ? 'pend' : ''}"></i>`).join('');
  const pend = (ui.confirm ?? ui.plan)?.hours ?? 0;
  $('#clock').innerHTML = `
    <div class="who">Who moves next: <b class="${next === 'de' ? 'me' : 'foe'}">${next === 'de' ? 'You' : next === 'al' ? 'Allies' : 'night'}</b><span class="muted"> · fewer hours used moves next</span></div>
    <div class="row me"><span>You</span><div class="hrs">${blocks(s.hours.de, 'u-me', pend)}</div><em>${Math.min(s.hours.de, DAY_HOURS)} / 16 h</em></div>
    <div class="row foe"><span>Allies</span><div class="hrs">${blocks(s.hours.al, 'u-foe')}</div><em>${Math.min(s.hours.al, DAY_HOURS)} / 16 h</em></div>`;
}

function renderGroups() {
  const s = ui.s, mine = whoNext(s) === 'de' && !ui.busy;
  const gs = s.groups.map((g) => {
    const stretched = g.trail.some((_, i) => !safeAt(g, i));
    const canDig = mine && (stretched || g.cut !== null) && s.hours.de + DIG_HOURS <= DAY_HOURS;
    return `<div class="gcard ${ui.sel === g ? 'on' : ''} ${g.spent ? 'spent' : ''}" data-act="sel" data-g="${g.id}">
      <b>${esc(g.name)} <span class="str">${g.str}</span></b>
      <span class="st">${g.spent ? 'Spent today' : !supplied(g) ? '<em class="red">Out of supply: -2</em>' : stretched ? 'Trail stretched' : 'Trail safe'}</span>
      <button data-act="dig" data-g="${g.id}" ${canDig ? '' : 'disabled'}>Dig in · 3 h</button>
    </div>`;
  }).join('');
  const air = s.air;
  const airTxt = air.mode === 'support' ? (air.used ? 'Air used' : 'Next attack +2') : air.mode === 'delay' ? 'Reserves slowed today' : 'Choose one a day';
  $('#groups').innerHTML = `${gs}
    <div class="gcard air"><b>Air</b><span class="st">${airTxt}</span>
      <div class="two"><button data-act="air" data-m="support" ${!mine || air.mode ? 'disabled' : ''}>Support +2</button><button data-act="air" data-m="delay" ${!mine || air.mode ? 'disabled' : ''}>Slow reserves</button></div></div>
    <button class="endday" data-act="end" ${mine ? '' : 'disabled'}>End my day</button>`;
}

function renderTip() {
  const s = ui.s, tips = s.battle.tips ?? [];
  let text = '', extra = '';
  if (s.over) text = 'Battle over.';
  else if (ui.busy) text = 'The Allies are moving…';
  else if (ui.sel) text = ui.sel.spent ? `${ui.sel.name} is spent for today. Pick another group.` : `Drag ${ui.sel.name} or click a lit cell. Lit = reachable today. Click an enemy to see the odds.`;
  else if (ui.tip < tips.length) { text = tips[ui.tip]; extra = `<button data-act="tip">${ui.tip < tips.length - 1 ? 'Next tip' : 'Got it'}</button><span class="muted"> ${ui.tip + 1}/${tips.length}</span>`; }
  else text = 'Pick a tank group: click it or drag it.';
  $('#tip').innerHTML = `<p>${esc(text)}</p>${extra}`;
}

function renderFeed() {
  const items = ui.feed.slice(-5).reverse();
  $('#feed').innerHTML = items.length ? `<h4>What just happened</h4>${items.map((e) => `<p class="ev ${e.side} k-${e.kind}" ${e.cell !== undefined ? `data-cell="${e.cell}"` : ''}>${esc(e.text)}</p>`).join('')}` : '';
}

function renderCard() {
  const p = ui.confirm ?? ui.plan, el = $('#card');
  if (!p || !p.target || !p.odds) { el.className = 'card'; el.innerHTML = ''; return; }
  const o = p.odds, a = p.target;
  const res = o.result === 'win' ? '<b class="ok">You win for sure</b>' : o.result === 'lose' ? '<b class="bad">You lose: you are thrown back and lose 1</b>' : '<b class="maybe">Depends on their reserves</b>';
  const what = a.broken
    ? (p.finish === 'surrender' ? `Finish from behind: it <b>surrenders</b> (+${POINTS.surrender}) and ${a.guard ?? 'its ground'} falls.` : `Finish from the front: it is <b>destroyed</b> (+${POINTS.destroyed}). From behind it would surrender (+${POINTS.surrender}).`)
    : `Win: it <b>breaks</b> and falls back. Hit it again today with another group to finish it. ${p.group.name} is spent for the day.`;
  el.className = 'card on';
  el.innerHTML = `<h4>${a.broken ? 'Finish' : 'Attack'}: ${esc(p.group.name)} vs ${esc(a.name)}</h4>
    <div class="tug"><span class="me">You ${o.you}</span><span class="vs">vs</span><span class="foe">Them ${o.them}${o.themMax > o.them ? ` to ${o.themMax}` : ''}</span></div>
    ${o.reserves.length ? `<p class="muted">${o.reserves.length} reserve${o.reserves.length > 1 ? 's' : ''} nearby may join (only if that would hold you).</p>` : '<p class="muted">No reserves can reach this fight.</p>'}
    <p>${res}</p><p>${what}</p>
    <p class="muted">${p.hours} h${p.rivers ? ' (includes a river crossing)' : ''}${ui.s.air.mode === 'support' && !ui.s.air.used ? ' · air support +2 included' : ''}${!supplied(p.group) ? ' · out of supply −2 included' : ''}</p>
    ${ui.confirm ? `<div class="two"><button class="go" data-act="go">${a.broken ? 'Finish it' : 'Attack'}</button><button data-act="cancel">Cancel</button></div>` : '<p class="muted">Click to choose.</p>'}`;
}

function nightModal() {
  const evs = ui.night!;
  $('#modal').className = 'modal on';
  $('#modal').innerHTML = `<div class="box"><h2>Night falls · Day ${ui.s.day - 1} done</h2>
    ${evs.filter((e) => e.kind !== 'day').map((e) => `<p class="ev ${e.side} k-${e.kind}">${esc(e.text)}</p>`).join('') || '<p class="muted">A quiet night.</p>'}
    <p class="muted">Overnight your foot soldiers marched ${4} cells further up each trail, making it safe.</p>
    <button class="go" data-act="dawn">Day ${ui.s.day}</button></div>`;
}

function endModal() {
  const s = ui.s, t = total(s), [win, big] = s.battle.marks;
  const best = JSON.parse(localStorage.getItem('spear.best') ?? '{}') as Record<string, number>;
  if (best[s.battle.id] === undefined || t.all > best[s.battle.id]) { best[s.battle.id] = t.all; localStorage.setItem('spear.best', JSON.stringify(best)); }
  const idx = BATTLES.findIndex((b) => b.id === s.battle.id), next = BATTLES[idx + 1];
  const verdict = t.all >= big ? 'Big win' : t.all >= win ? 'Win' : 'Not enough';
  const why = s.log.filter((e) => e.kind === 'reserve').map((e) => e.text);
  $('#modal').className = 'modal on';
  $('#modal').innerHTML = `<div class="box"><h2>${verdict}: ${t.all} points</h2>
    <p class="muted">Win ${win} · Big win ${big}</p>
    <div class="vkey big"><span><i class="v-ring"></i>Rings ${t.rings}</span><span><i class="v-sur"></i>Finished armies ${t.surrendered}</span><span><i class="v-city"></i>Linked cities ${t.cities}</span></div>
    ${why.length ? `<h4>Where their reserves went, and why</h4>${why.map((w) => `<p>${esc(w)}</p>`).join('')}` : ''}
    <div class="two">${next ? `<button class="go" data-act="start" data-id="${next.id}">Next: ${esc(next.title)}</button>` : ''}<button data-act="restart">Play again</button><button data-act="battles">All battles</button></div></div>`;
}

// ---------- input ----------
function cellFromPoint(x: number, y: number): Cell | null {
  const el = document.elementFromPoint(x, y) as Element | null;
  const pc = el?.closest?.('.piece') as HTMLElement | null;
  if (pc?.dataset.a) { const a = ui.s.armies.find((q) => q.id === pc.dataset.a); if (a) return a.cell; }
  if (pc?.dataset.g) { const g = ui.s.groups.find((q) => q.id === pc.dataset.g); if (g) return g.cell; }
  const k = el?.getAttribute?.('data-k');
  return k ? Number(k) : null;
}

function onHover(e: PointerEvent) {
  if (!ui.sel || ui.confirm || ui.busy || whoNext(ui.s) !== 'de') return;
  const k = cellFromPoint(e.clientX, e.clientY);
  if (k === ui.hoverCell) return;
  ui.hoverCell = k;
  ui.plan = k === null ? null : planMove(ui.s, ui.sel, k);
  renderLayer(); renderCard(); renderClock(); renderPieces();
}

function onPieceDown(e: PointerEvent) {
  const el = (e.target as HTMLElement).closest('.piece') as HTMLElement | null;
  if (!el) return;
  if (el.dataset.g) {
    const g = ui.s.groups.find((x) => x.id === el.dataset.g)!;
    if (ui.busy || whoNext(ui.s) !== 'de') return;
    e.preventDefault();
    ui.sel = g; ui.confirm = null; ui.plan = null;
    render();
    if (g.spent) return;
    ui.dragging = true;
    document.body.classList.add('dragging');
    const move = (ev: PointerEvent) => onHover(ev);
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      ui.dragging = false; document.body.classList.remove('dragging');
      const k = cellFromPoint(ev.clientX, ev.clientY);
      const p = k !== null && k !== g.cell ? planMove(ui.s, g, k) : null;
      if (p) choose(p);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  } else if (el.dataset.a && ui.sel && !ui.busy) {
    const a = ui.s.armies.find((x) => x.id === el.dataset.a)!;
    const p = planMove(ui.s, ui.sel, a.cell);
    if (p) choose(p);
  }
}

function choose(p: Plan) {
  if (ui.s.hours.de + p.hours > DAY_HOURS) { toast('Not enough hours left today for that move.'); return; }
  if (p.target) { ui.confirm = p; ui.plan = null; render(); return; }
  commit(p);
}

function commit(p: Plan) {
  const evs = doMove(ui.s, p);
  ui.feed.push(...evs);
  ui.confirm = null; ui.plan = null; ui.hoverCell = null;
  if (p.group.spent) ui.sel = null;
  flashAt(evs[evs.length - 1]?.cell ?? null);
  render();
  alliesGo();
}

function flashAt(k: Cell | null | undefined) {
  ui.flash = k ?? null;
  setTimeout(() => { ui.flash = null; renderLayer(); }, 900);
}

/** Play the Allies' moves one at a time so you can see each. */
function alliesGo() {
  const s = ui.s;
  if (s.over) { render(); return; }
  if (whoNext(s) === 'al') {
    ui.busy = true; ui.sel = null;
    render();
    setTimeout(() => {
      const before = s.log.length;
      const act = alliedTurn(s);
      const evs = s.log.slice(before);
      ui.feed.push(...evs);
      if (act.kind === 'reserve') ui.feed.push({ kind: 'reserve', text: 'Allied reserves shifted somewhere you can\'t see.', side: 'al', day: s.day });
      flashAt(evs[evs.length - 1]?.cell);
      render();
      alliesGo();
    }, 650);
    return;
  }
  ui.busy = false;
  if (whoNext(s) === null) {
    const evs = endDay(s);
    ui.feed.push(...evs);
    ui.sel = null;
    if (!s.over) ui.night = evs;
  }
  render();
}

function toast(t: string) {
  ui.feed.push({ kind: 'move', text: t, side: 'both', day: ui.s.day });
  renderFeed();
}

function onClick(e: MouseEvent) {
  const t = e.target as HTMLElement;
  const b = t.closest('[data-act]') as HTMLElement | null;
  const s = ui?.s;
  if (b) {
    const act = b.dataset.act!;
    if (act === 'start') return start(b.dataset.id!);
    if (act === 'battles') return battlesModal();
    if (act === 'restart') return start(s.battle.id);
    if (act === 'tip') { ui.tip++; return renderTip(); }
    if (act === 'dawn') { ui.night = null; $('#modal').className = 'modal'; return render(); }
    if (act === 'cancel') { ui.confirm = null; return render(); }
    if (act === 'go' && ui.confirm) return commit(ui.confirm);
    if (ui.busy || whoNext(s) !== 'de') return;
    if (act === 'sel') {
      if ((t as HTMLElement).tagName === 'BUTTON') return;
      const g = s.groups.find((x) => x.id === b.dataset.g)!;
      ui.sel = ui.sel === g ? null : g; ui.plan = null; ui.confirm = null; return render();
    }
    if (act === 'dig') { const g = s.groups.find((x) => x.id === b.dataset.g)!; if (digIn(s, g)) { ui.feed.push(s.log[s.log.length - 1]); flashAt(g.cell); render(); alliesGo(); } return; }
    if (act === 'air') { setAir(s, b.dataset.m as 'support' | 'delay'); ui.feed.push(s.log[s.log.length - 1]); return render(); }
    if (act === 'end') { passDay(s, 'de'); ui.sel = null; render(); return alliesGo(); }
    return;
  }
  // Click on the map with a group selected: move there (or open the attack card).
  if (t.closest('#map') && ui.sel && !ui.confirm && !ui.busy) {
    const k = cellFromPoint(e.clientX, e.clientY);
    if (k === null) return;
    const p = planMove(s, ui.sel, k);
    if (p) choose(p);
    else if (!t.closest('.piece')) { ui.sel = null; ui.plan = null; render(); }
  }
}

// Debug hooks for tests: window.__spear.
declare global { interface Window { __spear: unknown } }
window.__spear = {
  get ui() { return ui; }, start, cellAt, xy, placeName,
  screenOf(k: Cell) {
    const poly = document.querySelector(`#cells polygon[data-k="${k}"]`) as SVGPolygonElement | null;
    const r = poly?.getBoundingClientRect();
    return r ? [r.left + r.width / 2, r.top + r.height / 2] : null;
  },
};

skeleton();
start(new URLSearchParams(location.search).get('battle') ?? localStorage.getItem('spear.last') ?? 'ring');
if (!localStorage.getItem('spear.seen')) { localStorage.setItem('spear.seen', '1'); battlesModal(); }
