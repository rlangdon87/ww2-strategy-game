import { type CombatOutcome, RESULT_TEXT, attackStrength, defenseStrength, eligibleAttackers, previewCombat } from '../engine/combat';
import {
  advanceAfterCombat, attack, availableInitiatives, cloneState, initiativeTargets, moveUnit, newGame, nextPhase,
  controlAt, orderCost, playInitiative, pontoonEdges, reachableHexes, score, stepPoints, visibleEnemies,
} from '../engine/game';
import { type Hex, distance, hexKey, neighbors, sameHex } from '../engine/hex';
import { unitMaxMoves } from '../engine/movement';
import { cutByMove, cutOffReason, depotHexes, supplyPath, suppliedHexes } from '../engine/supply';
import type { GameState, Initiative, Objective, Place, Side, Unit } from '../engine/types';
import { cardDef, planOf, resolveCard } from '../engine/plans';
import {
  type World, edgeKey, enemyOf, hasEffect, liveUnits, lonLatToHex, placeAt, riverBetween, terrainAt, unbridgedRiver, unitAt,
} from '../engine/world';
import { type AiReport, autoMoveQuiet, moveGroup, quietUnits, runAiTurn } from '../engine/ai';
import { UNIT_ICONS } from './icons';
import { SCENARIOS } from './scenarios';
import europeJson from '../data/europe-context.json';

const EUROPE = europeJson as { bounds: number[]; land: string; borders: string; bordersAll: string; countries: Record<string, string>; labels: { name: string; at: number[]; size: number }[]; cities: { name: string; at: number[] }[]; fronts: { name: string; when: string; at: number[] }[] };

const SAVE_KEY = 'ww2-save-v2';

interface UI {
  root: HTMLElement;
  world: World | null;
  game: GameState | null;
  selected: string | null;
  target: string | null;
  attackers: Set<string>;
  lastOutcome: (CombatOutcome & { attackerIds: string[] }) | null;
  undo: GameState[];
  fog: boolean;
  showSupply: boolean;
  overlay: 'start' | 'plan' | 'briefing' | 'howto' | 'handoff' | 'report' | null;
  pick: { scn: string | null; side: Side | 'both'; difficulty: 'easy' | 'normal' | 'hard' };
  aiReport: AiReport | null;
  aiQueued: boolean;
  reviewing: boolean;
  confirmSkip: boolean | 'idle' | 'cp';
  tutorial: number | null; // step of the guided first battle
  panels: boolean; // side panels shown
  scoreOpen: boolean;
  europe: boolean; // the Europe overview is open
  group: Set<string>; // several of the player's units chosen together
  cards: Record<string, boolean>; // panels the player opened or closed by hand
  ghosts: Map<string, { hex: Hex; turn: number }>; // where hidden enemy units were last seen
  menu: boolean;
  log: boolean;
  key: boolean;
  targeting: string | null;
  notice: string | null;
  hoverHex: Hex | null;
  zoom: number;
  scroll: { left: number; top: number } | null;
  confirmNew: boolean;
}

// ---------- geometry (kilometres) ----------
function geo(world: World) {
  const km = world.map?.hexKm ?? 10;
  const R = km / Math.sqrt(3);
  const center = ([c, r]: Hex): [number, number] => [km * (c + 0.5 * (r & 1)) + km / 2, R + 1.5 * R * r];
  const width = km * (world.cols + 0.5);
  const height = 2 * R + 1.5 * R * (world.rows - 1);
  return { km, R, center, width, height };
}

function hexPoints(cx: number, cy: number, r: number): string {
  let s = '';
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    s += `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)} `;
  }
  return s;
}

// ---------- save / load ----------
function save(ui: UI) {
  if (!ui.world || !ui.game) return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ scenarioId: ui.world.scenario.id, game: ui.game, undo: ui.undo.slice(-5), lastOutcome: ui.lastOutcome, tutorial: ui.tutorial, aiReport: ui.aiReport })); } catch { /* blocked */ }
}

function load(): { world: World; game: GameState; undo: GameState[]; lastOutcome: UI['lastOutcome']; tutorial: number | null; aiReport: AiReport | null } | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const { scenarioId, game, undo, lastOutcome, tutorial, aiReport } = JSON.parse(raw);
    const entry = SCENARIOS.find((s) => s.id === scenarioId);
    if (!entry || !Array.isArray(game?.effects) || !Array.isArray(game?.bridgesBlown)) return null;
    return { world: entry.make(), game, undo: Array.isArray(undo) ? undo : [], lastOutcome: lastOutcome ?? null, tutorial: typeof tutorial === 'number' ? tutorial : null, aiReport: aiReport ?? null };
  } catch {
    return null;
  }
}

export function startApp(root: HTMLElement): void {
  const saved = load();
  const ui: UI = {
    root, world: saved?.world ?? null, game: saved?.game ?? null, selected: null, target: null, attackers: new Set(),
    lastOutcome: saved?.lastOutcome ?? null, undo: saved?.undo ?? [], fog: true, showSupply: false, overlay: saved ? null : 'start', menu: false, log: false,
    key: false, targeting: null, notice: null, hoverHex: null, zoom: (saved && SCENARIOS.find((s) => s.id === saved.world.scenario.id)?.zoom) || 3.2, scroll: null, confirmNew: false,
    pick: { scn: null, side: 'german', difficulty: 'normal' }, aiReport: saved?.aiReport ?? null, aiQueued: false, reviewing: false, tutorial: saved?.tutorial ?? null, confirmSkip: false, ghosts: new Map(), panels: localStorage.getItem('ww2-panels') !== 'off', scoreOpen: false, cards: {}, europe: false, group: new Set(),
  };
  root.addEventListener('click', (e) => onClick(ui, e));
  root.addEventListener('change', (e) => onChange(ui, e));
  root.addEventListener('mousedown', () => { root.querySelector('#status')?.classList.remove('on'); });
  root.addEventListener('mouseleave', () => { mouse = { x: -999, y: -999 }; ui.hoverHex = null; root.querySelector('#status')?.classList.remove('on'); });
  root.addEventListener('mousemove', (e) => {
    const el = root.querySelector('#status') as HTMLElement | null;
    if (!el) return;
    mouse = { x: e.clientX, y: e.clientY };
    // Never cover a panel or button with the map tooltip.
    if ((e.target as Element).closest('.card, .actionbar, .dialog, .zoom, .topbar')) { el.classList.remove('on'); return; }
    placeStatus(el);
  });
  root.addEventListener('mouseover', (e) => {
    const el = (e.target as Element).closest('[data-hex]');
    const hex = el ? (el.getAttribute('data-hex')!.split(',').map(Number) as Hex) : null;
    if ((hex && ui.hoverHex && sameHex(hex, ui.hoverHex)) || (!hex && !ui.hoverHex)) return;
    ui.hoverHex = hex;
    renderStatus(ui);
  });
  setupPan(ui);
  // Re-draw when entering or leaving full screen, or when the window changes size, so the map fills it.
  document.addEventListener('fullscreenchange', () => { ui.zoom = Math.max(ui.zoom, minZoom(ui)); render(ui); });
  window.addEventListener('resize', () => { const z = minZoom(ui); if (ui.zoom < z) { ui.zoom = z; render(ui); } });
  render(ui);
  if (ui.game?.ai?.side === ui.game?.side && !ui.game?.gameOver && !ui.overlay) queueAi(ui);
}

let mouse = { x: -999, y: -999 };
function placeStatus(el: HTMLElement) {
  // Keep clear of the right-hand panel when it is showing something (attack planner, coach, score).
  const right = document.querySelector('.right-col.busy') ? 330 : 0;
  const w = el.offsetWidth || 380;
  const fits = mouse.x + 18 + w < window.innerWidth - right;
  const x = fits ? mouse.x + 18 : Math.max(8, mouse.x - 18 - w), y = mouse.y + 20 > window.innerHeight - 140 ? mouse.y - 110 : mouse.y + 20;
  el.style.transform = `translate(${x}px, ${y}px)`;
}

// Drag the map to pan; a short click still counts as a click.
let dragged = false;
function setupPan(ui: UI) {
  let start: { x: number; y: number; left: number; top: number } | null = null;
  // Shift-drag draws a box: every unit of yours inside it joins the group.
  let box: { x: number; y: number; el: HTMLElement } | null = null;
  ui.root.addEventListener('pointerdown', (e) => {
    const wrap = (e.target as Element).closest('.mapwrap') as HTMLElement | null;
    if (!wrap || e.button !== 0) return;
    if (e.shiftKey) {
      const el = document.createElement('div');
      el.className = 'selbox';
      ui.root.appendChild(el);
      box = { x: e.clientX, y: e.clientY, el };
      dragged = false;
      return;
    }
    start = { x: e.clientX, y: e.clientY, left: wrap.scrollLeft, top: wrap.scrollTop };
    dragged = false;
  });
  window.addEventListener('pointermove', (e) => {
    if (box) {
      const x = Math.min(box.x, e.clientX), y = Math.min(box.y, e.clientY), w = Math.abs(e.clientX - box.x), h = Math.abs(e.clientY - box.y);
      if (w + h > 8) dragged = true;
      Object.assign(box.el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
      return;
    }
    if (!start) return;
    const wrap = ui.root.querySelector('.mapwrap') as HTMLElement | null;
    if (!wrap) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!dragged && Math.hypot(dx, dy) < 6) return;
    dragged = true;
    wrap.scrollLeft = start.left - dx;
    wrap.scrollTop = start.top - dy;
  });
  window.addEventListener('pointerup', (e) => {
    start = null;
    if (!box) return;
    const r = { x1: Math.min(box.x, e.clientX), y1: Math.min(box.y, e.clientY), x2: Math.max(box.x, e.clientX), y2: Math.max(box.y, e.clientY) };
    box.el.remove();
    box = null;
    const game = ui.game;
    if (!dragged || !game || game.side !== viewer(game) || (game.phase !== 'move' && game.phase !== 'exploit')) return;
    ui.root.querySelectorAll('g.unit.mine').forEach((g) => {
      const b = g.getBoundingClientRect();
      const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      if (cx < r.x1 || cx > r.x2 || cy < r.y1 || cy > r.y2) return;
      const hex = g.getAttribute('data-hex')!.split(',').map(Number) as Hex;
      const u = unitAt(game, hex);
      if (u && u.movesLeft > 0) ui.group.add(u.id);
    });
    if (ui.selected) { ui.group.add(ui.selected); ui.selected = null; }
    render(ui);
  });
}

function resetSelection(ui: UI) {
  ui.selected = null;
  ui.group.clear();
  ui.target = null;
  ui.attackers.clear();
}

function visibleIds(ui: UI): Set<string> {
  const { world, game } = ui;
  if (!world || !game) return new Set();
  if (!ui.fog || game.gameOver) return new Set(game.units.map((u) => u.id));
  const ids = visibleEnemies(world, game, viewer(game));
  for (const u of liveUnits(game, viewer(game))) ids.add(u.id);
  return ids;
}

function startScenario(ui: UI, id: string, seed?: number, plan?: string) {
  ui.ghosts.clear();
  ui.tutorial = null;
  const entry = SCENARIOS.find((s) => s.id === id)!;
  ui.world = entry.make();
  const p = ui.pick;
  const aiSide: Side = p.side === 'german' ? 'allied' : 'german';
  // The player's plan is their pick; the computer picks its own in secret (always the historical one on Easy).
  const plans = plan && p.side !== 'both' ? { [p.side]: plan, [aiSide]: 'auto' } as Partial<Record<Side, string>> : undefined;
  ui.game = newGame(ui.world, seed, p.side === 'both' ? undefined : { side: aiSide, difficulty: p.difficulty }, plans);
  ui.aiReport = null;
  ui.reviewing = false;
  ui.undo = [];
  ui.lastOutcome = null;
  ui.targeting = null;
  ui.scroll = null;
  ui.zoom = entry.zoom;
  resetSelection(ui);
  ui.overlay = 'briefing';
}

function onChange(ui: UI, e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.dataset.attacker) {
    if (input.checked) ui.attackers.add(input.dataset.attacker);
    else ui.attackers.delete(input.dataset.attacker);
    render(ui);
  }
  if (input.id === 'import-file' && input.files?.[0]) {
    input.files[0].text().then((text) => {
      try {
        const { scenarioId, game } = JSON.parse(text);
        const entry = SCENARIOS.find((s) => s.id === scenarioId)!;
        ui.world = entry.make();
        ui.game = game;
        ui.overlay = null;
        resetSelection(ui);
        save(ui);
      } catch {
        ui.notice = 'That file is not a saved game.';
      }
      render(ui);
    });
  }
}

let lastClick: { key: string; t: number } | null = null;

function onClick(ui: UI, e: MouseEvent) {
  const el = e.target as Element;
  const action = el.closest('[data-action]')?.getAttribute('data-action');
  if (action) {
    handleAction(ui, action, el);
    save(ui);
    render(ui);
    return;
  }
  const hexEl = el.closest('[data-hex]');
  if (!hexEl || dragged || !ui.world || !ui.game || ui.game.gameOver || ui.overlay) return;
  const hex = hexEl.getAttribute('data-hex')!.split(',').map(Number) as Hex;
  // A double-click is two clicks on the same hex in quick succession (the map redraws between them,
  // so the browser's own dblclick event never arrives).
  const now = Date.now(), key = hexKey(hex);
  const dbl = lastClick && lastClick.key === key && now - lastClick.t < 450;
  lastClick = dbl ? null : { key, t: now };
  if (dbl && !e.shiftKey) {
    const u = unitAt(ui.game, hex);
    if (u && u.side === ui.game.side && u.side === viewer(ui.game)) { selectFormation(ui, hex); return; }
  }
  if (e.shiftKey && groupToggle(ui, hex)) { render(ui); return; }
  clickHex(ui, hex);
  save(ui);
  render(ui);
}

// Shift-click one of your units to add it to (or take it out of) a group.
function groupToggle(ui: UI, hex: Hex): boolean {
  const game = ui.game!;
  const u = unitAt(game, hex);
  if (!u || u.side !== game.side || u.side !== viewer(game) || (game.phase !== 'move' && game.phase !== 'exploit')) return false;
  if (ui.selected && ui.selected !== u.id) ui.group.add(ui.selected);
  ui.selected = null;
  if (ui.group.has(u.id)) ui.group.delete(u.id); else ui.group.add(u.id);
  return true;
}

// Double-click a unit: pick it and every unit of yours linked to it within 2 hexes, a whole formation.
// Your units that could attack a hex (or a unit next to it) this turn, judged before anyone has moved.
function attackersInReach(world: World, game: GameState, target: Hex): string[] {
  const s = cloneState(game);
  s.phase = 'move';
  const out: string[] = [];
  const goals = [target, ...neighbors(target, world.cols, world.rows)].filter((h) => { const e = unitAt(s, h); return e && e.side !== s.side; });
  for (const u of liveUnits(s, s.side)) {
    const t = world.rules.unitTypes[u.type];
    if (t.hq || !t.attackPerStep || t.movement === 0) continue;
    u.movesLeft = unitMaxMoves(world, u, s);
    const spots = [u.hex, ...[...reachableHexes(world, s, u).values()].map((x) => x.hex)];
    const can = goals.some((g) => spots.some((h) => distance(h, g) === 1 && !(t.exploits && world.rules.river.mechanizedNeedBridge && unbridgedRiver(world, s, h, g))));
    if (can) out.push(u.name);
  }
  return out;
}

function unitsOnScreen(ui: UI): Set<string> {
  const wrap = ui.root.querySelector('.mapwrap')?.getBoundingClientRect();
  const out = new Set<string>();
  if (!wrap) return out;
  ui.root.querySelectorAll('g.unit.mine').forEach((g) => {
    const b = g.getBoundingClientRect();
    const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    if (cx >= wrap.left && cx <= wrap.right && cy >= wrap.top && cy <= wrap.bottom) out.add(g.getAttribute('data-hex')!);
  });
  return out;
}

function selectFormation(ui: UI, hex: Hex) {
  const game = ui.game!;
  const start = unitAt(game, hex);
  if (!start || start.side !== game.side || start.side !== viewer(game) || (game.phase !== 'move' && game.phase !== 'exploit')) return;
  const mine = liveUnits(game, game.side).filter((u) => u.movesLeft > 0 && !ui.world!.rules.unitTypes[u.type].hq);
  const picked = new Set<string>([start.id]);
  const queue = [start];
  while (queue.length) {
    const u = queue.shift()!;
    for (const f of mine) if (!picked.has(f.id) && distance(f.hex, u.hex) <= 2) { picked.add(f.id); queue.push(f); }
  }
  ui.selected = null;
  ui.group = picked;
  render(ui);
}

function handleAction(ui: UI, action: string, el: Element) {
  if (action !== 'new') ui.confirmNew = false;
  if (action !== 'menu') ui.menu = false;
  const { world, game } = ui;
  switch (action) {
    case 'pick': ui.pick.scn = el.closest('[data-scn]')!.getAttribute('data-scn')!; return;
    case 'pick-side': ui.pick.side = el.getAttribute('data-side') as Side | 'both'; return;
    case 'pick-diff': ui.pick.difficulty = el.getAttribute('data-diff') as 'easy' | 'normal' | 'hard'; return;
    case 'begin':
      if (ui.pick.scn) {
        enterFullscreen();
        startScenario(ui, ui.pick.scn);
        if (ui.world?.scenario.plans && ui.pick.side !== 'both') ui.overlay = 'plan';
      }
      return;
    case 'pick-plan':
      if (ui.pick.scn) startScenario(ui, ui.pick.scn, undefined, el.getAttribute('data-plan')!);
      return;
    case 'card-pick': {
      if (!game?.pendingCard) return;
      const opt = Number(el.getAttribute('data-opt'));
      const c = cardDef(world!, game.pendingCard)!;
      ui.undo = [];
      resolveCard(world!, game, opt);
      ui.notice = `${c.title}: you chose "${c.options[opt].label}". ${c.options[opt].blurb}`;
      return;
    }
    case 'tutorial':
      enterFullscreen();
      ui.pick = { scn: 'sedan-1940', side: 'german', difficulty: 'easy' };
      startScenario(ui, 'sedan-1940', 1940); // the same opening every time
      ui.tutorial = 0;
      ui.overlay = null;
      if (ui.game?.ai?.side === ui.game?.side) queueAi(ui);
      return;
    case 'skip-tutorial': ui.tutorial = null; return;
    case 'tutorial-next': if (ui.tutorial !== null) ui.tutorial++; return;
    case 'close-overlay':
      ui.overlay = null;
      if (game && game.ai?.side === game.side && game.phase === 'command' && !game.gameOver && !ui.aiQueued) queueAi(ui);
      return;
    case 'howto': ui.overlay = 'howto'; return;
    case 'review': ui.reviewing = true; return;
    case 'menu': ui.menu = !ui.menu; return;
    case 'log': ui.log = !ui.log; return;
    case 'key': ui.key = !ui.key; return;
    case 'score': ui.scoreOpen = !ui.scoreOpen; break;
    case 'europe': ui.europe = !ui.europe; break;
    case 'show-report': ui.overlay = 'report'; ui.menu = false; break;
    case 'card': { const k = el.getAttribute('data-card')!; ui.cards[k] = !cardOpen(ui, k); break; }
    case 'panels': ui.panels = !ui.panels; try { localStorage.setItem('ww2-panels', ui.panels ? 'on' : 'off'); } catch { /* blocked */ } break;
    case 'zoom-in': ui.zoom = Math.min(7, ui.zoom * 1.25); keepCenter(ui, 1.25); return;
    case 'zoom-out': { const z = Math.max(minZoom(ui), ui.zoom / 1.25); keepCenter(ui, z / ui.zoom); ui.zoom = z; return; }
    case 'new':
      if (!ui.confirmNew && game && !game.gameOver) { ui.confirmNew = true; ui.menu = true; return; }
      ui.overlay = 'start';
      return;
    case 'export': {
      if (!world || !game) return;
      const blob = new Blob([JSON.stringify({ scenarioId: world.scenario.id, game })], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${world.scenario.id}-turn${game.turn}.json`;
      a.click();
      return;
    }
    case 'import': (ui.root.querySelector('#import-file') as HTMLInputElement).click(); return;
    case 'fullscreen':
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      else document.documentElement.requestFullscreen?.().catch(() => {});
      return;
    case 'fog': ui.fog = !ui.fog; return;
    case 'supply': ui.showSupply = !ui.showSupply; return;
  }
  if (!world || !game) return;
  ui.notice = null;
  switch (action) {
    case 'next':
      // The first press with the enemy report still open just closes it, so a turn is never skipped by accident.
      if (ui.overlay === 'report') { ui.overlay = null; break; }
      if (game.phase === 'move' && !ui.confirmSkip && !game.units.some((u) => u.side === game.side && u.moved)
        && liveUnits(game, game.side).some((u) => u.movesLeft > 0)) {
        ui.confirmSkip = true;
        ui.notice = "You haven't moved any units this turn. Press the button again to skip moving.";
        return;
      }
      if (game.phase === 'move' && !ui.confirmSkip) {
        const idle = liveUnits(game, game.side).filter((u) => !u.moved && u.movesLeft > 0 && world.rules.unitTypes[u.type].movement > 0 && !world.rules.unitTypes[u.type].hq);
        const front = idle.filter((u) => liveUnits(game, enemyOf(game.side)).some((e) => visibleIds(ui).has(e.id) && distance(e.hex, u.hex) <= 4));
        if (front.length >= 3) {
          ui.confirmSkip = 'idle';
          ui.notice = `${front.length} of your units near the enemy haven't moved yet (${front.slice(0, 3).map((u) => u.name).join(', ')}${front.length > 3 ? '…' : ''}). Press the button again to finish moving anyway.`;
          return;
        }
      }
      if (game.phase === 'command' && !ui.confirmSkip && game.commandPoints[game.side] >= world.rules.command.maxBanked
        && availableInitiatives(world, game).some((x) => x.canPlay)) {
        ui.confirmSkip = 'cp';
        ui.notice = `You have ${game.commandPoints[game.side]} command points, the most you can save: any you earn next turn are lost unless you spend some now. Press the button again to continue anyway.`;
        return;
      }
      if (game.phase === 'combat' && !ui.confirmSkip && !game.units.some((u) => u.side === game.side && u.hasAttacked)
        && liveUnits(game, enemyOf(game.side)).some((e) => visibleIds(ui).has(e.id) && eligibleAttackers(world, game, e).length)) {
        ui.confirmSkip = true;
        const active = game.effects.some((x) => x.owner === game.side && (x.kind === 'focus' || x.kind === 'disrupt'));
        ui.notice = `You haven't attacked yet${active ? ', and your orders this turn are waiting to be used' : ''}. Enemies outlined in red can be attacked. Press the button again to skip attacking.`;
        return;
      }
      ui.confirmSkip = false;
      nextPhase(world, game);
      resetSelection(ui);
      ui.lastOutcome = null;
      ui.undo = [];
      ui.targeting = null;
      if (game.phase === 'command' && !game.gameOver) {
        if (game.ai?.side === game.side) queueAi(ui);
        else if (!game.ai && ui.fog) ui.overlay = 'handoff';
      }
      break;
    case 'group-type': {
      const kind = el.getAttribute('data-kind');
      ui.selected = null;
      const onScreen = unitsOnScreen(ui);
      ui.group = new Set(liveUnits(game, game.side).filter((u) => u.movesLeft > 0 && !world.rules.unitTypes[u.type].hq && onScreen.has(hexKey(u.hex))
        && (kind === 'tanks' ? world.rules.unitTypes[u.type].exploits : !world.rules.unitTypes[u.type].exploits)).map((u) => u.id));
      if (!ui.group.size) ui.notice = `No ${kind === 'tanks' ? 'tanks' : 'infantry'} on screen can still move.`;
      break;
    }
    case 'group-clear': ui.group.clear(); break;
    case 'group-hold': {
      ui.undo.push(cloneState(game));
      const seenBefore = visibleIds(ui).size;
      const moves = autoMoveQuiet(world, game, 0, ui.group);
      ui.notice = moves.length ? `${moves.length} unit${moves.length > 1 ? 's' : ''} moved up to hold the line; the rest stay where they are. Undo if you don't like it.` : 'The group is already holding the line: units in cities, dug in or at the front stay put.';
      if (!moves.length) ui.undo.pop();
      else if (visibleIds(ui).size > seenBefore) { ui.undo = []; ui.notice = ui.notice.replace('Undo if you don\'t like it.', 'Enemy units were spotted, so this can\'t be undone.'); }
      ui.group.clear();
      break;
    }
    case 'auto': {
      ui.undo.push(cloneState(game));
      const seenBefore = visibleIds(ui).size;
      const moves = autoMoveQuiet(world, game);
      if (moves.length && visibleIds(ui).size > seenBefore) ui.undo = [];
      ui.notice = moves.length ? `Moved ${moves.length} unit${moves.length > 1 ? 's' : ''} up to fill the line behind the front. Undo if you don't like it.` : 'Nothing worth moving on the quiet fronts.';
      if (!moves.length) ui.undo.pop();
      resetSelection(ui);
      break;
    }
    case 'undo':
      if (ui.undo.length) ui.game = ui.undo.pop()!;
      resetSelection(ui);
      break;
    case 'play': {
      const id = el.closest('[data-ini]')!.getAttribute('data-ini')!;
      const ini = world.rules.initiatives.find((i) => i.id === id)!;
      if (ini.target === 'none') { ui.undo.push(cloneState(game)); ui.notice = playInitiative(world, game, id).text; }
      else { ui.targeting = id; resetSelection(ui); }
      break;
    }
    case 'cancel-target': ui.targeting = null; break;
    case 'attack': {
      ui.confirmSkip = false;
      if (!ui.target) break;
      const ids = [...ui.attackers];
      const out = attack(world, game, ids, ui.target);
      if (out) { ui.lastOutcome = { ...out, attackerIds: ids }; ui.undo = []; }
      ui.target = null;
      ui.attackers.clear();
      break;
    }
    case 'cancel-attack': ui.target = null; ui.attackers.clear(); break;
    case 'advance': {
      const id = el.closest('[data-unit]')!.getAttribute('data-unit')!;
      if (ui.lastOutcome?.hexVacated) advanceAfterCombat(world, game, id, ui.lastOutcome.hexVacated);
      ui.lastOutcome = null;
      break;
    }
    case 'dismiss': ui.lastOutcome = null; break;
  }
}

// Starting a battle fills the whole screen on computers; Esc or the button leaves it.
function enterFullscreen() {
  if (document.fullscreenElement || window.innerWidth < 900 || !document.documentElement.requestFullscreen) return;
  document.documentElement.requestFullscreen().catch(() => {});
}

// The map never shrinks smaller than the screen, so there is no empty space around it.
function minZoom(ui: UI): number {
  const wrap = ui.root.querySelector('.mapwrap') as HTMLElement | null;
  if (!wrap || !ui.world) return 1.2;
  const g = geo(ui.world);
  return Math.max(1.2, wrap.clientWidth / (g.width + 2 * PAD), wrap.clientHeight / (g.height + 2 * PAD));
}

// Kilometres of Europe drawn around the battle map on every side, so the map never just stops.
const PAD = 200;

function keepCenter(ui: UI, factor: number) {
  const wrap = ui.root.querySelector('.mapwrap') as HTMLElement | null;
  if (!wrap) return;
  const cx = wrap.scrollLeft + wrap.clientWidth / 2, cy = wrap.scrollTop + wrap.clientHeight / 2;
  ui.scroll = { left: cx * factor - wrap.clientWidth / 2, top: cy * factor - wrap.clientHeight / 2 };
}

// The part of the screen not covered by the side panels and the bottom bar.
function mapMargins(ui: UI) {
  const narrow = window.innerWidth < 900;
  return ui.panels && !narrow ? { l: 300, r: 320, t: 20, b: 120 } : { l: 0, r: 0, t: 0, b: 110 };
}

function clickHex(ui: UI, hex: Hex) {
  ui.confirmSkip = false;
  const world = ui.world!, game = ui.game!;
  const clicked = unitAt(game, hex);
  const visible = visibleIds(ui);
  if (game.side !== viewer(game) || game.gameOver) return;
  if (ui.targeting) {
    const before = cloneState(game);
    const ini = world.rules.initiatives.find((i) => i.id === ui.targeting)!;
    const r = playInitiative(world, game, ui.targeting, hex);
    if (r.ok) ui.undo.push(before);
    ui.notice = r.text;
    // Orders aimed at the enemy are only worth it if someone can attack there this turn: say who can.
    if (r.ok && (ini.target === 'enemyUnit' || ini.target === 'hex') && game.phase === 'command') {
      const who = attackersInReach(world, game, hex);
      ui.notice += who.length ? ` ${who.length} of your units can reach an attack there this turn: ${who.slice(0, 4).join(', ')}${who.length > 4 ? '…' : ''}.`
        : ' Warning: none of your units can reach an attack there this turn (rivers, forests or distance). Undo if you meant somewhere else.';
    }
    if (r.ok) ui.targeting = null;
    return;
  }
  if (game.phase === 'command') {
    if (clicked && clicked.side === game.side) ui.selected = clicked.id === ui.selected ? null : clicked.id;
    return;
  }
  if (game.phase === 'combat') {
    if (clicked && clicked.side === game.side) { ui.selected = clicked.id; return; }
    if (clicked && visible.has(clicked.id)) {
      const eligible = eligibleAttackers(world, game, clicked);
      if (eligible.length) {
        ui.target = clicked.id;
        ui.attackers = new Set(eligible.map((u) => u.id));
        ui.lastOutcome = null;
      } else ui.notice = whyCantAttack(world, game, clicked);
    }
    return;
  }
  if (ui.group.size) {
    if (clicked && clicked.side === game.side) { ui.group.clear(); ui.selected = clicked.id; return; }
    const before = cloneState(game);
    const seenBefore = visibleIds(ui).size;
    const moves = moveGroup(world, game, [...ui.group], hex);
    if (moves.length) {
      ui.undo.push(before);
      if (visibleIds(ui).size > seenBefore) ui.undo = [];
      const cut = liveUnits(game, game.side).filter((u) => !u.inSupply).length;
      const held = ui.group.size > 1 ? [...ui.group].map((id) => game.units.find((u) => u.id === id)!).filter((u) => u && placeAt(world, u.hex) && game.owners[hexKey(u.hex)] === game.side && !moves.some((m) => m.unitId === u.id)) : [];
      ui.notice = `${moves.length} of ${ui.group.size} units moved toward that hex${held.length ? ` (${held.map((u) => u.name).join(', ')} stayed to hold ${held.length > 1 ? 'their cities' : placeAt(world, held[0].hex)!.name}; select ${held.length > 1 ? 'one' : 'it'} alone to move ${held.length > 1 ? 'it' : 'it'})` : moves.length < ui.group.size ? ' (the rest could not get closer)' : ''}. Undo if you don't like it.${cut ? ' Check the red dots for supply.' : ''}`;
      if (!ui.undo.length) ui.notice = ui.notice.replace('Undo if you don\'t like it.', 'Enemy units were spotted, so this can\'t be undone.');
    } else ui.notice = 'None of the group could get closer to that hex this turn.';
    for (const id of [...ui.group]) if (!game.units.find((u) => u.id === id)?.movesLeft) ui.group.delete(id);
    return;
  }
  const sel = ui.selected ? game.units.find((u) => u.id === ui.selected) : undefined;
  if (clicked && clicked.side === game.side) {
    ui.selected = clicked.id === ui.selected ? null : clicked.id;
  } else if (sel && !clicked) {
    const before = cloneState(game);
    const seenBefore = visibleIds(ui).size;
    const cut = cutByMove(world, game, sel.id, hex);
    if (moveUnit(world, game, sel.id, hex)) {
      ui.undo.push(before);
      const moved = game.units.find((u) => u.id === sel.id)!;
      if (moved.movesLeft === 0) ui.selected = null;
      const warn = attackWarning(world, game, moved);
      if (visibleIds(ui).size > seenBefore) {
        ui.undo = [];
        ui.notice = `You spotted enemy units, so this move can't be undone.${warn ? ` ${warn}` : ''}`;
      } else if (warn) ui.notice = warn;
      if (cut.length) ui.notice = `${ui.notice ? `${ui.notice} ` : ''}Careful: this move cut supply to ${cut.join(', ')}. Undo if you didn't mean it.`;
    } else if (sel.movesLeft > 0) {
      ui.notice = `${sel.name} can't reach that hex this turn. Gold hexes show where it can go.`;
    }
  } else {
    ui.selected = null;
  }
}

// ---------- guided first battle ----------
interface CoachStep { title: string; text: string; done?: (g: GameState) => boolean; manual?: boolean; spot?: string }
const COACH: CoachStep[] = [
  { title: 'Welcome, General', manual: true,
    text: 'It is 12 May 1940. Your panzers have come through the Ardennes forest and reached the Meuse river at Sedan. The French hold the far bank, and they move first each turn (red arrows on the map show what they just did). Your job: get across and drive west toward Montcornet and Laon. The score at the top shows how you are doing.' },
  { title: 'Step 1: Orders', spot: 'g-xix', done: (g) => g.bridgesBuilt.length > 0 || g.phase !== 'command',
    text: 'Each turn starts with orders, paid for with command points. Tanks cannot cross a river without a bridge, so find <b>Pontoon bridge</b> in the Orders panel, press <b>Choose target</b>, then click <b>XIX Panzer Corps</b> (the glowing counter on the Meuse).' },
  { title: 'Step 2: Finish orders', done: (g) => g.phase !== 'command',
    text: 'Good: engineers have bridged the river next to XIX Panzer. You can save the rest of your points for later. Press <b>Done with orders</b> at the bottom.' },
  { title: 'Step 3: Move', spot: 'g-xix', done: (g) => g.units.some((u) => u.side === 'german' && u.moved),
    text: 'Click <b>XIX Panzer Corps</b>. The gold hexes show where it can go this turn. Gold hexes marked <b style="color:#b3261e">⚔</b> are next to a French unit it can attack, across your new bridge. Click one of those. Moving next to an enemy stops a unit.' },
  { title: 'Step 4: Line up', done: (g) => g.phase !== 'move',
    text: 'Attacking with several units at once gives better odds. Click another unit: gold hexes marked <b>⚔</b> are places it could attack from. If one can reach the same French unit, move it up. Tanks plus infantry or motorised troops together get a bonus. If none can reach, that is fine. Press <b>Done moving</b>.' },
  { title: 'Step 5: Attack', done: (g) => g.units.some((u) => u.side === 'german' && u.hasAttacked) || g.phase !== 'combat',
    text: 'Enemies outlined in <b style="color:#ff7a70">red</b> can be attacked. Click one: the planner shows the odds, every bonus and penalty, and the chance of each result. Untick units to keep them back. Then press <b>Attack</b>.' },
  { title: 'Step 6: Push on', done: (g) => g.phase !== 'combat',
    text: 'If the defender retreated you can advance into its hex. Make more attacks if the odds look good (aim for 2:1 or better), then press <b>Done attacking</b>.' },
  { title: 'Step 7: Exploit', done: (g) => g.phase === 'command' && g.turn > 1,
    text: 'Tanks and motorised units that did not attack (or that advanced into a gap) can move again at half speed, to grab ground or close gaps. Watch your supply: units cut off from your lines get weaker. When you are done, press <b>End turn</b>.' },
  { title: 'Supply: keep your army fed', manual: true,
    text: 'Click any of your units: a <b>green dashed line</b> shows where its supply comes from. Supply starts at your map edge and reaches 14 steps (enemy-held ground counts double); a city you have held for a turn, or a headquarters (flag counter), restarts the count. Enemy units, and empty hexes next to them, break the line. A unit cut off gets a <b>red dot</b>: half strength, and it loses strength after 2 turns. So move your HQs up behind the tanks and keep infantry on the road behind them. A <b>purple dot</b> means a unit is in danger of being destroyed next turn.' },
  { title: 'You are on your own now', manual: true,
    text: 'The report shows what the French did and what it did to the score. A <b>purple dot</b> on a unit means it could be destroyed next turn: pull it back or put a friend beside it. Keep a unit in every city you take, or the French walk back in. You need the score at the target shown at the top when turn 5 ends, and cities can be retaken, so hold what you take. Hover over anything for details, click the score for a breakdown, and open How to play any time. Play this battle to the end, or start a fresh one from Menu, New game. Good luck!' },
];

function advanceCoach(ui: UI) {
  if (ui.tutorial === null || !ui.game) return;
  while (ui.tutorial < COACH.length && COACH[ui.tutorial].done?.(ui.game)) ui.tutorial++;
  if (ui.tutorial >= COACH.length) ui.tutorial = null;
}

function renderCoach(ui: UI): string {
  if (ui.tutorial === null || !ui.game) return '';
  const step = COACH[ui.tutorial];
  const last = ui.tutorial === COACH.length - 1;
  return `<div class="card coach"><div class="card-h">Guided battle · ${ui.tutorial + 1} of ${COACH.length} <button class="link" data-action="skip-tutorial">skip</button></div>
    <div class="coach-title">${step.title}</div><div class="small">${step.text}</div>
    ${step.manual ? `<button class="primary" data-action="${last ? 'skip-tutorial' : 'tutorial-next'}">${last ? 'Finish' : 'Next'}</button>` : ''}</div>`;
}

// Plain-words reason an enemy unit can't be attacked right now.
function whyCantAttack(world: World, game: GameState, target: Unit): string {
  const adj = liveUnits(game, game.side).filter((u) => distance(u.hex, target.hex) === 1);
  if (!adj.length) return `None of your units is next to ${target.name}. Move next to it in the Move step first.`;
  const able = adj.filter((u) => world.rules.unitTypes[u.type].attackPerStep > 0);
  if (!able.length) return `Your units next to ${target.name} can't attack (headquarters and forts only defend).`;
  const fresh = able.filter((u) => !u.hasAttacked);
  if (!fresh.length) return `Your units next to ${target.name} have already attacked this turn.`;
  const river = fresh.map((u) => unbridgedRiver(world, game, u.hex, target.hex) ? riverBetween(world, u.hex, target.hex) : null).find(Boolean);
  if (river) return `Tanks and motorised units can't attack across the ${river} without a bridge. Play Pontoon bridge in the Orders step, or attack with infantry.`;
  return `${target.name} can't be attacked from here.`;
}

// After a move: warn if a tank ended up facing the enemy across a river it can't attack over.
// What a reachable hex offers the selected unit: an attack next turn, or only an enemy across a river it can't attack over.
function reachMark(world: World, game: GameState, u: Unit, hex: Hex, visible: Set<string>): '' | 'attack' | 'river' {
  const foes = liveUnits(game, enemyOf(u.side)).filter((e) => visible.has(e.id) && distance(e.hex, hex) === 1);
  if (!foes.length) return '';
  const mech = !!world.rules.river.mechanizedNeedBridge && !!world.rules.unitTypes[u.type].exploits;
  if (!mech) return 'attack';
  return foes.some((e) => !unbridgedRiver(world, game, hex, e.hex)) ? 'attack' : 'river';
}

function attackWarning(world: World, game: GameState, u: Unit): string {
  if (!world.rules.unitTypes[u.type].exploits) return '';
  const foes = liveUnits(game, enemyOf(u.side)).filter((e) => distance(e.hex, u.hex) === 1);
  if (!foes.length) return '';
  const blocked = foes.filter((e) => unbridgedRiver(world, game, u.hex, e.hex));
  if (blocked.length !== foes.length) return '';
  return `Heads up: ${u.name} faces the enemy across the ${riverBetween(world, u.hex, blocked[0].hex)} with no bridge, so it can't attack from here.`;
}

// ---------- text helpers ----------
const PHASES: { id: GameState['phase']; label: string; help: string }[] = [
  { id: 'command', label: 'Orders', help: 'Spend command points on orders that shape this turn, or save them.' },
  { id: 'move', label: 'Move', help: 'Click one of your units, then a gold hex. ⚔ marks hexes it could attack from; pink hexes are out of supply. Shift-drag or double-click to move a group.' },
  { id: 'combat', label: 'Attack', help: 'Click an enemy outlined in red to plan an attack and see the odds.' },
  { id: 'exploit', label: 'Exploit', help: 'Tanks and motorised units that did not attack move again at half speed through the gaps.' },
];
const nextLabel = (g: GameState) => ({ command: 'Done with orders', move: 'Done moving', combat: 'Done attacking', exploit: 'End turn' })[g.phase];
const sideName = (w: World, s: Side) => w.scenario.sides[s].name;
const humanSide = (g: GameState): Side => (g.ai ? enemyOf(g.ai.side) : g.side);
// Whose eyes the screen shows: the person's side against the computer, otherwise the side to move.
const viewer = humanSide;
const sideColor = (w: World, s: Side) => w.scenario.sides[s].color;
const dateOf = (w: World, turn: number) => w.scenario.dates?.[turn - 1] ?? `Turn ${turn}`;

// Strengths to the nearest half, written 4½, so halved units show their true value.
function half(x: number): string {
  const r = Math.round(x * 2) / 2;
  return r % 1 ? `${Math.floor(r) || ''}½` : String(r);
}

const numsText = (n: { a: string; d: string; m: number }) => `${n.a}·${n.d}·${n.m}`;

function unitNums(world: World, game: GameState, u: Unit) {
  return {
    a: half(attackStrength(world, u, game)),
    d: half(defenseStrength(world, u)),
    m: u.side === game.side && game.phase !== 'command' ? u.movesLeft : unitMaxMoves(world, u, { ...game, phase: 'move' }),
  };
}

// ---------- rendering ----------
function render(ui: UI) {
  const wrapBefore = ui.root.querySelector('.mapwrap') as HTMLElement | null;
  if (wrapBefore && !ui.scroll) ui.scroll = { left: wrapBefore.scrollLeft, top: wrapBefore.scrollTop };
  if (!ui.world || !ui.game) {
    ui.root.innerHTML = renderStart(ui, false);
    return;
  }
  const { world, game } = ui;
  advanceCoach(ui);
  ui.root.innerHTML = `
    ${renderTopBar(ui)}
    <main class="stage ${ui.panels || (game?.phase === 'command' && game.side === viewer(game)) ? '' : 'nopanels'}">
      <div class="mapwrap">${renderMap(ui)}</div>
      <div class="left-col">${renderGoal(ui)}${renderOrders(ui)}${renderObjectives(ui)}</div>
      <div class="right-col ${ui.lastOutcome || ui.target || ui.tutorial !== null || ui.scoreOpen ? 'busy' : ''}">${ui.scoreOpen ? renderScore(ui) : ''}${renderCoach(ui)}${ui.lastOutcome ? renderOutcome(ui) : ''}${ui.target ? renderAttackPlanner(ui) : ''}${ui.log ? renderLog(ui) : ''}</div>
      <div class="zoom"><button data-action="zoom-in" aria-label="Zoom in">+</button><button data-action="zoom-out" aria-label="Zoom out">&minus;</button><button data-action="europe" class="panels-btn" title="See all of Europe" aria-label="Europe view">🌍</button><button data-action="panels" class="panels-btn" title="${ui.panels ? 'Hide the side panels to see more map' : 'Show the side panels'}" aria-label="${ui.panels ? 'Hide panels' : 'Show panels'}">${ui.panels ? '⇤⇥' : '☰'}</button></div>
      ${ui.key ? renderKey(ui) : '<button class="key-toggle" data-action="key">Key</button>'}
      <div class="status" id="status"></div>
      ${renderActionBar(ui)}
    </main>
    ${ui.overlay === 'start' ? renderStart(ui, true) : ''}
    ${ui.overlay === 'plan' ? renderPlanPick(ui) : ''}
    ${ui.overlay === 'briefing' ? renderBriefing(ui) : ''}
    ${!ui.overlay && game.pendingCard && game.side === viewer(game) && cardDef(world, game.pendingCard)?.side === viewer(game) && !game.gameOver ? renderCard(ui) : ''}
    ${ui.overlay === 'howto' ? renderHowTo(ui) : ''}
    ${ui.overlay === 'handoff' ? renderHandoff(ui) : ''}
    ${ui.overlay === 'report' ? renderReport(ui) : ''}
    ${ui.aiQueued ? `<div class="overlay"><div class="dialog thinking"><span class="spinner"></span> The ${sideName(world, game.side)} are moving...</div></div>` : ''}
    ${ui.europe ? renderEurope(ui) : ''}
    ${game.gameOver && !ui.overlay && !ui.reviewing ? renderGameOver(ui) : ''}
    <input type="file" id="import-file" accept=".json" hidden />`;
  const wrap = ui.root.querySelector('.mapwrap') as HTMLElement;
  if (ui.scroll) {
    wrap.scrollLeft = ui.scroll.left;
    wrap.scrollTop = ui.scroll.top;
  } else if (world.scenario.focus && world.map) {
    // Centre the battle in the open part of the screen, between the side panels.
    const m = mapMargins(ui);
    const [x, y] = geo(world).center(lonLatToHex(world.map, world.scenario.focus[0], world.scenario.focus[1]));
    wrap.scrollLeft = (x + PAD) * ui.zoom - m.l - (wrap.clientWidth - m.l - m.r) / 2;
    wrap.scrollTop = (y + PAD) * ui.zoom - m.t - (wrap.clientHeight - m.t - m.b) / 2;
  }
  ui.scroll = null;
  renderStatus(ui);
}

function renderTopBar(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const sc = score(world, game);
  const need = world.scenario.scoring.germanVictoryAt;
  const pct = Math.max(0, Math.min(100, (sc.total / need) * 100));
  const turns = world.scenario.turns;
  const arrivals = new Set(game.units.filter((u) => u.side === viewer(game) && !u.onMap && u.steps > 0).map((u) => u.arrivesTurn));
  const enemyArrivals = new Set(game.units.filter((u) => u.side !== viewer(game) && !u.onMap && u.steps > 0).map((u) => u.arrivesTurn));
  const from = Math.max(1, Math.min(game.turn - 1, turns - 5));
  const track = Array.from({ length: Math.min(6, turns) }, (_, i) => from + i).map((t) => {
    const cls = t === game.turn ? 'now' : t < game.turn ? 'past' : '';
    const marks = `${arrivals.has(t) ? '<i class="mk own" title="Your reinforcements arrive"></i>' : ''}${enemyArrivals.has(t) ? '<i class="mk foe" title="Enemy reinforcements expected"></i>' : ''}`;
    return `<span class="d ${cls}">${dateOf(world, t)}${marks}</span>`;
  }).join('');
  const idx = PHASES.findIndex((p) => p.id === game.phase);
  const pts = `${sc.total >= 0 ? '+' : ''}${sc.total}`;
  const goalText = viewer(game) === 'german'
    ? `Score ${pts} · you need +${need} when turn ${turns} ends`
    : `Germany ${pts} · hold it to +${world.scenario.scoring.alliedVictoryAt} or less by turn ${turns}`;
  return `<header class="topbar">
    <h1>${world.scenario.name}</h1>
    <div class="track">${track}<span class="muted">· turn ${game.turn} of ${turns}</span></div>
    <ol class="stepper">${PHASES.map((p, i) => `<li class="${i < idx ? 'done' : i === idx ? 'now' : ''}" title="${p.help}"><span>${i + 1}</span>${p.label}</li>`).join('')}</ol>
    <button class="goalbar" data-action="score" title="Click for the score breakdown. Now: ${sc.grade}.">
      <span class="side-chip" style="--side:${sideColor(world, viewer(game))}">${sideName(world, viewer(game))}</span>
      <span>${goalText}</span>
      <span class="bar"><span style="width:${pct}%"></span></span>
      <span class="why">${ui.scoreOpen ? '▴' : '▾'}</span>
    </button>
    <button class="ghost" data-action="fullscreen" title="${document.fullscreenElement ? 'Leave full screen (Esc)' : 'Fill the whole screen'}">${document.fullscreenElement ? '⤡' : '⤢'}</button>
    <button class="ghost" data-action="howto">How to play</button>
    <div class="menu-wrap">
      <button class="ghost" data-action="menu" aria-label="Menu">Menu</button>
      ${ui.menu ? `<div class="menu">
        <button data-action="log">${ui.log ? 'Hide' : 'Show'} battle log</button>
        <button data-action="supply">${ui.showSupply ? 'Hide' : 'Show'} supply</button>
        ${ui.aiReport ? '<button data-action="show-report">What the enemy did last turn</button>' : ''}
        <button data-action="fog">Fog of war: ${ui.fog ? 'on' : 'off'}</button>
        <button data-action="export">Export save</button>
        <button data-action="import">Import save</button>
        <button data-action="new" class="${ui.confirmNew ? 'danger' : ''}">${ui.confirmNew ? 'Click again to quit this game' : 'New game'}</button>
      </div>` : ''}
    </div>
  </header>`;
}

// Sides on 10 May 1940, for the Europe map and the land beyond the battle.
const SIDE_1940: Record<string, { fill: string; label: string }> = {
  axis: { fill: '#a9b896', label: 'Germany and its allies' },
  occupied: { fill: '#c4b8a4', label: 'Occupied by Germany' },
  allied: { fill: '#a8b8d2', label: 'Allies' },
  soviet: { fill: '#d4b0a8', label: 'Soviet Union (neutral for now)' },
};

// Europe beyond the battle: muted coast, nearby borders and 1940 names, with the battle area framed.
function renderContext(w: number, h: number): string {
  const e = EUROPE;
  const out = [`<rect x="${-PAD}" y="${-PAD}" width="${w + 2 * PAD}" height="${h + 2 * PAD}" fill="#c9dbe2"/>`,
    `<path d="${e.land}" fill="#e4ddca" stroke="#a9bcc4" stroke-width=".8" pointer-events="none"/>`,
    ...Object.entries(e.countries).map(([k, d]) => `<path d="${d}" fill="${SIDE_1940[k].fill}" fill-opacity=".55" pointer-events="none"/>`),
    `<path d="${e.borders}" fill="none" stroke="#a89c84" stroke-width=".8" stroke-dasharray="3 2" pointer-events="none"/>`,
    // Outside the battle: hatched, so it reads as "not in play" at a glance.
    `<clipPath id="ctxland"><path d="${e.land}"/></clipPath>`,
    `<rect x="${-PAD}" y="${-PAD}" width="${w + 2 * PAD}" height="${h + 2 * PAD}" fill="url(#outhatch)" clip-path="url(#ctxland)" pointer-events="none"/>`];
  const inView = (x: number, y: number) => x > -PAD && x < w + PAD && y > -PAD && y < h + PAD && !(x > -5 && x < w + 5 && y > -5 && y < h + 5);
  for (const l of e.labels) if (inView(l.at[0], l.at[1])) out.push(`<text class="ctx-label s${l.size}" x="${l.at[0]}" y="${l.at[1]}">${l.name}</text>`);
  for (const c of e.cities) if (inView(c.at[0], c.at[1])) out.push(`<g class="ctx-city" pointer-events="none"><circle cx="${c.at[0]}" cy="${c.at[1]}" r="1.6"/><text x="${c.at[0]}" y="${c.at[1] + 6}">${c.name}</text></g>`);
  out.push(`<rect class="ctx-frame" x="0" y="0" width="${w}" height="${h}"/>`);
  return out.join('');
}

// The whole of Europe in 1940, with this battle outlined and the war's other fronts marked as battles to come.
function renderEurope(ui: UI): string {
  const world = ui.world!, game = ui.game!, g = geo(world), e = EUROPE;
  const [x0, y0, w, h] = e.bounds;
  // German-held ground inside the battle box, so the box shows how this battle stands right now.
  const held: string[] = [];
  for (let r = 0; r < world.rows; r++) for (let c = 0; c < world.cols; c++) {
    if (controlAt(world, game, [c, r]) !== 'german') continue;
    const [x, y] = g.center([c, r]);
    held.push(`M${(x - g.R).toFixed(0)} ${(y - g.R).toFixed(0)}h${(2 * g.R).toFixed(0)}v${(2 * g.R).toFixed(0)}h-${(2 * g.R).toFixed(0)}z`);
  }
  const big = ['London', 'Berlin', 'Rome', 'Madrid', 'Warsaw', 'Moscow', 'Vienna', 'Oslo', 'Copenhagen', 'Bern', 'Munich', 'Lyon'];
  return `<div class="overlay" data-action="europe"><div class="dialog europe" data-action="noop">
    <div class="card-h">Europe, ${dateOf(world, game.turn)} <button class="link" data-action="europe">close</button></div>
    <svg viewBox="${x0} ${y0} ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
      <defs><pattern id="euhatch" width="40" height="40" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="40" stroke="rgba(80,80,80,.13)" stroke-width="12"/></pattern></defs>
      <rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#c9dbe2"/>
      <path d="${e.land}" fill="#e4ddca" stroke="#9fb3bb" stroke-width="2"/>
      ${Object.entries(e.countries).map(([k, d]) => `<path d="${d}" fill="${SIDE_1940[k].fill}"/>`).join('')}
      <path d="${e.bordersAll}" fill="none" stroke="#8f846e" stroke-width="2.5" stroke-dasharray="9 6"/>
      <clipPath id="euland"><path d="${e.land}"/></clipPath>
      <path fill-rule="evenodd" d="M${x0} ${y0}h${w}v${h}h-${w}z M0 0v${g.height}h${g.width}v-${g.height}z" fill="url(#euhatch)" clip-path="url(#euland)"/>
      <path fill-rule="evenodd" d="M${x0} ${y0}h${w}v${h}h-${w}z M0 0v${g.height}h${g.width}v-${g.height}z" fill="rgba(60,60,60,.12)"/>
      <clipPath id="eubox"><rect x="0" y="0" width="${g.width}" height="${g.height}"/></clipPath>
      <rect x="0" y="0" width="${g.width}" height="${g.height}" fill="#b9d4df"/>
      ${world.map ? `<path d="${world.map.art.land}" fill="#f4eedc" fill-rule="evenodd" clip-path="url(#eubox)"/>` : ''}
      <path d="${held.join('')}" fill="${sideColor(world, 'german')}" fill-opacity=".45"/>
      ${e.labels.filter((l) => l.size >= 2).map((l) => `<text class="eu-label" x="${l.at[0]}" y="${l.at[1]}">${l.name}</text>`).join('')}
      ${e.cities.filter((c) => big.includes(c.name)).map((c) => `<circle cx="${c.at[0]}" cy="${c.at[1]}" r="7" fill="#6e6252"/><text class="eu-city" x="${c.at[0]}" y="${c.at[1] + 30}">${c.name}</text>`).join('')}
      ${world.scenario.places.filter((p) => p.vp >= 4).map((p) => { const [x, y] = g.center(p.hex!); return `<circle cx="${x}" cy="${y}" r="6" fill="#3b3125"/><text class="eu-city in" x="${x}" y="${y + 26}">${p.name}</text>`; }).join('')}
      <rect x="0" y="0" width="${g.width}" height="${g.height}" fill="none" stroke="#b3261e" stroke-width="7"/>
      <text class="eu-here" x="${g.width / 2}" y="${g.height + 48}">${world.scenario.name}: playing now</text>
      ${e.fronts.map((f) => `<g class="eu-front"><circle cx="${f.at[0]}" cy="${f.at[1]}" r="16"/><text x="${f.at[0]}" y="${f.at[1] + 56}">${f.name}</text><text class="when" x="${f.at[0]}" y="${f.at[1] + 96}">${f.when} · coming later</text></g>`).join('')}
    </svg>
    <div class="eu-legend">
      <span><i class="eu-sw here"></i>In play: this battle (green tint is German-held ground)</span>
      <span><i class="eu-sw out"></i>Not in play yet</span>
      ${Object.values(SIDE_1940).map((v) => `<span><i class="eu-sw" style="background:${v.fill}"></i>${v.label}</span>`).join('')}
      <span><i class="eu-sw" style="background:#e4ddca"></i>Neutral</span>
      <span><i class="eu-sw front"></i>Other battles, coming in a later version</span>
    </div>
  </div></div>`;
}

function renderMap(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const g = geo(world);
  const z = ui.zoom;
  const sel = ui.selected ? game.units.find((u) => u.id === ui.selected) : undefined;
  const reach = sel && game.phase !== 'combat' && game.phase !== 'command' && sel.movesLeft > 0 ? reachableHexes(world, game, sel) : new Map();
  const visible = visibleIds(ui);
  // A selected group shows every hex at least one of its units can reach.
  const groupReach = new Set<string>();
  if (!sel && ui.group.size && (game.phase === 'move' || game.phase === 'exploit')) {
    for (const id of ui.group) {
      const u = game.units.find((x) => x.id === id && x.onMap && x.movesLeft > 0);
      if (u) for (const k of reachableHexes(world, game, u).keys()) groupReach.add(k);
    }
  }
  const selMech = !!sel && reach.size > 0 && !!world.rules.river.mechanizedNeedBridge && !!world.rules.unitTypes[sel.type].exploits;
  const supplied = ui.showSupply ? suppliedHexes(world, game, viewer(game)) : null;
  const targetIni = ui.targeting ? world.rules.initiatives.find((i) => i.id === ui.targeting) : undefined;
  const targets = new Set(targetIni ? initiativeTargets(world, game, targetIni).map(hexKey) : []);
  const attackable = new Set<string>();
  if (game.phase === 'combat') {
    for (const e of liveUnits(game, enemyOf(viewer(game)))) if (visible.has(e.id) && eligibleAttackers(world, game, e).length) attackable.add(e.id);
  }
  const o: string[] = [];
  o.push(`<svg class="map" width="${((g.width + 2 * PAD) * z).toFixed(0)}" height="${((g.height + 2 * PAD) * z).toFixed(0)}" viewBox="${-PAD} ${-PAD} ${(g.width + 2 * PAD).toFixed(1)} ${(g.height + 2 * PAD).toFixed(1)}" xmlns="http://www.w3.org/2000/svg">`);
  o.push(`<defs><pattern id="outhatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="rgba(120,120,120,.10)"/><line x1="0" y1="0" x2="0" y2="6" stroke="rgba(90,90,90,.16)" stroke-width="1.6"/></pattern></defs>`);
  o.push(`<defs><marker id="arrow" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#b3261e"/></marker></defs>`);
  o.push(renderContext(g.width, g.height));
  o.push(`<rect width="${g.width}" height="${g.height}" fill="#b9d4df"/>`);
  o.push(`<clipPath id="battlebox"><rect width="${g.width}" height="${g.height}"/></clipPath>`);
  if (world.map) o.push(`<path d="${world.map.art.land}" fill="#efe8d4" fill-rule="evenodd" stroke="#9fb7c2" stroke-width=".6" clip-path="url(#battlebox)"/>`);
  for (let r = 0; r < world.rows; r++) {
    for (let c = 0; c < world.cols; c++) {
      const hex: Hex = [c, r];
      const t = terrainAt(world, hex);
      if (t.impassable) continue;
      const [x, y] = g.center(hex);
      const key = hexKey(hex);
      const fill = t.char === '.' ? 'transparent' : t.color;
      o.push(`<polygon data-hex="${key}" class="hex" points="${hexPoints(x, y, g.R)}" fill="${fill}"/>`);
      if (reach.has(key)) {
        const ns = sel && !supplied0(world, game, sel.side).has(key);
        o.push(`<polygon class="reach${ns ? ' ns' : ''}" points="${hexPoints(x, y, g.R * 0.86)}"/>`);
        const mark = sel ? reachMark(world, game, sel, hex, visible) : '';
        if (mark === 'attack') o.push(`<text class="rmark atk" x="${x}" y="${y + 1.2}">⚔<title>From here it can attack</title></text>`);
        if (mark === 'river') o.push(`<g class="rmark-riv" pointer-events="none"><circle cx="${x}" cy="${y}" r="1.9"/><path d="M${x - 1.3} ${y + 1.3}L${x + 1.3} ${y - 1.3}"/></g>`);
      }
      else if (groupReach.has(key)) o.push(`<polygon class="reach grp" points="${hexPoints(x, y, g.R * 0.86)}"/>`);
      if (targets.has(key)) o.push(`<polygon class="tgt" points="${hexPoints(x, y, g.R * 0.86)}"/>`);
      if (supplied && !supplied.has(key)) o.push(`<polygon class="nosup" points="${hexPoints(x, y, g.R)}"/>`);
      if (t.char === 'F') o.push(`<g class="deco" fill="#7f9c6c"><circle cx="${x - 1.6}" cy="${y - 0.8}" r="1.3"/><circle cx="${x + 1.4}" cy="${y - 1.4}" r="1.1"/><circle cx="${x + 0.3}" cy="${y + 1.2}" r="1.3"/></g>`);
      if (t.char === 'H') o.push(`<path class="deco" d="M${x - 3} ${y + 1.2} l1.6 -2 l1.2 1.2 l1.1 -1.6 l2.1 2.4" fill="none" stroke="#9c8a5c" stroke-width=".5"/>`);
      if (t.char === 'X') o.push(`<path class="deco" d="M${x - 3.2} ${y + 2} h6.4" stroke="#5f584f" stroke-width=".9" stroke-dasharray=".9 .6"/>`);
    }
  }
  if (world.map) o.push(`<path d="${world.map.art.borders}" fill="none" stroke="#8a7f6c" stroke-width=".55" stroke-dasharray="2 1.4" pointer-events="none"/>`);
  // Territory: German-held ground is tinted, and a front line runs where control changes.
  const front: string[] = [];
  for (let r = 0; r < world.rows; r++) {
    for (let c = 0; c < world.cols; c++) {
      const side = controlAt(world, game, [c, r]);
      if (!side) continue;
      const [x, y] = g.center([c, r]);
      if (side === 'german') o.push(`<polygon class="terr" points="${hexPoints(x, y, g.R)}" fill="${sideColor(world, 'german')}"/>`);
      for (const n of neighbors([c, r], world.cols, world.rows)) {
        const other = controlAt(world, game, n);
        if (!other || other === side || hexKey(n) < hexKey([c, r])) continue;
        const [x2, y2] = g.center(n);
        const mx = (x + x2) / 2, my = (y + y2) / 2, dx = x2 - x, dy = y2 - y, L = Math.hypot(dx, dy);
        const px = (-dy / L) * g.R * 0.52, py = (dx / L) * g.R * 0.52;
        front.push(`M${(mx + px).toFixed(2)} ${(my + py).toFixed(2)}L${(mx - px).toFixed(2)} ${(my - py).toFixed(2)}`);
      }
    }
  }
  // Rivers on hex edges, with bridges.
  for (const [key, name] of world.riverEdges) {
    const [a, b] = key.split('|').map((s) => s.split(',').map(Number) as Hex);
    const [x1, y1] = g.center(a), [x2, y2] = g.center(b);
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy);
    const px = (-dy / L) * g.R * 0.5, py = (dx / L) * g.R * 0.5;
    o.push(`<line class="river" x1="${(mx + px).toFixed(2)}" y1="${(my + py).toFixed(2)}" x2="${(mx - px).toFixed(2)}" y2="${(my - py).toFixed(2)}"><title>${name}</title></line>`);
    const built = game.bridgesBuilt.includes(key), blown = game.bridgesBlown.includes(key), orig = world.bridges.has(key);
    // With a tank or motorised unit selected, rivers it can't cross near it turn red.
    if (selMech && !built && (!orig || blown) && (reach.has(hexKey(a)) || reach.has(hexKey(b)) || sameHex(a, sel!.hex) || sameHex(b, sel!.hex))) {
      o.push(`<line class="river-block" x1="${(mx + px).toFixed(2)}" y1="${(my + py).toFixed(2)}" x2="${(mx - px).toFixed(2)}" y2="${(my - py).toFixed(2)}"><title>${name}: no bridge, tanks and trucks can't cross or attack here</title></line>`);
    }
    if (built) o.push(`<line class="pontoon" x1="${mx - dx * 0.18}" y1="${my - dy * 0.18}" x2="${mx + dx * 0.18}" y2="${my + dy * 0.18}"/>`);
    else if (orig && !blown) o.push(`<line class="bridge" x1="${mx - dx * 0.16}" y1="${my - dy * 0.16}" x2="${mx + dx * 0.16}" y2="${my + dy * 0.16}"/>`);
    else if (orig && blown) o.push(`<path class="blown" d="M${mx - 1} ${my - 1} l2 2 M${mx + 1} ${my - 1} l-2 2"/>`);
  }
  if (targetIni?.effect === 'buildBridge') {
    const edges = new Set([...targets].flatMap((k) => pontoonEdges(world, game, k.split(',').map(Number) as Hex)));
    for (const key of edges) {
      const [a, b] = key.split('|').map((s) => s.split(',').map(Number) as Hex);
      const [x1, y1] = g.center(a), [x2, y2] = g.center(b);
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1;
      o.push(`<line class="pontoon-preview" x1="${mx - dx * 0.3}" y1="${my - dy * 0.3}" x2="${mx + dx * 0.3}" y2="${my + dy * 0.3}" pointer-events="none"/>`);
    }
  }
  // The selected unit's supply route: green back to where supply comes from, or red to where it breaks.
  if (sel && sel.side === viewer(game)) {
    const route = sel.inSupply ? { path: supplyPath(world, game, sel.side, sel.hex), block: undefined as Hex | undefined } : cutOffReason(world, game, sel.side, sel.hex);
    if (route.path.length > 1) {
      const pts = route.path.map((h) => g.center(h).map((v) => v.toFixed(1)).join(',')).join(' ');
      o.push(`<polyline class="supline ${sel.inSupply ? 'ok' : 'cut'}" points="${pts}" pointer-events="none"/>`);
      const end = route.path[route.path.length - 1];
      if (sel.inSupply) { const [ex, ey] = g.center(end); o.push(`<circle class="supsrc" cx="${ex}" cy="${ey}" r="1.6" pointer-events="none"><title>Supply comes from here</title></circle>`); }
    }
    if (route.block) { const [bx, by] = g.center(route.block); o.push(`<text class="supblock" x="${bx}" y="${by + 1.6}" pointer-events="none">✕</text>`); }
  }
  if (front.length) o.push(`<path class="front" d="${front.join('')}"><title>Front line</title></path>`);
  for (const e of game.effects) {
    if (e.kind !== 'focus' || !e.hex || e.owner !== viewer(game)) continue;
    const [x, y] = g.center(e.hex);
    o.push(`<g class="focus" pointer-events="none"><circle cx="${x}" cy="${y}" r="${g.km * 1.6}"/></g>`);
  }
  // Arrows for the enemy moves you could see during its last turn.
  if (ui.aiReport && (game.phase === 'command' || game.phase === 'move')) {
    for (const m of ui.aiReport.moves) {
      if (!visible.has(m.unitId)) continue;
      const [x1, y1] = g.center(m.from), [x2, y2] = g.center(m.to);
      const L = Math.hypot(x2 - x1, y2 - y1);
      if (L < 1) continue;
      const ex = x2 - ((x2 - x1) / L) * g.R * 0.75, ey = y2 - ((y2 - y1) / L) * g.R * 0.75;
      o.push(`<line class="aimove" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" marker-end="url(#arrow)"/>`);
    }
  }
  // Fighter cover: your own umbrellas, and enemy ones over units you can see.
  for (const e of game.effects) {
    if (e.kind !== 'fighterCover' || !e.hex) continue;
    const coverer = unitAt(game, e.hex);
    if (e.owner !== viewer(game) && !(coverer && visible.has(coverer.id))) continue;
    const [x, y] = g.center(e.hex);
    o.push(`<circle class="cover" cx="${x}" cy="${y}" r="${g.km * ((e.bonus ?? 3) + 0.5)}" stroke="${sideColor(world, e.owner)}"><title>${e.name}: enemy air strikes inside may be turned back</title></circle>`);
  }
  // Last-seen markers: enemy units that slipped out of sight in the last turn.
  if (ui.fog && !game.gameOver) {
    const mine = liveUnits(game, viewer(game));
    for (const e of liveUnits(game, enemyOf(viewer(game)))) if (visible.has(e.id)) ui.ghosts.set(e.id, { hex: [...e.hex] as Hex, turn: game.turn });
    for (const [id, gh] of ui.ghosts) {
      const real = game.units.find((u) => u.id === id);
      const cleared = mine.some((m) => distance(m.hex, gh.hex) <= 1) && !visible.has(id);
      if (!real?.onMap || game.turn - gh.turn > 1 || cleared || unitAt(game, gh.hex)?.side === viewer(game)) { ui.ghosts.delete(id); continue; }
      if (visible.has(id)) continue;
      const [x, y] = g.center(gh.hex);
      const s2 = g.km * 0.74;
      o.push(`<g class="ghost-unit" pointer-events="none"><rect x="${x - s2 / 2}" y="${y - s2 / 2}" width="${s2}" height="${s2}" rx="1.4" stroke="${sideColor(world, real.side)}"/><text x="${x}" y="${y + 1}">?</text><title>${real.name} was last seen here (${dateOf(world, gh.turn)})</title></g>`);
    }
  }
  for (const u of liveUnits(game)) {
    if (!visible.has(u.id)) continue;
    o.push(renderUnit(ui, u, sel?.id === u.id || ui.target === u.id || ui.attackers.has(u.id) || ui.group.has(u.id), attackable.has(u.id)));
  }
  // Cities and objectives, drawn over the counters so names stay readable.
  if (world.map) {
    for (const c of world.map.cities) {
      const [x, y] = g.center(c.hex as Hex);
      const place = placeAt(world, c.hex as Hex);
      if (place) {
        const owner = game.owners[hexKey(place.hex!)];
        o.push(`<g pointer-events="none"><circle cx="${x}" cy="${y - g.R * 0.62}" r="1.3" fill="${sideColor(world, owner)}" stroke="#fff" stroke-width=".45"/>
          <text class="city obj" x="${x}" y="${y + g.R + 0.6}">${c.name} · ${place.vp}${earlyOpen(world, game, place) ? ` ⏱+${place.early!.vp}` : ''}</text></g>`);
      } else {
        o.push(`<text class="city" x="${x}" y="${y + g.R + 0.6}" pointer-events="none">${c.name}</text>`);
      }
    }
  }
  if (ui.lastOutcome?.hexVacated) {
    const [x, y] = g.center(ui.lastOutcome.hexVacated);
    o.push(`<polygon class="vacated" points="${hexPoints(x, y, g.R * 0.86)}" pointer-events="none"/>`);
  }
  o.push('</svg>');
  return o.join('');
}

const BADGES = {
  supply: { color: '#d9534f', text: 'Red dot: out of supply. Half attack and moves; loses a step after 2 turns cut off. Reopen a route to your map edge or a held city.' },
  disrupt: { color: '#e0a526', text: 'Yellow dot: disrupted by an air strike. Half attack until its side\'s next turn, and easier to hit.' },
  digIn: { color: '#3fa66b', text: 'Green dot: dug in. Harder to attack this turn.' },
  rail: { color: '#7b61ff', text: 'Purple dot: can move by rail this turn.' },
  danger: { color: '#6a1b9a', text: 'Purple dot: in danger. Enemy units close by could attack it at bad odds next turn' },
  exposed: { color: '#f08a24', text: 'Orange dot: out on a limb. No friendly unit within 2 hexes, so it is easy to surround and cut off. Bring infantry up or pull it back.' },
  reserve: { color: '#5bc0eb', text: 'Light blue dot: in reserve. A tank or motorised unit that held back last turn, so friendly units next to it defend at odds one step better until it is used.' },
};

// Out on a limb: one of the viewer's own units with no friend within 2 hexes, standing on enemy ground
// (past the front line). Uses only what the player can see.
function lonely(world: World, game: GameState, u: Unit): boolean {
  if (u.side !== viewer(game) || world.rules.unitTypes[u.type].movement === 0 || world.rules.unitTypes[u.type].hq) return false;
  if (liveUnits(game, u.side).some((f) => f.id !== u.id && !world.rules.unitTypes[f.type].hq && distance(f.hex, u.hex) <= 2)) return false;
  return controlAt(world, game, u.hex) === enemyOf(u.side);
}

// Could this unit of the player's be destroyed next turn? Counts the attack of seen enemy units within 2 hexes
// against its defence, and whether it has anywhere to retreat to.
function danger(world: World, game: GameState, u: Unit): string {
  if (u.side !== viewer(game) || world.rules.unitTypes[u.type].movement === 0) return '';
  const seen = visibleEnemies(world, game, u.side);
  const foes = liveUnits(game, enemyOf(u.side)).filter((e) => seen.has(e.id) && distance(e.hex, u.hex) <= 2 && !world.rules.unitTypes[e.type].hq);
  if (!foes.some((e) => distance(e.hex, u.hex) === 1)) return '';
  const att = foes.reduce((s2, e) => s2 + attackStrength(world, e, game), 0);
  const def = Math.max(0.5, defenseStrength(world, u)) * (1 + terrainAt(world, u.hex).defenseShift * 0.5);
  const ratio = att / def;
  const escape = neighbors(u.hex, world.cols, world.rows).some((n) => !unitAt(game, n) && !terrainAt(world, n).impassable && !foes.some((e) => distance(e.hex, n) <= 1));
  if (ratio >= 3) return ` (about ${Math.floor(ratio)}:1 against it)`;
  if (ratio >= 1.5 && !escape) return ': it has no room to retreat, so a lost fight destroys it';
  return '';
}

function earlyOpen(world: World, game: GameState, p: Place): boolean {
  return !!p.early && game.turn <= p.early.by && !game.early?.includes(p.name);
}

function unitBadges(world: World, game: GameState, u: Unit) {
  const out: { color: string; text: string }[] = [];
  if (!u.inSupply) {
    const r = world.rules.supply;
    const step = Math.max(1, r.turnsCutOffBeforeStepLoss - u.turnsCutOff), give = (r.surrenderAfterTurns ?? 99) - u.turnsCutOff;
    out.push({ ...BADGES.supply, text: `${BADGES.supply.text} Cut off ${u.turnsCutOff} turn${u.turnsCutOff === 1 ? '' : 's'} so far: loses a step in ${step} turn${step > 1 ? 's' : ''}${give < 9 ? `, surrenders in ${Math.max(1, give)}` : ''} unless relieved.` });
  }
  if (lonely(world, game, u)) out.push(BADGES.exposed);
  const d = danger(world, game, u);
  if (d) out.push({ ...BADGES.danger, text: `${BADGES.danger.text}${d}. Pull it back, put a friend beside it, or dig in.` });
  if (hasEffect(game, 'disrupt', u.id)) out.push(BADGES.disrupt);
  if (hasEffect(game, 'digIn', u.id)) out.push(BADGES.digIn);
  if (hasEffect(game, 'rail', u.id)) out.push(BADGES.rail);
  if (u.reserve) out.push(BADGES.reserve);
  return out;
}

function hqNote(world: World, u: Unit): string {
  return world.rules.unitTypes[u.type].hq ? 'Headquarters: a moving supply depot. If it is destroyed or cut off, your side gets 1 less command point each turn. A destroyed one is rebuilt once, 2 turns later, at a safe city.' : '';
}

function movesNote(world: World, game: GameState, u: Unit, m: number): string {
  if (world.rules.unitTypes[u.type].movement === 0) return 'fortress, never moves';
  if (u.side !== viewer(game) || game.phase === 'command') return 'per turn';
  if (m > 0) return 'left this turn';
  return game.phase === 'combat' ? 'no moving while attacking' : 'already moved';
}

function unitSummary(world: World, game: GameState, u: Unit): string {
  const n = unitNums(world, game, u);
  const type = world.rules.unitTypes[u.type];
  return [`${u.name} (${type.name.toLowerCase()}, ${u.quality})`,
    `Attack ${n.a} · Defence ${n.d} · Moves ${n.m} (${movesNote(world, game, u, n.m)})`,
    `Strength ${u.steps} of ${type.maxSteps}`,
    hqNote(world, u),
    ...unitBadges(world, game, u).map((b) => b.text)].join('\n');
}

function renderUnit(ui: UI, u: Unit, highlighted: boolean, attackable: boolean): string {
  const world = ui.world!, game = ui.game!;
  const g = geo(world);
  const [x, y] = g.center(u.hex);
  const s = g.km * 0.74;
  const type = world.rules.unitTypes[u.type];
  const mine = u.side === viewer(game);
  const spent = mine && ((game.phase === 'combat' && u.hasAttacked) || ((game.phase === 'move' || game.phase === 'exploit') && u.movesLeft === 0));
  const n = unitNums(world, game, u);
  const pips = Array.from({ length: type.maxSteps }, (_, i) =>
    `<circle cx="${x - (type.maxSteps - 1) * 0.75 + i * 1.5}" cy="${y + s / 2 - 1}" r=".5" fill="${i < u.steps ? '#fff' : 'rgba(255,255,255,.3)'}"/>`).join('');
  const badges = unitBadges(world, game, u);
  const spot = ui.tutorial !== null && COACH[ui.tutorial]?.spot === u.id;
  return `<g data-hex="${hexKey(u.hex)}" class="unit ${mine ? 'mine' : 'foe'} ${spent ? 'spent' : ''} ${spot ? 'spot' : ''}">
    ${attackable ? `<polygon class="attackable" points="${hexPoints(x, y, g.R * 0.92)}"/>` : ''}
    ${!u.inSupply ? `<polygon class="pocket" points="${hexPoints(x, y, g.R * 0.97)}"/>` : ''}
    <rect x="${x - s / 2}" y="${y - s / 2}" width="${s}" height="${s}" rx="1.4" fill="${sideColor(world, u.side)}" class="chip ${highlighted ? 'sel' : ''}"/>
    <svg x="${x - 2.1}" y="${y - s / 2 + 0.3}" width="4.2" height="4.2" viewBox="0 0 24 24" color="#fff" style="--chip:${sideColor(world, u.side)}">${UNIT_ICONS[u.type] ?? ''}</svg>
    <text class="nums" x="${x}" y="${y + 2}"${numsText(n).length > 5 ? ` style="font-size:${(2.3 * 5.4 / numsText(n).length).toFixed(2)}px"` : ''}>${numsText(n)}</text>
    ${pips}
    ${badges.map((b, i) => `<circle cx="${x + s / 2 - 0.4 - i * 1.6}" cy="${y - s / 2 + 0.4}" r=".8" fill="${b.color}" stroke="#fff" stroke-width=".3"><title>${b.text}</title></circle>`).join('')}
    <title>${unitSummary(world, game, u)}</title>
    <title>${u.name}</title>
  </g>`;
}

// Where the score comes from, and what pace the player needs. Each row has a key so turns can be compared.
type ScoreRow = [string, number, string];
function scoreRows(world: World, game: GameState): ScoreRow[] {
  const sc = world.scenario.scoring;
  const rows: ScoreRow[] = [];
  const taken = world.scenario.places.filter((p) => game.owners[hexKey(p.hex!)] !== p.owner);
  for (const p of taken) rows.push([`${p.name} ${game.owners[hexKey(p.hex!)] === 'german' ? 'held by Germany' : 'retaken by the Allies'}`, game.owners[hexKey(p.hex!)] === 'german' ? p.vp : -p.vp, `place:${p.name}`]);
  for (const p of world.scenario.places) if (p.early && game.early?.includes(p.name)) rows.push([`${p.name} taken ahead of schedule (tempo bonus, kept)`, p.early.vp, `early:${p.name}`]);
  const sp = stepPoints(world, game);
  const capped = sc.maxStepPoints !== undefined && sp >= sc.maxStepPoints;
  rows.push([`Allied strength destroyed: ${game.stepsLost.allied} step${game.stepsLost.allied === 1 ? '' : 's'}${capped ? ` (counts up to ${sc.maxStepPoints}: breakthroughs matter more)` : ''}`, sp, 'steps:a']);
  const gp = Math.min(game.stepsLost.german, sc.maxStepPoints ?? 999);
  rows.push([`German strength destroyed: ${game.stepsLost.german} step${game.stepsLost.german === 1 ? '' : 's'}${sc.maxStepPoints !== undefined && gp >= sc.maxStepPoints ? ` (counts up to ${sc.maxStepPoints})` : ''}`, -gp, 'steps:g']);
  if (game.evacuatedSteps) rows.push([`Allied strength evacuated by sea: ${game.evacuatedSteps}`, -Math.floor(game.evacuatedSteps / 2), 'evac']);
  const pb = sc.pocketBonus ?? 2;
  if (game.pocketed?.allied) rows.push([`Allied units surrendered in pockets: ${game.pocketed.allied} (bonus)`, game.pocketed.allied * pb, 'pocket:a']);
  if (game.pocketed?.german) rows.push([`German units surrendered in pockets: ${game.pocketed.german} (bonus)`, -game.pocketed.german * pb, 'pocket:g']);
  for (const s2 of world.scenario.surrender ?? []) if (game.surrendered?.includes(s2.nation)) rows.push([`${s2.name ?? s2.nation} surrendered`, s2.vp, `surr:${s2.nation}`]);
  (game.bonus ?? []).forEach((b, i) => rows.push([`${b.label} (${sideName(world, b.side)})`, b.side === 'german' ? b.points : -b.points, `bonus:${i}`]));
  return rows;
}

// What changed in the score between two moments, in plain words: "Sedan held by Germany +1".
function scoreDiff(before: ScoreRow[], after: ScoreRow[]): string[] {
  const b = new Map(before.map((r) => [r[2], r])), a = new Map(after.map((r) => [r[2], r]));
  const out: string[] = [];
  const short = (key: string, label: string) => key.startsWith('steps:') ? (key === 'steps:a' ? 'Allied strength destroyed' : 'German strength destroyed')
    : key.startsWith('pocket:') ? (key === 'pocket:a' ? 'Allied units surrendered in a pocket' : 'German units surrendered in a pocket') : label.replace(/ \(.*\)$/, '');
  for (const key of new Set([...b.keys(), ...a.keys()])) {
    const d = (a.get(key)?.[1] ?? 0) - (b.get(key)?.[1] ?? 0);
    if (!d) continue;
    const label = a.get(key)?.[0] ?? (key.startsWith('place:') ? `${key.slice(6)} back in its owner's hands` : b.get(key)![0]);
    out.push(`${short(key, label)} ${d > 0 ? '+' : '−'}${Math.abs(d)}`);
  }
  return out;
}

function renderScore(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const sc = score(world, game), s = world.scenario.scoring;
  const left = Math.max(0, world.scenario.turns - game.turn + 1);
  const ger = viewer(game) === 'german';
  const gap = ger ? s.germanVictoryAt - sc.total : sc.total - s.alliedVictoryAt;
  const pace = gap <= 0
    ? (ger ? `You are on course to win. Hold on to what you have: cities can be retaken.` : `You are on course to win. Keep Germany at +${s.alliedVictoryAt} or less.`)
    : (ger ? `You need ${gap} more point${gap > 1 ? 's' : ''} in ${left} turn${left > 1 ? 's' : ''}: about ${Math.ceil(gap / Math.max(1, left))} a turn. Cities are the fastest way.`
           : `Germany is ${gap} point${gap > 1 ? 's' : ''} over your limit. Retake cities or destroy German units.`);
  return `<div class="card"><div class="card-h">Score ${sc.total >= 0 ? '+' : ''}${sc.total} <button class="link" data-action="score">close</button></div>
    <table class="obj">${scoreRows(world, game).map(([t, v]) => `<tr><td>${t}</td><td class="num">${v >= 0 ? '+' : '−'}${Math.abs(v)}</td></tr>`).join('')}</table>
    <div class="small"><b>${pace}</b></div>
    <div class="small muted">Germany wins at +${s.germanVictoryAt} or more, the Allies at +${s.alliedVictoryAt} or less, counted after turn ${world.scenario.turns}.</div></div>`;
}

// Side cards fold away outside the Orders step so they cover less map; a click opens or closes them for good.
function cardOpen(ui: UI, k: string): boolean {
  if (k in ui.cards) return ui.cards[k];
  return ui.game!.phase === 'command';
}

function foldCard(ui: UI, k: string, title: string, body: string): string {
  const open = cardOpen(ui, k);
  return `<div class="card fold"><button class="card-h fold-h" data-action="card" data-card="${k}">${title}<span>${open ? '▴' : '▾'}</span></button>${open ? body : ''}</div>`;
}

function renderGoal(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const s = world.scenario.scoring;
  const me = viewer(game), them = enemyOf(me);
  const mine = planOf(world, game, me), theirs = planOf(world, game, them);
  const myObj = game.objectives?.find((o) => o.source === `plan:${me}`);
  const extra = (game.objectives ?? []).filter((o) => o.side === me && !o.source.startsWith('plan:'));
  const planHtml = mine ? `<div class="small plan-line">🔒 <b>Your plan: ${mine.name}.</b> ${myObj ? `${objText(world, myObj)}${myObj.done ? (myObj.done === 'won' ? ' <b>Done.</b>' : ' <span class="warn">Missed.</span>') : ''}` : ''}</div>
    ${extra.map((o) => `<div class="small plan-line">⏳ ${o.source}: ${objText(world, o)}${o.done ? (o.done === 'won' ? ' <b>Done.</b>' : ' Missed.') : ''}</div>`).join('')}
    <div class="small muted">Enemy plan: ${theirs ? (game.planRevealed?.[them] ? `<b>${theirs.name}</b>. ${theirs.blurb}` : 'unknown. It shows when it reaches its goal, fails, or shows itself on the map.') : 'none'}</div>` : '';
  return foldCard(ui, 'goal', 'Your goal', `<div class="small">${world.scenario.sides[viewer(game)].goal}</div>
    ${planHtml}
    <div class="small muted">Germany wins at +${s.germanVictoryAt} or more, the Allies at +${s.alliedVictoryAt} or less; anything in between is a draw. Losing your own units costs points too.</div>`);
}

function renderOrders(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  if (game.gameOver) return '';
  if (ui.targeting) {
    const t = world.rules.initiatives.find((i) => i.id === ui.targeting)!;
    return `<div class="card hot"><div class="card-h">${t.name}: pick a target</div><div class="small">${t.description}</div>
      <div class="small muted">Click a purple hex on the map.</div><button data-action="cancel-target">Cancel</button></div>`;
  }
  const mine = game.effects.filter((e) => e.owner === viewer(game));
  if (game.phase !== 'command') {
    const pont = viewer(game) === 'german' ? game.bridgesBuilt.length : 0;
    if (!mine.length && !pont) return '';
    return `<div class="card"><div class="card-h">Orders in effect</div>${mine.map((e) => `<div class="small">${e.name}${e.unitId ? `: ${game.units.find((u) => u.id === e.unitId)?.name ?? ''}` : ''}</div>`).join('')}${pont ? `<div class="small">Pontoon bridges: ${pont} (black bars on rivers)</div>` : ''}</div>`;
  }
  if (game.side !== viewer(game)) return '';
  const list = availableInitiatives(world, game);
  const cp = game.commandPoints[viewer(game)];
  return `<div class="card"><div class="card-h">Orders <span class="cp">${Array.from({ length: world.rules.command.maxBanked }, (_, i) => `<i class="${i < cp ? 'on' : ''}"></i>`).join('')} ${cp} point${cp === 1 ? '' : 's'}</span></div>
    ${list.map(({ initiative: i, canPlay, reason }) => canPlay
      ? `<div class="order" data-ini="${i.id}"><div class="order-h"><b>${i.name}</b>${costChip(game, i)}</div><div class="small muted">${i.description}</div>
         <button data-action="play">${i.target === 'none' ? 'Play' : 'Choose target'}</button></div>`
      : `<div class="order off" title="${reason}"><div class="order-h"><span>${i.name} <em>· ${(reason ?? '').toLowerCase()}</em></span>${costChip(game, i)}</div></div>`).join('')}
  </div>`;
}

function costChip(game: GameState, i: Initiative): string {
  const c = orderCost(game, i);
  const why = (game.mods ?? []).filter((m) => (m.kind === 'freeOrder' || m.kind === 'orderCost') && m.id === i.id && m.side === i.side && m.from <= game.turn && game.turn <= m.to);
  if (c < i.cost + (game.orderHeat?.[i.id]?.level ?? 0) && why.length) {
    const area = why.find((m) => m.at) ? ' (only in the area your plan or card names; elsewhere it costs the normal price)' : '';
    return `<span class="cost down" title="${why.map((m) => m.label).join(', ')}: ${c === 0 ? 'free' : 'cheaper'} this turn${area}">${c === 0 ? 'free' : `${c}↓`}</span>`;
  }
  return c > i.cost
    ? `<span class="cost up" title="Used recently: costs ${c - i.cost} more until you rest it for a turn">${c}↑</span>`
    : `<span class="cost">${c}</span>`;
}

function renderObjectives(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const places = [...world.scenario.places].sort((a, b) => b.vp - a.vp);
  return foldCard(ui, 'obj', 'Objectives', `
    <table class="obj">${places.map((p) => {
      const owner = game.owners[hexKey(p.hex!)];
      return `<tr><td>${p.name}${earlyOpen(world, game, p) ? ` <span class="muted" title="Tempo bonus: Germany gets +${p.early!.vp} more, kept for good, if it holds ${p.name} at the end of its turn by ${dateOf(world, p.early!.by)}.">⏱ +${p.early!.vp} by ${dateOf(world, p.early!.by)}</span>` : game.early?.includes(p.name) ? ' <span class="muted">⏱ bonus won</span>' : ''}</td><td class="num">${p.vp}</td><td><i class="dot" style="background:${sideColor(world, owner)}"></i>${sideName(world, owner)}</td></tr>`;
    }).join('')}</table>
    <div class="small muted">Strength destroyed: Allied ${game.stepsLost.allied}, German ${game.stepsLost.german}.${game.evacuatedSteps ? ` Evacuated by sea: ${game.evacuatedSteps} Allied strength (+${Math.floor(game.evacuatedSteps / 2)} Allies).` : ''}</div>
    ${(world.scenario.surrender ?? []).map((s) => {
      const out = game.surrendered?.includes(s.nation);
      const held = s.cities.filter((n) => { const p = world.scenario.places.find((x) => x.name === n); return p && game.owners[hexKey(p.hex!)] === 'german'; }).length;
      return `<div class="small ${out ? '' : 'muted'}">${s.name}: ${out ? `<b>surrendered</b> (+${s.vp} Germany)` : `surrenders if Germany holds ${s.need} of ${s.cities.join(', ')} (${held} now)`}</div>`;
    }).join('')}
    ${world.scenario.places.some((p) => p.name === 'Paris') ? '<div class="small muted">France asks for an armistice if Germany holds Paris and has enough points to win.</div>' : ''}`);
}

function renderActionBar(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const sel = ui.selected ? game.units.find((u) => u.id === ui.selected && u.onMap) : undefined;
  let icon = '', title = '', text = '';
  if (sel) {
    const n = unitNums(world, game, sel);
    const type = world.rules.unitTypes[sel.type];
    icon = `<span class="ab-icon" style="background:${sideColor(world, sel.side)}"><svg width="22" height="22" viewBox="0 0 24 24" color="#fff">${UNIT_ICONS[sel.type] ?? ''}</svg></span>`;
    title = `${sel.name} · Attack ${n.a} · Defence ${n.d} · Moves ${n.m} <span class="muted">(${movesNote(world, game, sel, n.m)})</span>`;
    const fx = game.effects.filter((e) => e.unitId === sel.id).map((e) => ({ disrupt: 'disrupted by air (yellow dot): half attack', digIn: 'dug in', rail: 'can move by rail', focus: '', forcedMarch: '', fighterCover: 'centre of fighter cover' })[e.kind]);
    const supply = sel.inSupply ? `${type.name}, ${sel.quality}, strength ${sel.steps} of ${type.maxSteps}, in supply (green dashed line: its supply route; supply reaches ${world.rules.supply.rangeHexes} steps from your map edge, held cities and HQs)`
      : `<b class="warn">Out of supply</b> (red dot): half attack and moves${sel.turnsCutOff ? `, cut off ${sel.turnsCutOff} turn(s), loses a step at ${world.rules.supply.turnsCutOffBeforeStepLoss}` : ''}. ${sel.side === viewer(game) ? cutOffReason(world, game, sel.side, sel.hex).text : ''}`;
    const reachNow = (game.phase === 'move' || game.phase === 'exploit') && sel.movesLeft > 0 ? reachableHexes(world, game, sel) : new Map();
    const canHit = [...reachNow.values()].some(({ hex }) => reachMark(world, game, sel, hex, visibleIds(ui)) === 'attack')
      || liveUnits(game, enemyOf(sel.side)).some((e) => visibleIds(ui).has(e.id) && distance(e.hex, sel.hex) === 1);
    const far = reachNow.size && !canHit && liveUnits(game, enemyOf(sel.side)).some((e) => visibleIds(ui).has(e.id) && distance(e.hex, sel.hex) <= 6)
      ? ` It can't reach a hex next to an enemy this turn: forests and hills cost 2 moves, crossing a river costs extra${type.exploits ? ' (and tanks need a bridge)' : ''}. Move it closer for next turn.` : '';
    const tip = game.phase === 'move' || game.phase === 'exploit'
      ? (sel.movesLeft ? `Click a gold hex to move.${far}` : 'This unit has finished moving.')
      : game.phase === 'combat' ? 'Click an enemy outlined in red next to it to attack.' : '';
    text = [supply, hqNote(world, sel), ...fx, tip, type.exploits ? 'Needs a bridge to cross rivers.' : ''].filter(Boolean).join(' · ');
  } else if (ui.group.size) {
    title = `${ui.group.size} unit${ui.group.size > 1 ? 's' : ''} selected`;
    text = 'Gold hexes show where at least one of them can go. Click a hex and they all head there together, leaders in front. Or press Hold the line: units in cities, dug in or already at the front stay put, and the rest move up behind the line without crossing rivers toward the enemy. Shift-click a unit to add or remove it.';
  } else {
    const p = PHASES.find((x) => x.id === game.phase)!;
    title = `${p.label}: ${dateOf(world, game.turn)}`;
    text = hint(ui);
  }
  return `<div class="actionbar">
    ${icon}<div class="ab-text"><div class="ab-title">${title}</div><div class="ab-sub">${ui.notice ? `<b>${ui.notice}</b> ` : ''}${text}</div></div>
    ${ui.group.size ? '<button class="ghost-btn" data-action="group-hold" title="Units in cities, dug in or already at the front stay put. The rest move up to fill gaps just behind the front, in supply, out of reach of enemy units, never crossing a river toward the enemy.">Hold the line</button><button class="ghost-btn" data-action="group-clear">Clear</button>' : ''}
    ${(game.phase === 'move' || game.phase === 'exploit') && !sel && !ui.group.size && game.side === viewer(game) ? `<span class="selbtns"><button class="ghost-btn" data-action="group-type" data-kind="tanks" title="Select every tank and motorised unit on screen that can still move. Zoom or scroll to choose which front. Then click a hex to send them all there.">Tanks on screen</button><button class="ghost-btn" data-action="group-type" data-kind="foot" title="Select every infantry unit on screen that can still move. Zoom or scroll to choose which front. Then click a hex to send them, or Hold the line.">Infantry on screen</button></span>` : ''}
    ${(game.phase === 'move' || game.phase === 'exploit') && !sel && !ui.group.size ? (() => { const n = quietUnits(world, game).length; return n ? `<button class="ghost-btn" data-action="auto" title="The computer brings up your infantry that is more than 2 hexes behind the front and spreads it along the line. Tanks and headquarters are left to you. You can undo it.">Bring up ${n} rear unit${n > 1 ? 's' : ''}</button>` : ''; })() : ''}
    ${ui.undo.length ? '<button data-action="undo">Undo</button>' : ''}
    <button class="primary" data-action="next" ${game.gameOver ? 'disabled' : ''}>${ui.confirmSkip === 'idle' ? 'Finish moving' : ui.confirmSkip === 'cp' ? 'Continue anyway' : ui.confirmSkip ? (game.phase === 'combat' ? 'Skip attacking' : 'Skip moving') : nextLabel(game)}</button>
  </div>`;
}

function hint(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const mine = liveUnits(game, viewer(game));
  if (game.phase === 'command') { const cp = game.commandPoints[viewer(game)]; return `${PHASES[0].help} You have ${cp} point${cp === 1 ? '' : 's'}.`; }
  if (game.phase === 'move' || game.phase === 'exploit') {
    const n = mine.filter((u) => u.movesLeft > 0).length;
    const risk = mine.filter((u) => danger(world, game, u)).length;
    const cut = mine.filter((u) => !u.inSupply).length;
    const warn = `${risk ? ` ⚠ ${risk} unit${risk > 1 ? 's are' : ' is'} in danger (purple dot).` : ''}${cut ? ` ⚠ ${cut} unit${cut > 1 ? 's are' : ' is'} out of supply (red dot): click one to see why.` : ''}`;
    return (n ? `${PHASES.find((p) => p.id === game.phase)!.help} ${n} of your units can still move.` : 'All your units have moved.') + warn;
  }
  const t = liveUnits(game, enemyOf(viewer(game))).filter((e) => visibleIds(ui).has(e.id) && eligibleAttackers(world, game, e).length).length;
  return t ? `${PHASES[2].help} ${t} enemy unit${t > 1 ? 's are' : ' is'} in reach.` : 'No enemy units are in reach.';
}

let supplyCache: { key: string; set: Set<string> } | null = null;
function supplied0(world: World, game: GameState, side: Side): Set<string> {
  const key = `${side}|${game.turn}|${game.phase}|${game.units.map((u) => u.hex.join(',')).join(';')}`;
  if (supplyCache?.key !== key) supplyCache = { key, set: suppliedHexes(world, game, side) };
  return supplyCache.set;
}

function renderStatus(ui: UI) {
  const el = ui.root.querySelector('#status');
  if (!el || !ui.world || !ui.game) return;
  const h = ui.hoverHex;
  // Only show the tooltip while the pointer is really over a map hex (not a panel that appeared under it).
  const under = mouse.x >= 0 ? document.elementFromPoint(mouse.x, mouse.y) : null;
  if (!h || !under || !under.closest('[data-hex]') || under.closest('.card, .actionbar, .dialog')) { el.textContent = ''; el.classList.remove('on'); return; }
  const world = ui.world, game = ui.game;
  const t = terrainAt(world, h);
  const parts = [`${t.name}: costs ${t.moveCost} to enter${t.defenseShift ? `, defender +${t.defenseShift}` : ''}`];
  const place = placeAt(world, h);
  if (place) parts.unshift(`${place.name}: worth ${place.vp} point${place.vp === 1 ? '' : 's'} to Germany if German-held when the game ends. Now ${sideName(world, game.owners[hexKey(place.hex!)])}.${earlyOpen(world, game, place) ? ` ⏱ Tempo bonus: +${place.early!.vp} more, kept for good, if Germany holds it at the end of its turn by ${dateOf(world, place.early!.by)}.` : ''}`);
  const rivers = new Set<string>();
  let open = 0;
  for (const n of neighbors(h, world.cols, world.rows)) {
    const r = riverBetween(world, h, n);
    if (r) { rivers.add(r); if (unbridgedRiver(world, game, h, n)) open++; }
  }
  if (rivers.size) parts.push(`River ${[...rivers].join(' and river ')}: ${open ? `${open} edge${open > 1 ? 's' : ''} of this hex with no bridge` : 'bridged here'}`);
  const u = unitAt(game, h);
  if (u && visibleIds(ui).has(u.id)) {
    const n = unitNums(world, game, u);
    parts.unshift(`${u.name}: attack ${n.a}, defence ${n.d}, moves ${n.m} (${movesNote(world, game, u, n.m)})${unitBadges(world, game, u).map((b) => ` · ${b.text.split('.')[0]}`).join('')}`);
  }
  if (place && depotHexes(world, game, game.owners[hexKey(place.hex!)]).has(hexKey(place.hex!))) parts.push(`supply depot for ${sideName(world, game.owners[hexKey(place.hex!)])}`);
  // Before a move: say what happens if the selected unit goes here.
  const sel = ui.selected ? game.units.find((x) => x.id === ui.selected) : undefined;
  if (sel && !u && (game.phase === 'move' || game.phase === 'exploit') && sel.movesLeft > 0 && reachableHexes(world, game, sel).has(hexKey(h))) {
    const foes = liveUnits(game, enemyOf(sel.side)).filter((e) => visibleIds(ui).has(e.id) && distance(e.hex, h) === 1);
    if (foes.length) {
      const blocked = world.rules.unitTypes[sel.type].exploits && foes.every((e) => unbridgedRiver(world, game, h, e.hex));
      parts.unshift(blocked ? `⚠ From here ${sel.name} could NOT attack: river with no bridge.` : `Moving here puts ${sel.name} next to the enemy: its move ends there, and it can attack in the Attack step.`);
    }
    if (supplied0(world, game, sel.side).has(hexKey(h)) === false) parts.unshift(`⚠ Out of supply here: half attack and moves.`);
    const home = sel.hex;
    sel.hex = h;
    const risk = danger(world, game, sel);
    sel.hex = home;
    if (risk) parts.unshift(`⚠ In danger here${risk}.`);
    const cut = cutByMove(world, game, sel.id, h);
    if (cut.length) parts.unshift(`⚠ Moving here cuts supply to ${cut.slice(0, 3).join(', ')}${cut.length > 3 ? ` and ${cut.length - 3} more` : ''}.`);
  }
  const ctl = controlAt(world, game, h);
  if (ctl) parts.push(`held by ${sideName(world, ctl)}`);
  if (u && game.phase === 'combat' && u.side !== viewer(game) && visibleIds(ui).has(u.id)) {
    const att = eligibleAttackers(world, game, u);
    if (att.length) {
      const p = previewCombat(world, att, u, game);
      const good = p.outcomes.filter((o) => o.result !== 'AL' && o.result !== 'NE').reduce((s, o) => s + o.chance, 0);
      parts.push(`attack at ${p.columnLabel}, ${good} in 6 chance of success`);
    }
  }
  el.textContent = parts.join('\n');
  placeStatus(el as HTMLElement);
  el.classList.add('on');
}

function renderAttackPlanner(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const target = game.units.find((u) => u.id === ui.target)!;
  const eligible = eligibleAttackers(world, game, target);
  const chosen = eligible.filter((u) => ui.attackers.has(u.id));
  const p = chosen.length ? previewCombat(world, chosen, target, game) : null;
  return `<div class="card planner"><div class="card-h">Attack ${target.name}</div>
    <div class="small muted">Choose which adjacent units join in.</div>
    ${eligible.map((u) => `<label class="check"><input type="checkbox" data-attacker="${u.id}" ${ui.attackers.has(u.id) ? 'checked' : ''}/> ${u.name} <span class="muted">${half(attackStrength(world, u, game))}</span></label>`).join('')}
    ${liveUnits(game, game.side).filter((u) => distance(u.hex, target.hex) === 1 && !eligible.includes(u)).map((u) => `<div class="check off small muted">${u.name}: ${cantJoinReason(world, game, u, target)}</div>`).join('')}
    ${p ? `${verdict(p)}<div class="odds"><span class="big">${p.columnLabel}</span><span class="muted small">${oddsInWords(world, p)}</span></div>
      ${p.modifiers.length ? `<details class="mods-d"><summary class="small">Why these odds (${p.modifiers.length})</summary><ul class="mods">${p.modifiers.map((m) => `<li>${m.text}</li>`).join('')}</ul></details>` : ''}
      <div class="outcomes">${p.outcomes.map((o) => `<div class="outcome ${o.result === 'AL' || o.result === 'NE' ? 'bad' : 'good'}"><i style="width:${(o.chance / 6) * 100}%"></i><span>${RESULT_TEXT[o.result]}</span><b>${o.chance} in 6</b></div>`).join('')}</div>
      <div class="row"><button class="primary" data-action="attack">Attack</button><button data-action="cancel-attack">Cancel</button></div>`
      : '<button data-action="cancel-attack">Cancel</button>'}
  </div>`;
}

// "Strength 11 against 3 is 3:1; the city and river make it 3:2."
// A plain verdict on an attack: the chance of a good result and of losing strength.
function verdict(p: ReturnType<typeof previewCombat>): string {
  const good = p.outcomes.filter((o) => o.result !== 'AL' && o.result !== 'NE').reduce((s2, o) => s2 + o.chance, 0);
  const loss = p.outcomes.filter((o) => o.result === 'AL').reduce((s2, o) => s2 + o.chance, 0);
  const [cls, word, why] = good >= 5 && loss === 0 ? ['good', 'Good attack', 'it will almost surely work']
    : good >= 4 ? ['good', 'Good attack', `it works ${good} times in 6`]
    : good >= 3 ? ['risky', 'Risky', `it works ${good} times in 6${loss ? `, and ${loss} in 6 you lose strength` : ''}`]
    : ['bad', 'Bad odds', `it works only ${good} in 6${loss ? `, and ${loss} in 6 you lose strength` : ''}. Add units, play an order, or pick a weaker target`];
  return `<div class="verdict ${cls}"><b>${word}</b>: ${why}.</div>`;
}

function oddsInWords(world: World, p: ReturnType<typeof previewCombat>): string {
  const raw = world.rules.combat.columns[p.baseColumn].label;
  const a = half(p.attack), d = half(p.defense);
  if (p.column === p.baseColumn) return `Strength ${a} against ${d}: odds ${raw}.`;
  return `Strength ${a} against ${d} is ${raw}; the bonuses and penalties (see why) make it ${p.columnLabel} (${p.column > p.baseColumn ? 'better' : 'worse'}).`;
}

function cantJoinReason(world: World, game: GameState, u: Unit, target: Unit): string {
  const t = world.rules.unitTypes[u.type];
  if (t.attackPerStep === 0) return 'only defends';
  if (u.hasAttacked) return 'already attacked this turn';
  if (unbridgedRiver(world, game, u.hex, target.hex)) return `can't attack across the ${riverBetween(world, u.hex, target.hex)} without a bridge`;
  return "can't join";
}

function renderOutcome(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const o = ui.lastOutcome!;
  const adv = o.hexVacated
    ? game.units.filter((u) => o.attackerIds.includes(u.id) && u.onMap && distance(u.hex, o.hexVacated!) === 1 && world.rules.unitTypes[u.type].movement > 0
      && !(world.rules.unitTypes[u.type].exploits && unbridgedRiver(world, game, u.hex, o.hexVacated!)))
    : [];
  return `<div class="card result ${o.result === 'AL' || o.result === 'NE' ? 'bad' : 'good'}">
    <div class="card-h">Rolled ${o.roll}: ${RESULT_TEXT[o.result]}</div><div class="small muted">${o.text}</div>
    ${adv.length ? `<div class="small">The hex is empty. Advance into it?</div>${adv.map((u) => `<button data-action="advance" data-unit="${u.id}">Advance with ${u.name}</button>`).join('')}` : ''}
    <button data-action="dismiss">${adv.length ? 'Stay put' : 'OK'}</button></div>`;
}

function renderLog(ui: UI): string {
  const game = ui.game!;
  return `<div class="card log"><div class="card-h">Battle log</div>${[...game.log].reverse().slice(0, 60).map((l) => `<div class="log-line"><span class="muted">T${l.turn}</span> ${l.text}</div>`).join('')}</div>`;
}

function renderKey(ui: UI): string {
  const world = ui.world!;
  return `<div class="key card"><div class="card-h">Key <button class="link" data-action="key" aria-label="Hide key">hide</button></div>
    <div class="small"><i class="sw" style="background:${sideColor(world, 'german')}"></i>German · <i class="sw" style="background:${sideColor(world, 'allied')}"></i>Allied</div>
    <div class="small"><b>Counter numbers</b>, e.g. 9·6·7: attack 9 · defence 6 · moves left 7. White dots underneath: strength left. Hover any unit for details.</div>
    <div class="small"><i class="ln front"></i>Front line · <i class="tint" style="background:${sideColor(world, 'german')}"></i>German-held ground</div>
    <div class="small"><i class="ln river"></i>River · <i class="ln bridge"></i>Bridge · <i class="ln pontoon"></i>Pontoon</div>
    <div class="small">Gold: can move · Pink gold: can move but out of supply there · ⚔ on a gold hex: can attack from there · Blue ⊘: enemy across a river with no bridge (red river edges: tanks can't cross) · Red outline: can attack · Purple: order target</div>
    <div class="small"><i class="supply-sw"></i>Pink hexes (Menu, Show supply): outside your supply</div>
    <div class="small">Dots: <i class="bd" style="background:#d9534f"></i>out of supply (orange dashed ring: encircled) <i class="bd" style="background:#e0a526"></i>disrupted by air <i class="bd" style="background:#3fa66b"></i>dug in <i class="bd" style="background:#5bc0eb"></i>in reserve <i class="bd" style="background:#f08a24"></i>out on a limb <i class="bd" style="background:#6a1b9a"></i>in danger</div>
    <div class="small">Dashed circle: fighter cover · Faded "?" counter: enemy last seen there</div></div>`;
}

// ---------- overlays ----------
function renderStart(ui: UI, overlay: boolean): string {
  const resume = overlay && ui.game && !ui.game.gameOver;
  return `<div class="overlay ${overlay ? '' : 'solid'}"><div class="dialog start">
    <h2>Battle of France, 1940 <button class="link" data-action="fullscreen">${document.fullscreenElement ? '⤡ Exit full screen' : '⤢ Full screen'}</button></h2>
    <p class="muted">A turn-based strategy game on a real map of 1940. Command either side against the computer, or play a friend on one screen.</p>
    <button class="tut" data-action="tutorial"><b>New here? Play the guided first battle</b><span>A coach walks you through your first turn at Sedan, as Germany against an easy computer. About 5 minutes.</span></button>
    <div class="scn-grid">${SCENARIOS.map((s) => `<button class="scn ${ui.pick.scn === s.id ? 'on' : ''}" data-action="pick" data-scn="${s.id}"><b>${s.title}</b><span>${s.blurb}</span><span class="muted">${s.length}</span></button>`).join('')}</div>
    ${ui.pick.scn ? `<div class="setup">
      <div><div class="card-h">Your side</div><div class="seg">
        ${([['german', 'Germany'], ['allied', 'Allies'], ['both', 'Two players']] as const).map(([v, l]) => `<button class="${ui.pick.side === v ? 'on' : ''}" data-action="pick-side" data-side="${v}">${l}</button>`).join('')}
      </div></div>
      ${ui.pick.side !== 'both' ? `<div><div class="card-h">Computer</div><div class="seg">
        ${([['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']] as const).map(([v, l]) => `<button class="${ui.pick.difficulty === v ? 'on' : ''}" data-action="pick-diff" data-diff="${v}">${l}</button>`).join('')}
      </div></div>` : ''}
      <button class="primary" data-action="begin">Start battle</button>
    </div>` : '<p class="small muted">Pick a battle to start.</p>'}
    <div class="row">${resume ? '<button data-action="close-overlay">Back to my game</button>' : ''}<button data-action="import">Load a saved game</button></div>
    <input type="file" id="import-file" accept=".json" hidden />
  </div></div>`;
}

function objText(world: World, o: Objective): string {
  const list = o.hold.length > 1 ? `${o.hold.slice(0, -1).join(', ')} ${o.any ? 'or' : 'and'} ${o.hold[o.hold.length - 1]}` : o.hold[0];
  const when = o.atEndOfTurn === 'end' ? 'at the end of the battle' : `at the end of turn ${o.atEndOfTurn} (${dateOf(world, o.atEndOfTurn)})`;
  return `"${o.label}": hold ${list} ${when}${o.maxPocketed ? `, losing no more than ${o.maxPocketed.count} French or British unit in a pocket` : ''}: +${o.points} point${o.points > 1 ? 's' : ''}.`;
}

// Before turn 1: pick your secret opening plan.
function renderPlanPick(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const me = humanSide(game);
  const plans = world.scenario.plans?.[me] ?? [];
  return `<div class="overlay"><div class="dialog wide plans">
    <span class="side-chip" style="--side:${sideColor(world, me)}">${sideName(world, me)} · secret opening plan</span>
    <h2>Pick your plan</h2>
    <p class="muted">The enemy picks one too, without seeing yours${game.ai?.difficulty === 'easy' ? ' (on Easy the computer always plays what happened in 1940)' : ''}. Each plan gives a small advantage, has a weak spot, and adds a secret goal worth points. No plan beats every other.</p>
    <div class="plan-grid">${plans.map((p) => `<button class="plan" data-action="pick-plan" data-plan="${p.id}" title="${p.history ?? ''}">
      <b>${p.name}${p.historical ? ' <span class="badge">1940</span>' : ''}</b>
      <span>${p.blurb}</span>
      <span class="pl"><i>You get</i> ${p.gain}</span>
      <span class="pl"><i>You give up</i> ${p.give}</span>
      <span class="pl"><i>Watch for</i> ${p.watch}</span>
      <span class="pl goal"><i>Secret goal</i> ${objText(world, p.objective)}</span>
    </button>`).join('')}</div>
  </div></div>`;
}

// A turning point: one historical decision with two options, each with a clear cost.
function renderCard(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const c = cardDef(world, game.pendingCard!)!;
  return `<div class="overlay"><div class="dialog tcard">
    <span class="side-chip" style="--side:${sideColor(world, c.side)}">Turning point · ${c.date}</span>
    <h2>${c.title}</h2>
    <p>${c.situation}</p>
    <div class="tc-opts">${c.options.map((o, i) => `<button class="tc-opt" data-action="card-pick" data-opt="${i}"><b>${o.label}</b><span>${o.blurb}</span></button>`).join('')}</div>
    <p class="small muted">One of these is what happened in 1940; you'll see which after the battle.</p>
  </div></div>`;
}

function plansSummary(world: World, game: GameState): string {
  if (!game.plans) return '';
  const g = planOf(world, game, 'german'), a = planOf(world, game, 'allied');
  const cards = (game.cardChoices ?? []).map((ch) => {
    const c = cardDef(world, ch.id)!;
    const o = c.options[ch.option];
    const hist = c.options.find((x) => x.historical);
    return `<div class="log-line"><b>${c.title}</b> (${sideName(world, ch.side)}): ${o.label}. ${o.historical ? 'As in 1940.' : `In 1940: ${hist?.label ?? ''}.`} <span class="muted">${c.history ?? ''}</span></div>`;
  });
  return `<div class="card-h">The plans</div><div class="report">
    <div class="log-line"><b>Germany:</b> ${g?.name ?? '-'}${g?.historical ? ' (as in 1940)' : ''}. <b>Allies:</b> ${a?.name ?? '-'}${a?.historical ? ' (as in 1940)' : ''}.</div>
    ${cards.length ? cards.join('') : '<div class="log-line muted">No turning points came up.</div>'}</div>`;
}

function renderBriefing(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  return `<div class="overlay"><div class="dialog">
    <span class="side-chip" style="--side:${sideColor(world, humanSide(game))}">You command ${game.ai ? sideName(world, humanSide(game)) : 'both sides'} · ${dateOf(world, 1)}</span>
    <h2>${world.scenario.name}</h2>
    <p>${world.scenario.description}</p>
    ${game.ai ? `<p><b>Your goal:</b> ${world.scenario.sides[humanSide(game)].goal}</p>
    <p class="muted">The computer commands ${game.ai.side === 'allied' ? 'the ' : ''}${sideName(world, game.ai.side)} (${game.ai.difficulty}).${game.ai.side === world.scenario.firstSide ? ' It moves first.' : ''}</p>`
    : `<p><b>Germany:</b> ${world.scenario.sides.german.goal}</p>
    <p><b>Allies:</b> ${world.scenario.sides.allied.goal}</p>`}
    <p class="muted">Each turn: Orders, then Move, Attack and Exploit. Click a unit to start; the bar at the bottom always tells you what to do next.</p>
    <div class="row"><button class="primary" data-action="close-overlay">Start</button><button data-action="howto">How to play</button></div>
  </div></div>`;
}

function renderHowTo(ui: UI): string {
  const world = ui.world;
  const sc = world?.scenario.scoring;
  return `<div class="overlay"><div class="dialog wide howto">
    <h2>How to play</h2>
    <h3>Each turn has four steps</h3>
    <ol>${PHASES.map((p) => `<li><b>${p.label}.</b> ${p.help}</li>`).join('')}</ol>
    <p class="muted small">The bar at the bottom of the screen always says what to do next. Hover over anything on the map for details.</p>
    <h3>Three things to know</h3>
    <ul>
      <li><b>Rivers.</b> Tanks and trucks can only cross a river, or attack across one, where there is a bridge. Germany can build pontoon bridges; the Allies can blow bridges up.</li>
      <li><b>Supply</b> (click any of your units to see its route as a dashed line).
        <ul>
          <li>Supply starts at your map edge and reaches a set number of steps (shown when you click a unit; enemy-held ground counts double). A city you have held for a turn, or a headquarters that is itself supplied, restarts the count, so a chain of cities and HQs carries supply forward.</li>
          <li>The route can't pass enemy units, or empty hexes next to an enemy unit. Your own unit standing in such a hex keeps it open. Enemy-held ground costs double.</li>
          <li>Keep it flowing: move HQs up about 3 hexes behind your tanks, keep cities on the route occupied, and follow tanks with infantry so nobody slips in behind. Pink move hexes are out of supply, and the game warns you when a move would cut other units off.</li>
          <li>Cut-off units (red dot) have half attack and moves, lose a step after 2 turns and surrender after 3 (fortresses never surrender). Each unit that surrenders in a pocket gives the other side 2 bonus points on top of its strength, so encircling the enemy pays.</li>
        </ul></li>
      <li><b>Points.</b> ${sc ? `Germany scores for every city it holds and for Allied strength destroyed. The Allies score for German strength destroyed. Cities marked ⏱ pay a tempo bonus if Germany takes them by a set date, and that bonus is kept even if the city is lost later.${sc.maxStepPoints !== undefined ? ` Destroyed strength counts for at most ${sc.maxStepPoints} points per side here, so breaking through matters more than grinding.` : ''} After each enemy turn, the report shows what each side's turn did to the score. Only the score after the last turn counts: Germany wins at +${sc.germanVictoryAt} or more, the Allies at +${sc.alliedVictoryAt} or less.` : 'Germany scores for cities and destroyed strength; the Allies for destroyed German strength.'}</li>
    </ul>
    <h3>Attacking</h3>
    <p>Click an enemy outlined in red. The attack planner shows the odds (like 3:1, your strength against theirs), every bonus and penalty, and the chance of each result, before you commit. Better odds mean better results.</p>
    <details><summary>More rules</summary>
    <ul>
      <li><b>Orders</b> cost command points: air strikes weaken a target, Schwerpunkt or Counterattack improves attacks around one spot, defenders can dig in. An order used turn after turn costs more (shown with ↑) until you rest it for a turn.</li>
      <li><b>Moving next to an enemy</b> stops a unit. You can move through your own units but not end on one.</li>
      <li><b>Exploit:</b> after attacks, tanks and motorised units that did not attack (or that advanced into a gap) move again at half speed.</li>
      <li><b>Encirclement:</b> cut-off units get an orange dashed ring. They lose a step after 2 turns and surrender after 3.</li>
      <li><b>Headquarters</b> (flag counters) are moving supply depots. Each one destroyed or cut off costs 1 command point every turn. A destroyed headquarters is rebuilt once, 2 turns later.</li>
      <li><b>Reserves:</b> a tank or motorised unit that stays still, in supply and away from the enemy, gets a light blue dot. Friendly units right next to it then defend at better odds.</li>
      <li><b>Out on a limb:</b> an orange dot means a unit has no friend within 2 hexes. Lone tanks deep in enemy ground are easy to surround, so bring infantry behind them.</li>
      <li><b>Combined arms:</b> attacks mixing tanks with infantry get better odds.</li>
      <li><b>Air power:</b> fighter cover turns back half of the enemy air strikes within 3 hexes.</li>
      <li><b>Surrender:</b> the Netherlands and Belgium give up when enough of their cities fall. The Allies can evacuate units by sea from a port they hold.</li>
      <li><b>Terrain:</b> forests, hills, cities, polders and forts slow movement and protect defenders.</li>
      <li><b>Fog of war</b> hides enemy units until yours are close (forests hide them until you are next to them).</li>
    </ul></details>
    <h3>Controls</h3><p>Drag the map to move around, and use + and − to zoom; 🌍 shows all of Europe. Undo takes back a move unless it revealed enemy units.</p><p><b>Moving many units at once:</b> shift-click units to add them to a group, shift-drag a box around them, double-click a unit to pick its whole formation, or use All tanks / All infantry. Then click a hex and they all head there, or press Hold the line to spread them along the front.</p>
    <button class="primary" data-action="close-overlay">Back to the game</button>
  </div></div>`;
}

// The computer takes its turn after the screen has shown that it is thinking.
function queueAi(ui: UI) {
  ui.aiQueued = true;
  setTimeout(() => {
    const { world, game } = ui;
    if (!world || !game || game.ai?.side !== game.side || game.gameOver) { ui.aiQueued = false; render(ui); return; }
    const prevAfter = (ui.aiReport as (AiReport & { after?: ScoreRow[] }) | null)?.after ?? [];
    const before = scoreRows(world, game);
    const totalBefore = score(world, game).total;
    const rep: AiReport & { after?: ScoreRow[]; recap?: { mine: string[]; enemy: string[]; from: number; mid: number; to: number; prev: number } } = runAiTurn(world, game, game.ai.difficulty);
    rep.after = scoreRows(world, game);
    rep.recap = { mine: scoreDiff(prevAfter, before), enemy: scoreDiff(before, rep.after), prev: (ui.aiReport as { recap?: { to: number } } | null)?.recap?.to ?? 0,
      from: totalBefore, mid: totalBefore, to: score(world, game).total };
    ui.aiReport = rep;
    ui.aiQueued = false;
    ui.undo = [];
    // In the guided battle the coach explains the enemy's turn, so the report panel stays out of the way.
    ui.overlay = game.gameOver ? null : 'report';
    save(ui);
    render(ui);
  }, 60);
}

// The score story of the last round: what your turn earned, what the enemy's turn cost you.
function recapHtml(world: World, game: GameState, rep: AiReport): string {
  const r = (rep as { recap?: { mine: string[]; enemy: string[]; from: number; to: number; prev: number } }).recap;
  if (!r) return '';
  const sign = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
  const me = sideName(world, viewer(game)), them = sideName(world, enemyOf(viewer(game)));
  const good = viewer(game) === 'german' ? 'higher is better for you' : 'lower is better for you';
  return `<div class="recap"><div><b>Score now ${sign(r.to)}</b> <span class="muted">(${good}; it was ${sign(r.prev)} when your last turn began)</span></div>
    <div class="small">Your turn (${me}): ${r.mine.length ? r.mine.join(', ') : 'no change'}.</div>
    <div class="small">The ${them} turn: ${r.enemy.length ? r.enemy.join(', ') : 'no change'}.</div></div>`;
}

function renderReport(ui: UI): string {
  const world = ui.world!, game = ui.game!, rep = ui.aiReport;
  if (!rep) return '';
  const enemy = enemyOf(viewer(game));
  const seen = visibleIds(ui);
  const lines = game.log.slice(rep.logFrom).filter((l) => !/ begins\. /.test(l.text) && (l.side === enemy || /surrender|armistice|capture|retake/.test(l.text)));
  // Orders the enemy played are told by name only when they touch your units; everything else is hidden by fog.
  const myNames = game.units.filter((u) => u.side === viewer(game)).map((u) => u.name);
  const shown = lines.filter((l) => !ui.fog || /capture|retake|surrender|armistice|Evacuation|paratroop|Air Division|bridge|digs in|rail|Turning point|Intelligence|achieve|miss/i.test(l.text) || myNames.some((n) => l.text.includes(n)));
  const moved = rep.moves.filter((m) => seen.has(m.unitId)).length;
  return `<div class="overlay side-panel"><div class="dialog">
    <span class="side-chip" style="--side:${sideColor(world, enemy)}">${sideName(world, enemy)}</span>
    <h2>What the enemy did</h2>
    <p class="muted">${moved ? `${moved} enemy move${moved > 1 ? 's' : ''} you could see ${moved > 1 ? 'are' : 'is'} marked with red arrows on the map.` : 'You saw no enemy units move.'} Now it is your turn: ${dateOf(world, game.turn)}.</p>
    ${recapHtml(world, game, rep)}
    <div class="report">${shown.length ? shown.map((l) => `<div class="log-line">${l.text}</div>`).join('') : '<div class="log-line muted">No attacks on your units.</div>'}</div>
    <div class="row"><button class="primary" data-action="close-overlay">Start my turn</button></div>
  </div></div>`;
}

function renderHandoff(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  return `<div class="overlay solid"><div class="dialog">
    <span class="side-chip" style="--side:${sideColor(world, game.side)}">${sideName(world, game.side)}</span>
    <h2>${dateOf(world, game.turn)}: ${sideName(world, game.side)} to move</h2>
    <p>Pass the device to the ${sideName(world, game.side)} player.</p>
    <p class="muted">${world.scenario.sides[game.side].goal}</p>
    <button class="primary" data-action="close-overlay">Start turn</button>
  </div></div>`;
}

function renderGameOver(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const sc = score(world, game);
  const S = world.scenario.scoring;
  const me = viewer(game);
  const germanWon = sc.total >= S.germanVictoryAt, alliedWon = sc.total <= S.alliedVictoryAt;
  let title = sc.grade;
  if (game.ai) {
    const won = me === 'german' ? germanWon : alliedWon;
    const lost = me === 'german' ? alliedWon : germanWon;
    title = won ? `Victory! ${sc.grade}` : lost ? `Defeat: ${sc.grade}` : 'Draw: neither side reached its goal';
  }
  if (game.armistice) title = me === 'german' || !game.ai ? 'France asks for an armistice: German victory' : 'Defeat: France asks for an armistice';
  const pts = (n: number) => `${n >= 0 ? '+' : ''}${n}`;
  const held = world.scenario.places.filter((p) => game.owners[hexKey(p.hex!)] === p.owner);
  const lastEnemy = ui.aiReport ? game.log.slice(ui.aiReport.logFrom).filter((l) => l.side !== me).slice(-6) : [];
  return `<div class="overlay"><div class="dialog wide">
    <h2>${title}</h2>
    <p>Germany finished on <b>${pts(sc.total)}</b>. Germany needed ${pts(S.germanVictoryAt)} or more to win; the Allies needed ${pts(S.alliedVictoryAt)} or less.</p>
    <table class="obj summary">
      ${scoreRows(world, game).map(([t, v]) => `<tr><td>${t}</td><td class="num">${v >= 0 ? '+' : '−'}${Math.abs(v)}</td></tr>`).join('')}
      <tr><td><b>Final score</b></td><td class="num"><b>${pts(sc.total)}</b></td></tr>
    </table>
    <p class="small muted">Cities still in Allied hands: ${held.map((p) => p.name).join(', ') || 'none'}.</p>
    ${plansSummary(world, game)}
    ${lastEnemy.length ? `<div class="card-h">The enemy's last turn</div><div class="report">${lastEnemy.map((l) => `<div class="log-line">${l.text}</div>`).join('')}</div>` : ''}
    <div class="row"><button class="primary" data-action="new">Play again</button><button data-action="review">Look at the final map</button></div>
  </div></div>`;
}

export { edgeKey };
