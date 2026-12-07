// The guided first battle's coach (spec: /mnt/project-files/designs/first-battle/spec.md, sections 3 to 5).
// The beats are data in the scenario (scenario.guide, written by the tutorial thread): what the coach says,
// what glows, and what moves it on. This file only knows the spot and wait words, so a new tutorial is new
// data, not new code.
// - One rule for moving on: a show-only beat has a button in the bubble; an action beat moves on by itself.
// - Rails: on a rails beat only the spot (plus zoom and the replay controls) takes clicks. A refused click
//   swaps the bubble text for the beat's hint for 2.5 s, with a small shake. Never a silent wiggle.
// - The bubble never covers the button it points at: it sits beside the spot, by where the spot is.
// - Gold ring = "do this". Red stays danger only.
import { score } from '../engine/game';
import type { Hex } from '../engine/hex';
import type { Phase } from '../engine/types';
import { type UI, marks, viewer } from './core';
import { ic } from './glyphs';
import { hasGuidedAllies } from './scenarios';

export interface GuideSpot { ui?: string; id?: string; unit?: string; hex?: [number, number]; place?: string }
export interface GuideBeat {
  id: string; say: string; spot?: GuideSpot; wait: string; rails?: boolean; btn?: string; hint?: string;
  mark?: { bridge?: string }; card?: { art?: string; place?: string; sub?: string }; during?: string; after?: string;
}
export interface GuideState { i: number; flags: Record<string, boolean>; sawReplay?: boolean; off?: boolean; asking?: boolean; hintUntil?: number }

type GuidedScenario = { guided?: boolean; guide?: GuideBeat[] };
const scn = (ui: UI) => (ui.world?.scenario ?? {}) as GuidedScenario;

// The battle is a guided one (trims stay on even after the coach is skipped).
export const isGuided = (ui: UI): boolean => !!scn(ui).guided;
export const guideBeats = (ui: UI): GuideBeat[] | null => scn(ui).guide ?? null;
export const coachOn = (ui: UI): boolean => isGuided(ui) && !!ui.guide && !ui.guide.off && !!guideBeats(ui);
export function beatNow(ui: UI): GuideBeat | null {
  const beats = guideBeats(ui);
  return coachOn(ui) && beats ? beats[ui.guide!.i] ?? null : null;
}

export function startGuide(ui: UI) { ui.guide = { i: 0, flags: {} }; }

const unitOf = (ui: UI, id?: string) => (id ? ui.game?.units.find((u) => u.id === id && u.onMap && u.steps > 0) : undefined);
const placeHex = (ui: UI, name?: string): Hex | undefined => ui.world?.scenario.places.find((p) => p.name === name)?.hex as Hex | undefined;

// The words the runner knows (spec section 3). A beat using any other word is a data mistake (tested).
export const SPOT_WORDS = ['briefing', 'aim', 'next', 'nextUnit', 'attack', 'replay', 'since', 'none', 'order', 'attacker', 'advance', 'hold', 'reserve'];
export const WAIT_WORDS = ['next', 'arm', 'order', 'phase', 'select', 'move', 'plan', 'untick', 'tick', 'attack', 'advance', 'hold', 'turn', 'replay', 'since', 'gameover'];

// Has the beat's action happened?
export function waitMet(ui: UI, b: GuideBeat): boolean {
  const g = ui.game!, st = ui.guide!;
  const [k, a = ''] = b.wait.split(':');
  switch (k) {
    case 'next': return !!st.flags.next;
    case 'arm': return ui.targeting === a;
    case 'order': return (g.playedThisTurn ?? []).includes(a) || (a === 'pontoon' && g.bridgesBuilt.length > 0);
    case 'phase': return g.phase === (a as Phase);
    case 'select': return ui.selected === a;
    case 'move': { const u = unitOf(ui, a); return !!u && (!!u.moved || (u.hexesMoved ?? 0) > 0); }
    case 'plan': return ui.target === a;
    case 'untick': return !!ui.target && !ui.attackers.has(a);
    case 'tick': return !!ui.target && ui.attackers.has(a);
    case 'attack': return !!ui.lastOutcome;
    case 'advance': return !!unitOf(ui, a)?.advanced;
    case 'hold': return !!ui.hold && ui.hold.turn === g.turn && !!ui.hold.at[a];
    case 'turn': return g.turn >= Number(a) && g.side === viewer(g) && !ui.aiQueued;
    case 'replay': return (!!st.sawReplay && !ui.replay) || !!st.flags.sinceOk;
    case 'since': return !!st.flags.sinceOk;
    case 'gameover': return g.gameOver;
  }
  return false;
}

// Called at the start of every render: moves past every beat whose action has happened, then readies the
// screen for the next one (opens the panel it points at, selects the unit a Hold beat is about, centres the map).
export function advanceGuide(ui: UI) {
  if (!coachOn(ui) || !ui.game) return;
  const beats = guideBeats(ui)!, st = ui.guide!;
  let b = beats[st.i];
  if (b?.wait.startsWith('replay') && ui.replay) st.sawReplay = true;
  let moved = false;
  for (let guard = 0; b && guard < 60 && waitMet(ui, b); guard++) {
    st.i++; st.flags = {}; st.sawReplay = false; st.hintUntil = 0; moved = true;
    b = beats[st.i];
  }
  if (!b || ui.aiQueued) return;
  const s = b.spot ?? {};
  if (s.ui === 'order') { ui.dock = 'orders'; ui.panels = true; }
  if (s.ui === 'nextUnit') { ui.panels = true; }
  if (s.ui === 'hold' && s.unit && ui.selected !== s.unit && unitOf(ui, s.unit)) ui.selected = s.unit;
  if (s.ui === 'since') { ui.dock = 'report'; ui.panels = true; }
  if (moved) {
    const h = !s.ui || s.ui === 'reserve' ? (s.hex ?? unitOf(ui, s.unit)?.hex ?? placeHex(ui, s.place)) : s.ui === 'briefing' ? placeHex(ui, b.card?.place) : undefined;
    if (h) ui.centerOn = [...h] as Hex;
  }
}

// ---------- rails ----------
function spotSelectors(ui: UI, b: GuideBeat): string[] {
  const s = b.spot ?? {};
  const hexSel = (h?: Hex | [number, number]) => (h ? [`[data-hex="${h[0]},${h[1]}"]`] : []);
  switch (s.ui) {
    case 'aim': return ['.aim-main'];
    case 'next': return ['[data-action="next"]'];
    case 'nextUnit': return ['[data-action="next-unit"]'];
    case 'attack': return ['[data-action="attack"]'];
    case 'replay': return ['[data-action="replay"]'];
    case 'since': return ['.card.since'];
    case 'order': return [`[data-ini="${s.id}"]`];
    case 'attacker': return [`[data-action="toggle-attacker"][data-unit="${s.unit}"]`];
    case 'advance': return [`[data-action="advance"][data-unit="${s.unit}"]`];
    case 'hold': return [`[data-action="hold"][data-unit="${s.unit}"]`];
    case 'reserve': return hexSel(unitOf(ui, s.unit)?.hex); // the unit's reserve ring: its hex
    case 'briefing': case 'none': return [];
  }
  if (s.unit) return hexSel(unitOf(ui, s.unit)?.hex);
  if (s.hex) return hexSel(s.hex);
  if (s.place) return hexSel(placeHex(ui, s.place));
  return [];
}

// Always allowed: the coach itself, zooming and panning, the replay controls, the result stamp.
const ALWAYS = '.gd-layer, .zoom [data-action="zoom-in"], .zoom [data-action="zoom-out"], [data-action^="replay"], .status';

// A click during a rails beat that isn't on the spot: swallowed, and the bubble shows the hint instead.
// Returns true when the click was refused.
// Returns 'refused' for a swallowed click, 'flag' when the click itself moved the coach on (a tap on the
// Since card) and the screen needs drawing again, otherwise null.
export function guideClick(ui: UI, e: MouseEvent): 'refused' | 'flag' | null {
  const b = beatNow(ui);
  if (!b || !ui.game) return null;
  const el = e.target as Element;
  let res: 'flag' | null = null;
  if (b.wait === 'since:ok' && el.closest('.card.since') && !el.closest('[data-action="replay"]')) { ui.guide!.flags.sinceOk = true; res = 'flag'; }
  if (!b.rails || ui.aiQueued || el.closest(ALWAYS)) return res;
  if (b.wait === 'replay:done' && ui.replay) return res;
  if (spotSelectors(ui, b).some((sel) => { try { return !!el.closest(sel); } catch { return false; } })) return res;
  e.stopPropagation();
  e.preventDefault();
  ui.guide!.hintUntil = Date.now() + 2500;
  placeGuide(ui, true);
  setTimeout(() => { if (ui.guide && (ui.guide.hintUntil ?? 0) <= Date.now()) placeGuide(ui); }, 2600);
  return 'refused';
}

// ---------- drawing ----------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
interface Rect { x: number; y: number; w: number; h: number }

function rectOfSpot(ui: UI, b: GuideBeat): { r: Rect; round: boolean } | null {
  const s = b.spot ?? {};
  if (s.ui === 'briefing' || s.ui === 'none') return null;
  let el: Element | null = null;
  const round = !s.ui || s.ui === 'reserve';
  if (round) {
    const h = s.hex ?? unitOf(ui, s.unit)?.hex ?? placeHex(ui, s.place);
    if (h) el = ui.root.querySelector(`polygon.hex[data-hex="${h[0]},${h[1]}"]`);
  } else {
    for (const sel of spotSelectors(ui, b)) {
      try { el = Array.from(ui.root.querySelectorAll(sel)).find((x) => (x as HTMLElement).getClientRects().length > 0) ?? null; } catch { el = null; }
      if (el) break;
    }
  }
  if (!el) return null;
  const q = el.getBoundingClientRect();
  if (!q.width && !q.height) return null;
  return { r: { x: q.x, y: q.y, w: q.width, h: q.height }, round };
}

function hexCenter(ui: UI, key: string): [number, number] | null {
  const el = ui.root.querySelector(`polygon.hex[data-hex="${key}"]`);
  if (!el) return null;
  const q = el.getBoundingClientRect();
  return [q.x + q.width / 2, q.y + q.height / 2];
}

const FACE = '<svg viewBox="0 0 26 26" aria-hidden="true"><path d="M4 14c0-5 4-8 9-8s9 3 9 8z" fill="#2c3530"/><rect x="3" y="13" width="20" height="3" rx="1.5" fill="#1e2420"/><circle cx="13" cy="10" r="1.6" fill="#c9cfc0"/><path d="M8 17c0 4 2 7 5 7s5-3 5-7z" fill="#d9c3a5"/></svg>';
// The Allied lesson's coach: General Blanchard (French 1st Army) as he looked in 1940: a dark general's kepi with
// its gold oak-leaf band and a khaki tunic (horizon blue was the 1914-18 colour; history thread, round 11.3).
const FACE_FR = '<svg viewBox="0 0 26 26" aria-hidden="true"><path d="M3.5 26c1-3.4 4.4-4.8 9.5-4.8s8.5 1.4 9.5 4.8z" fill="#a08a4c"/><path d="M11 21.4l2 2.2 2-2.2z" fill="#6f5f33"/><path d="M8.6 13.6c0 4.6 2 7.6 4.4 7.6s4.4-3 4.4-7.6z" fill="#d9c3a5"/><path d="M8.4 3.6h9.2l.9 8.6H7.5z" fill="#1d2230"/><rect x="7.3" y="9" width="11.4" height="3.4" rx=".5" fill="#c9a24a"/><path d="M8.6 10.7h1.6M11.2 10.7h1.6M13.8 10.7h1.6M16.2 10.7h1.4" stroke="#8a6a22" stroke-width=".9" stroke-linecap="round"/><path d="M8.6 4.6h8.8" stroke="#c9a24a" stroke-width=".6"/><path d="M6.6 12.2q6.4 2.6 12.8 0l-.3 1.3q-6.1 2.4-12.2 0z" fill="#0f1116"/></svg>';
export const coachOf = (ui: UI): { face: string; name: string } => (viewer(ui.game!) === 'allied' ? { face: FACE_FR, name: 'Blanchard' } : { face: FACE, name: 'Guderian' });

function bubbleHtml(ui: UI, say: string, btn: string, shake: boolean): string {
  const st = ui.guide!, n = guideBeats(ui)!.length;
  const dots = Array.from({ length: n }, (_, k) => `<i class="${k < st.i ? 'on' : k === st.i ? 'now' : ''}"></i>`).join('');
  if (st.asking) {
    return `<div class="gd-bubble asking"><div class="gd-face">${coachOf(ui).face}</div><div class="gd-body"><div class="gd-say">Leave the guide? You can replay it from Menu.</div>
      <div class="gd-row"><button class="gd-btn" data-action="guide-leave">Leave</button><button class="gd-btn ghost" data-action="guide-stay">Keep going</button></div></div></div>`;
  }
  return `<div class="gd-bubble${shake ? ' shake' : ''}" role="status" aria-live="polite"><button class="gd-skip" data-action="guide-skip">Skip</button><div class="gd-face">${coachOf(ui).face}</div>
    <div class="gd-body"><div class="gd-say">${esc(say)}</div>${btn ? `<button class="gd-btn" data-action="guide-next">${esc(btn)} ▸</button>` : ''}
    <div class="gd-who">${coachOf(ui).name} <span class="gd-dots" aria-label="step ${st.i + 1} of ${n}">${dots}</span></div></div><span class="gd-tail"></span></div>`;
}

// Fills the coach layer: dim, gold ring, ripple, bubble. Runs after each render and when the map scrolls.
export function placeGuide(ui: UI, shake = false) {
  const layer = ui.root.querySelector('.gd-layer') as HTMLElement | null;
  if (!layer) return;
  layer.innerHTML = '';
  const b = beatNow(ui);
  const game = ui.game;
  if (!b || !game || game.gameOver || ui.aiQueued || (ui.overlay && ui.overlay !== 'report')) return;
  const W = innerWidth, H = innerHeight, st = ui.guide!;
  const s = b.spot ?? {};
  const o: string[] = [];
  // The opening card: the battle in one line, and a Start button.
  if (s.ui === 'briefing') {
    const c = b.card ? placeHex(ui, b.card.place) : undefined;
    const pc = c ? hexCenter(ui, `${c[0]},${c[1]}`) : null;
    o.push(`<svg class="gd-dim" width="${W}" height="${H}"><defs><mask id="gd-m"><rect width="${W}" height="${H}" fill="white"/>${pc ? `<circle cx="${pc[0]}" cy="${pc[1]}" r="46" fill="black"/>` : ''}</mask></defs><rect width="${W}" height="${H}" mask="url(#gd-m)"/></svg>`);
    if (pc) o.push(`<div class="gd-ring round" style="left:${pc[0] - 46}px;top:${pc[1] - 46}px;width:92px;height:92px"></div>`);
    // "Skip the guide" asks first, on the card itself (round 12 bug: the question only showed after Start).
    if (st.asking) o.push(`<div class="gd-card asking"><div class="gd-kicker">Guided battle · 5 minutes</div><div class="gd-title">Leave the guide?</div><div class="gd-sub">You can replay it from Menu.</div>
      <div class="gd-row"><button class="gd-btn" data-action="guide-leave">Leave</button><button class="gd-btn ghost" data-action="guide-stay">Keep going</button></div></div>`);
    else o.push(`<div class="gd-card"><div class="gd-kicker">Guided battle · 5 minutes</div><div class="gd-title">${esc(b.say)}</div>${b.card?.sub ? `<div class="gd-sub">${esc(b.card.sub)}</div>` : ''}
      <button class="gd-btn big" data-action="guide-next">${esc(b.btn ?? 'Start')} ▸</button><button class="gd-skip inline" data-action="guide-skip">Skip the guide</button></div>`);
    layer.innerHTML = o.join('');
    return;
  }
  // The free turn: no rails, the bubble sits top right and steps aside for any card or dialog.
  if (s.ui === 'none' && ui.root.querySelector('.overlay, .endcheck, .card.planner, .card.result')) return;
  // While the replay runs the coach waits quietly, then points at the way back.
  let spot = rectOfSpot(ui, b);
  let say = Date.now() < (st.hintUntil ?? 0) ? (b.hint ?? 'Tap the glowing spot.') : b.say;
  let place: 'below' | 'above' | 'right' | 'left' | 'top' | 'dock' = 'below';
  let dim = !!b.rails && !!spot && !spot.round;
  if (b.wait === 'replay:done' && ui.replay) {
    const r = ui.replay, end = !r.playing && r.i >= r.steps.length - 1;
    const back = end ? ui.root.querySelector('[data-action="replay-end"]') : null;
    const q = back?.getBoundingClientRect();
    spot = q ? { r: { x: q.x, y: q.y, w: q.width, h: q.height }, round: false } : null;
    say = end ? (b.after ?? 'Back to your turn.') : (b.during ?? 'Watch the map.');
    dim = false;
    place = spot ? 'above' : 'dock';
  } else if (s.ui === 'none') place = 'top';
  else if (spot) {
    const r = spot.r;
    place = r.x < 420 ? 'right' : r.x + r.w > W - 400 ? 'left' : r.y + r.h > H - 230 ? 'above' : 'below';
  } else if (s.ui) place = 'dock';
  if (dim && spot) {
    const r = spot.r;
    o.push(`<svg class="gd-dim" width="${W}" height="${H}"><defs><mask id="gd-m"><rect width="${W}" height="${H}" fill="white"/><rect x="${r.x - 8}" y="${r.y - 8}" width="${r.w + 16}" height="${r.h + 16}" rx="12" fill="black"/></mask></defs><rect width="${W}" height="${H}" mask="url(#gd-m)"/></svg>`);
  }
  if (spot) {
    const r = spot.r, pad = spot.round ? 6 : 8;
    o.push(`<div class="gd-ring${spot.round ? ' round' : ''}" style="left:${r.x - pad}px;top:${r.y - pad}px;width:${r.w + 2 * pad}px;height:${r.h + 2 * pad}px"></div>`);
    if (b.rails) o.push(`<div class="gd-ripple" style="left:${r.x + r.w / 2 - 11}px;top:${r.y + r.h / 2 - 11}px"></div>`);
  }
  // The blown bridge the order will fix: a red cross on that river edge (red = it's broken).
  if (b.mark?.bridge) {
    const [a, c] = b.mark.bridge.split('|').map((k) => hexCenter(ui, k));
    if (a && c) o.push(`<div class="gd-x" style="left:${(a[0] + c[0]) / 2 - 14}px;top:${(a[1] + c[1]) / 2 - 14}px" title="Blown bridge">✕</div>`);
  }
  // On the Since beat the card's own Got it (or any tap on the card) moves on, so the bubble has no second button.
  o.push(bubbleHtml(ui, say, b.wait === 'since:ok' ? '' : b.btn ?? '', shake));
  layer.innerHTML = o.join('');
  // Place the bubble beside the spot, inside the window, with its tail pointing at it.
  const bub = layer.querySelector('.gd-bubble') as HTMLElement | null;
  if (!bub) return;
  const bw = bub.offsetWidth, bh = bub.offsetHeight, tail = bub.querySelector('.gd-tail') as HTMLElement | null;
  const r = spot?.r ?? { x: W / 2, y: H / 2, w: 0, h: 0 };
  let x = 0, y = 0;
  if (place === 'below') { x = r.x + r.w / 2 - bw / 2; y = r.y + r.h + 22; }
  if (place === 'above') { x = r.x + r.w / 2 - bw / 2; y = r.y - bh - 22; }
  if (place === 'right') { x = r.x + r.w + 24; y = r.y + r.h / 2 - bh / 2; }
  if (place === 'left') { x = r.x - bw - 24; y = r.y + r.h / 2 - bh / 2; }
  if (place === 'top') { x = W - bw - 24; y = 112; }
  if (place === 'dock') { x = W - bw - 90; y = H - bh - 120; }
  // Docked while the replay runs: sit above the replay bar, never over its buttons (round 11.4, seen at 1280 wide).
  const bar = place === 'dock' ? ui.root.querySelector('.replay-bar')?.getBoundingClientRect() : undefined;
  if (bar && x < bar.right && x + bw > bar.left && y + bh > bar.top) { x = bar.right - bw; y = bar.top - bh - 12; }
  x = Math.max(8, Math.min(W - bw - 8, x));
  y = Math.max(60, Math.min(H - bh - 8, y));
  bub.style.left = `${x}px`;
  bub.style.top = `${y}px`;
  if (tail) {
    if (!spot || place === 'top' || place === 'dock') tail.remove();
    else if (place === 'below' || place === 'above') { tail.className = `gd-tail ${place}`; tail.style.left = `${Math.min(bw - 24, Math.max(10, r.x + r.w / 2 - x - 7))}px`; }
    else { tail.className = `gd-tail ${place}`; tail.style.top = `${Math.min(bh - 24, Math.max(10, r.y + r.h / 2 - y - 7))}px`; }
  }
}

// After a render: draw the coach, and keep it on its spot while the map scrolls.
export function afterRender(ui: UI) {
  ui.root.classList.toggle('guided', isGuided(ui));
  if (!coachOn(ui)) return;
  placeGuide(ui);
  const wrap = ui.root.querySelector('.mapwrap');
  let raf = 0;
  wrap?.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; placeGuide(ui); }); }, { passive: true });
}

// ---------- the end card (spec section 5) ----------
// The Allied battle's end card (Gembloux, spec /mnt/project-files/designs/allied-lesson/spec.md section 3).
function alliedEnd(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const held = game.owners[`${placeHex(ui, 'Gembloux')?.join(',')}`] === 'allied';
  const learnt = [['boom', 'Blow bridges'], ['shield', 'Reserve'], ['counter', 'Counterattack']];
  const date = world.scenario.dates?.[world.scenario.turns - 1] ?? '';
  return `<div class="overlay gd-end"><div class="dialog gd-endcard">
    <div class="gd-kicker">${esc(String(date))}${date ? ' 1940 · ' : ''}Guided battle</div>
    <h2>${held ? 'Gembloux held.' : 'Gembloux lost.'}</h2>
    <p class="gd-sub">${held ? 'The French 1st Army stopped the panzers at Gembloux, and the British held Leuven. That night came the order to fall back: the front had broken at Sedan.' : 'Keep the tanks in reserve beside Gembloux, and blow the Leuven bridge first.'}</p>
    <div class="gd-learnt">${learnt.map(([icon, label]) => `<div><span class="gd-li">${ic(icon, 26)}</span>${label}</div>`).join('')}</div>
    <p class="small muted">You've played both sides.</p>
    <div class="row gd-end-row"><button class="primary" data-action="guide-quick" data-side="allied">Quick battle: Sedan as the Allies ▸</button><button class="link" data-action="guide-again">Play this again</button><button class="link" data-action="review">Look at the map</button></div>
  </div></div>`;
}

export function renderGuideEnd(ui: UI): string {
  if (viewer(ui.game!) === 'allied') return alliedEnd(ui);
  const world = ui.world!, game = ui.game!;
  const won = score(world, game).total >= marks(world, game).germanVictoryAt;
  const learnt = [['bridge', 'Orders'], ['advance', 'Move'], ['die', 'Odds'], ['retry', 'Their turn'], ['aim', 'Your aim']];
  const date = world.scenario.dates?.[world.scenario.turns - 1] ?? '';
  return `<div class="overlay gd-end"><div class="dialog gd-endcard">
    <div class="gd-kicker">${esc(String(date))}${date ? ' · ' : ''}Guided battle</div>
    <h2>${won ? 'Sedan is yours.' : 'Sedan is yours, at a price.'}</h2>
    <p class="gd-sub">${won ? 'Victory. That night the panzers broke out west.' : 'A draw. Attack with both units, after a Stuka.'}</p>
    <div class="gd-learnt">${learnt.map(([icon, label]) => `<div><span class="gd-li">${ic(icon, 26)}</span>${label}</div>`).join('')}</div>
    <p class="small muted">You used all five. That's the whole game.</p>
    <div class="row gd-end-row"><button class="primary" data-action="guide-quick">Quick battle: Sedan ▸</button>${hasGuidedAllies() ? '<button data-action="tutorial-allies">Next lesson: play the Allies ▸</button>' : ''}<button class="link" data-action="guide-again">Play this again</button><button class="link" data-action="review">Look at the map</button></div>
  </div></div>`;
}
