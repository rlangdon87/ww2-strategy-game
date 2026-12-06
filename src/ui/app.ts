import { type CombatOutcome, RESULT_TEXT, attackStrength, defenseStrength, eligibleAttackers, previewCombat } from '../engine/combat';
import {
  advanceAfterCombat, attack, availableInitiatives, cloneState, initiativeTargets, moveUnit, newGame, nextPhase,
  playInitiative, reachableHexes, score, visibleEnemies,
} from '../engine/game';
import { type Hex, distance, hexKey, sameHex } from '../engine/hex';
import { suppliedHexes } from '../engine/supply';
import type { GameState, Side, Unit } from '../engine/types';
import { type World, enemyOf, hasEffect, liveUnits, placeAt, terrainAt, unitAt } from '../engine/world';
import { UNIT_ICONS } from './icons';

const R = 34; // hex radius in pixels
const W = Math.sqrt(3) * R;
const PAD = 8;

interface UI {
  world: World;
  game: GameState;
  selected: string | null;
  target: string | null; // enemy unit chosen for an attack
  attackers: Set<string>;
  lastOutcome: (CombatOutcome & { attackerIds: string[] }) | null;
  undo: GameState[];
  fog: boolean;
  showSupply: boolean;
  handoff: boolean;
  hoverHex: Hex | null;
  confirmNew: boolean;
  briefing: boolean;
  targeting: string | null; // initiative waiting for a target hex
  notice: string | null;
}

const saveKey = (world: World) => `ww2-save-${world.scenario.id}`;

function hexCenter([col, row]: Hex): [number, number] {
  return [PAD + W / 2 + W * (col + 0.5 * (row & 1)), PAD + R + R * 1.5 * row];
}

function hexPoints(cx: number, cy: number, r = R): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}

export function startApp(root: HTMLElement, world: World): void {
  let game: GameState;
  try {
    const saved = localStorage.getItem(saveKey(world));
    const parsed = saved ? JSON.parse(saved) : null;
    // Saves from older versions of the game are missing newer fields; start fresh instead.
    game = parsed && Array.isArray(parsed.effects) ? parsed : newGame(world);
  } catch {
    game = newGame(world);
  }
  const ui: UI = {
    world, game, selected: null, target: null, attackers: new Set(), lastOutcome: null,
    undo: [], fog: true, showSupply: false, handoff: false, hoverHex: null, confirmNew: false,
    briefing: false, targeting: null, notice: null,
  };
  ui.briefing = game.turn === 1 && game.phase === 'command' && game.side === world.scenario.firstSide;
  root.addEventListener('click', (e) => onClick(ui, e, root));
  root.addEventListener('mouseover', (e) => {
    const el = (e.target as Element).closest('[data-hex]');
    const hex = el ? (el.getAttribute('data-hex')!.split(',').map(Number) as Hex) : null;
    if ((hex && ui.hoverHex && sameHex(hex, ui.hoverHex)) || (!hex && !ui.hoverHex)) return;
    ui.hoverHex = hex;
    renderStatus(ui, root);
  });
  root.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.dataset.attacker) {
      if (input.checked) ui.attackers.add(input.dataset.attacker);
      else ui.attackers.delete(input.dataset.attacker);
      render(ui, root);
    }
    if (input.id === 'import-file' && input.files?.[0]) {
      input.files[0].text().then((text) => {
        try {
          ui.game = JSON.parse(text);
          resetSelection(ui);
          ui.undo = [];
          save(ui);
          render(ui, root);
        } catch {
          alertLog(ui, 'That file is not a saved game.');
          render(ui, root);
        }
      });
    }
  });
  render(ui, root);
}

function alertLog(ui: UI, text: string) {
  ui.game.log.push({ turn: ui.game.turn, side: ui.game.side, text });
}

function save(ui: UI) {
  try { localStorage.setItem(saveKey(ui.world), JSON.stringify(ui.game)); } catch { /* storage full or blocked */ }
}

function resetSelection(ui: UI) {
  ui.selected = null;
  ui.target = null;
  ui.attackers.clear();
}

function viewer(ui: UI): Side {
  return ui.game.side;
}

function visibleIds(ui: UI): Set<string> {
  if (!ui.fog || ui.game.gameOver) return new Set(ui.game.units.map((u) => u.id));
  const ids = visibleEnemies(ui.world, ui.game, viewer(ui));
  for (const u of liveUnits(ui.game, viewer(ui))) ids.add(u.id);
  return ids;
}

function onClick(ui: UI, e: MouseEvent, root: HTMLElement) {
  const el = e.target as Element;
  const action = el.closest('[data-action]')?.getAttribute('data-action');
  const { world, game } = ui;

  if (action) {
    if (action !== 'new') ui.confirmNew = false;
    ui.notice = null;
    switch (action) {
      case 'play': {
        const id = el.closest('[data-ini]')!.getAttribute('data-ini')!;
        const ini = world.rules.initiatives.find((i) => i.id === id)!;
        if (ini.target === 'none') {
          const r = playInitiative(world, game, id);
          ui.notice = r.text;
        } else {
          ui.targeting = id;
          resetSelection(ui);
        }
        break;
      }
      case 'cancel-target':
        ui.targeting = null;
        break;
      case 'briefing':
        ui.briefing = true;
        break;
      case 'close-briefing':
        ui.briefing = false;
        break;
      case 'next':
        nextPhase(world, game);
        resetSelection(ui);
        ui.lastOutcome = null;
        ui.undo = [];
        ui.targeting = null;
        if (game.phase === 'command' && ui.fog && !game.gameOver) ui.handoff = true;
        break;
      case 'undo':
        if (ui.undo.length) ui.game = ui.undo.pop()!;
        resetSelection(ui);
        break;
      case 'attack': {
        if (!ui.target) break;
        const ids = [...ui.attackers];
        const out = attack(world, game, ids, ui.target);
        if (out) {
          ui.lastOutcome = { ...out, attackerIds: ids };
          ui.undo = []; // dice have been rolled; no taking moves back now
        }
        ui.target = null;
        ui.attackers.clear();
        break;
      }
      case 'cancel-attack':
        ui.target = null;
        ui.attackers.clear();
        break;
      case 'advance': {
        const id = el.closest('[data-unit]')!.getAttribute('data-unit')!;
        if (ui.lastOutcome?.hexVacated) advanceAfterCombat(world, game, id, ui.lastOutcome.hexVacated);
        ui.lastOutcome = null;
        break;
      }
      case 'dismiss':
        ui.lastOutcome = null;
        break;
      case 'handoff':
        ui.handoff = false;
        break;
      case 'fog':
        ui.fog = !ui.fog;
        break;
      case 'supply':
        ui.showSupply = !ui.showSupply;
        break;
      case 'new':
        // Two clicks instead of a browser dialog, which some hosts block.
        if (!ui.confirmNew && !game.gameOver) {
          ui.confirmNew = true;
          break;
        }
        ui.game = newGame(world);
        ui.undo = [];
        ui.lastOutcome = null;
        ui.handoff = false;
        ui.briefing = true;
        resetSelection(ui);
        break;
      case 'export': {
        const blob = new Blob([JSON.stringify(ui.game)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${world.scenario.id}-turn${ui.game.turn}.json`;
        a.click();
        break;
      }
      case 'import':
        (root.querySelector('#import-file') as HTMLInputElement).click();
        return;
    }
    save(ui);
    render(ui, root);
    return;
  }

  const hexEl = el.closest('[data-hex]');
  if (!hexEl || game.gameOver || ui.handoff) return;
  const hex = hexEl.getAttribute('data-hex')!.split(',').map(Number) as Hex;
  const clicked = unitAt(game, hex);
  const visible = visibleIds(ui);

  if (ui.targeting) {
    const r = playInitiative(world, game, ui.targeting, hex);
    ui.notice = r.text;
    if (r.ok) ui.targeting = null;
    save(ui);
    render(ui, root);
    return;
  }

  if (game.phase === 'command') {
    if (clicked && clicked.side === game.side) ui.selected = clicked.id === ui.selected ? null : clicked.id;
  } else if (game.phase === 'combat') {
    if (clicked && clicked.side === game.side) {
      ui.selected = clicked.id;
    } else if (clicked && visible.has(clicked.id)) {
      const eligible = eligibleAttackers(world, game, clicked);
      if (eligible.length) {
        ui.target = clicked.id;
        ui.attackers = new Set(
          ui.selected && eligible.some((u) => u.id === ui.selected) ? [ui.selected] : eligible.map((u) => u.id),
        );
        ui.lastOutcome = null;
      }
    }
  } else {
    const sel = ui.selected ? game.units.find((u) => u.id === ui.selected) : undefined;
    if (clicked && clicked.side === game.side) {
      ui.selected = clicked.id === ui.selected ? null : clicked.id;
    } else if (sel && !clicked) {
      const before = cloneState(game);
      if (moveUnit(world, game, sel.id, hex)) {
        ui.undo.push(before);
        if (game.units.find((u) => u.id === sel.id)!.movesLeft === 0) ui.selected = null;
      }
    } else {
      ui.selected = null;
    }
  }
  save(ui);
  render(ui, root);
}

const PHASES: { id: GameState['phase']; label: string; help: string }[] = [
  { id: 'command', label: 'Orders', help: 'Spend command points on orders: air strikes, a point of main effort, digging in, rail moves. Orders shape everything that follows this turn.' },
  { id: 'move', label: 'Move', help: 'Select a unit, then click a highlighted hex. A unit that moves next to an enemy must stop. Keep units within reach of supply.' },
  { id: 'combat', label: 'Attack', help: 'Click an enemy unit next to your forces to plan an attack and see the odds. Each unit attacks once per turn.' },
  { id: 'exploit', label: 'Exploit', help: 'Armour and motorised units move again at half speed to push through gaps the attacks opened.' },
];

function phaseLabel(game: GameState): string {
  return PHASES.find((p) => p.id === game.phase)!.label;
}

function nextLabel(game: GameState): string {
  return { command: 'Done with orders: move', move: 'Done moving: attack', combat: 'Done attacking: exploit', exploit: 'End turn' }[game.phase];
}

function phaseHelp(game: GameState): string {
  return PHASES.find((p) => p.id === game.phase)!.help;
}

function phaseStepper(game: GameState): string {
  const idx = PHASES.findIndex((p) => p.id === game.phase);
  return `<ol class="stepper">${PHASES.map((p, i) =>
    `<li class="${i < idx ? 'done' : i === idx ? 'now' : ''}" title="${p.help}"><span>${i + 1}</span>${p.label}</li>`).join('')}</ol>`;
}

function render(ui: UI, root: HTMLElement) {
  const { world, game } = ui;
  const sc = score(world, game);
  const sideInfo = world.scenario.sides[game.side];
  root.innerHTML = `
    <header class="topbar">
      <div class="title">${world.scenario.name}</div>
      <div class="pill">Turn ${game.turn} of ${world.scenario.turns}</div>
      <div class="pill side" style="--side:${sideInfo.color}">${sideInfo.name}</div>
      ${phaseStepper(game)}
      <button class="ghost" data-action="briefing">How to play</button>
      <div class="pill score" title="German points minus Allied points">Score ${sc.total >= 0 ? '+' : ''}${sc.total} · ${sc.grade}</div>
    </header>
    <main class="layout">
      <section class="board">${renderMap(ui)}<div class="status" id="status"></div></section>
      <aside class="panel">${renderPanel(ui)}</aside>
    </main>
    ${ui.handoff ? renderHandoff(ui) : ui.briefing ? renderBriefing(ui) : ''}
    ${game.gameOver ? renderGameOver(ui) : ''}
    <input type="file" id="import-file" accept=".json" hidden />
  `;
  renderStatus(ui, root);
}

function renderStatus(ui: UI, root: HTMLElement) {
  const el = root.querySelector('#status');
  if (!el) return;
  const h = ui.hoverHex;
  if (!h) { el.textContent = ''; return; }
  const t = terrainAt(ui.world, h);
  const place = placeAt(ui.world, h);
  const parts = [`${t.name}: costs ${t.moveCost} to enter`, t.defenseShift ? `defender +${t.defenseShift}` : 'no defence bonus'];
  if (place) parts.unshift(`${place.name} (${place.vp} VP, held by ${ui.world.scenario.sides[ui.game.owners[hexKey(place.hex)]].name})`);
  const u = unitAt(ui.game, h);
  if (u && ui.game.phase === 'combat' && u.side !== ui.game.side && visibleIds(ui).has(u.id)) {
    const att = eligibleAttackers(ui.world, ui.game, u);
    if (att.length) {
      const p = previewCombat(ui.world, att, u, ui.game);
      const good = p.outcomes.filter((o) => o.result !== 'AL' && o.result !== 'NE').reduce((n, o) => n + o.chance, 0);
      parts.push(`attack with all adjacent units at ${p.columnLabel}, ${good} in 6 chance of success`);
    }
  }
  el.textContent = parts.join(' · ');
}

function renderMap(ui: UI): string {
  const { world, game } = ui;
  const width = PAD * 2 + W * (world.cols + 0.5);
  const height = PAD * 2 + R * 2 + R * 1.5 * (world.rows - 1);
  const sel = ui.selected ? game.units.find((u) => u.id === ui.selected) : undefined;
  const reach = sel && game.phase !== 'combat' && sel.movesLeft > 0 ? reachableHexes(world, game, sel) : new Map();
  const visible = visibleIds(ui);
  const supplied = ui.showSupply ? suppliedHexes(world, game, game.side) : null;
  const targetIni = ui.targeting ? world.rules.initiatives.find((i) => i.id === ui.targeting) : undefined;
  const targets = new Set(targetIni ? initiativeTargets(world, game, targetIni).map(hexKey) : []);
  const attackable = new Set<string>();
  if (game.phase === 'combat') {
    for (const e of liveUnits(game, enemyOf(game.side))) {
      if (visible.has(e.id) && eligibleAttackers(world, game, e).length) attackable.add(e.id);
    }
  }
  const out: string[] = [];
  out.push(`<svg class="map" viewBox="0 0 ${width.toFixed(0)} ${height.toFixed(0)}" xmlns="http://www.w3.org/2000/svg">`);
  for (let row = 0; row < world.rows; row++) {
    for (let col = 0; col < world.cols; col++) {
      const hex: Hex = [col, row];
      const [cx, cy] = hexCenter(hex);
      const t = terrainAt(world, hex);
      const key = hexKey(hex);
      const classes = ['hex'];
      if (reach.has(key)) classes.push('reach');
      if (targets.has(key)) classes.push('target');
      if (supplied && !supplied.has(key)) classes.push('unsupplied');
      out.push(`<g data-hex="${key}" class="${classes.join(' ')}">
        <polygon points="${hexPoints(cx, cy)}" fill="${t.color}" />
        ${terrainDecoration(t.char, cx, cy)}
        ${reach.has(key) ? `<polygon class="reach-overlay" points="${hexPoints(cx, cy, R - 3)}" />` : ''}
        ${supplied && !supplied.has(key) ? `<polygon class="nosupply-overlay" points="${hexPoints(cx, cy)}" />` : ''}
        ${targets.has(key) ? `<polygon class="target-overlay" points="${hexPoints(cx, cy, R - 3)}" />` : ''}
      </g>`);
    }
  }
  for (const u of liveUnits(game)) {
    if (!visible.has(u.id)) continue;
    out.push(renderUnit(ui, u, sel?.id === u.id || ui.target === u.id || ui.attackers.has(u.id), attackable.has(u.id)));
  }
  for (const p of world.scenario.places) {
    const [cx, cy] = hexCenter(p.hex);
    const owner = game.owners[hexKey(p.hex)];
    out.push(`<g class="place" pointer-events="none">
      <circle cx="${cx}" cy="${cy - R + 9}" r="5" fill="${world.scenario.sides[owner].color}" stroke="#fff" stroke-width="1.5"/>
      <text x="${cx}" y="${cy + R - 2}" class="place-label">${p.name} · ${p.vp}</text></g>`);
  }
  for (const e of game.effects) {
    if (e.kind !== 'focus' || !e.hex || e.owner !== game.side) continue;
    const [cx, cy] = hexCenter(e.hex);
    out.push(`<g class="focus" pointer-events="none"><circle cx="${cx}" cy="${cy}" r="${R * 1.9}" />
      <circle cx="${cx}" cy="${cy}" r="${R - 6}" class="ring"/><text x="${cx}" y="${cy - R * 1.9 - 4}" class="focus-label">${e.name}</text></g>`);
  }
  if (ui.lastOutcome?.hexVacated) {
    const [cx, cy] = hexCenter(ui.lastOutcome.hexVacated);
    out.push(`<polygon class="vacated" points="${hexPoints(cx, cy, R - 4)}" pointer-events="none"/>`);
  }
  out.push('</svg>');
  return out.join('');
}

function terrainDecoration(ch: string, cx: number, cy: number): string {
  switch (ch) {
    case 'F':
      return `<g fill="#6d9160" opacity=".8" pointer-events="none">
        <circle cx="${cx - 10}" cy="${cy - 6}" r="6"/><circle cx="${cx + 8}" cy="${cy - 9}" r="5"/><circle cx="${cx + 2}" cy="${cy + 6}" r="6"/></g>`;
    case 'H':
      return `<path d="M${cx - 16} ${cy + 6} l8 -10 l6 6 l5 -8 l9 12" fill="none" stroke="#9c8c63" stroke-width="2" pointer-events="none"/>`;
    case '~':
      return `<path d="M${cx} ${cy - R} c-8 12 8 22 0 ${R} c-8 12 8 22 0 ${R}" fill="none" stroke="#4f8fc0" stroke-width="5" stroke-linecap="round" opacity=".7" pointer-events="none"/>`;
    case 'C':
      return `<g fill="#8a837a" pointer-events="none"><rect x="${cx - 12}" y="${cy - 8}" width="7" height="10" rx="1"/><rect x="${cx - 3}" y="${cy - 13}" width="7" height="15" rx="1"/><rect x="${cx + 6}" y="${cy - 6}" width="7" height="8" rx="1"/></g>`;
    case 'X':
      return `<path d="M${cx - 18} ${cy + 10} h36" stroke="#6d665e" stroke-width="3" stroke-dasharray="4 3" pointer-events="none"/>`;
    default:
      return '';
  }
}

function renderUnit(ui: UI, u: Unit, highlighted: boolean, attackable: boolean): string {
  const { world, game } = ui;
  const [cx, cy] = hexCenter(u.hex);
  const color = world.scenario.sides[u.side].color;
  const type = world.rules.unitTypes[u.type];
  const s = 36;
  const spent = u.side === game.side && game.phase !== 'combat' && u.movesLeft === 0;
  const pips = Array.from({ length: type.maxSteps }, (_, i) =>
    `<circle cx="${cx - (type.maxSteps - 1) * 4 + i * 8}" cy="${cy + s / 2 - 5}" r="2.6" fill="${i < u.steps ? '#fff' : 'rgba(255,255,255,.25)'}"/>`).join('');
  return `<g data-hex="${hexKey(u.hex)}" class="unit ${spent ? 'spent' : ''} ${u.hasAttacked ? 'attacked' : ''}" style="--chip:${color}">
    ${attackable ? `<polygon class="attackable" points="${hexPoints(cx, cy, R - 2)}"/>` : ''}
    <rect x="${cx - s / 2}" y="${cy - s / 2}" width="${s}" height="${s}" rx="9" fill="${color}" class="chip ${highlighted ? 'selected' : ''}"/>
    <svg x="${cx - 12}" y="${cy - s / 2}" width="24" height="24" viewBox="0 0 24 24" color="#fff">${UNIT_ICONS[u.type] ?? ''}</svg>
    ${pips}
    ${effectBadges(ui, u, cx - s / 2 + 2, cy - s / 2 + 2)}
    ${!u.inSupply ? `<circle cx="${cx + s / 2 - 2}" cy="${cy - s / 2 + 2}" r="6" fill="#d9534f" stroke="#fff" stroke-width="1.5"/><text x="${cx + s / 2 - 2}" y="${cy - s / 2 + 5}" class="badge">!</text>` : ''}
  </g>`;
}

function effectBadges(ui: UI, u: Unit, x: number, y: number): string {
  const badges: [string, string][] = [];
  if (hasEffect(ui.game, 'disrupt', u.id)) badges.push(['#e0a526', 'M1 -5 L-3 1 H0 L-1 5 L3 -1 H0 Z']);
  if (hasEffect(ui.game, 'digIn', u.id)) badges.push(['#3fa66b', 'M0 -5 L4 -3 V1 C4 3 2 5 0 5.5 C-2 5 -4 3 -4 1 V-3 Z']);
  if (hasEffect(ui.game, 'rail', u.id)) badges.push(['#7b61ff', 'M-4 -4 H4 V2 H-4 Z M-3 4 L-1 2 M3 4 L1 2']);
  return badges.map(([c, d], i) => `<g transform="translate(${x + i * 13},${y})"><circle r="6.5" fill="${c}" stroke="#fff" stroke-width="1.5"/>
    <path d="${d}" fill="#fff" stroke="#fff" stroke-width=".8" transform="scale(.8)"/></g>`).join('');
}

function unitCard(ui: UI, u: Unit): string {
  const { world } = ui;
  const type = world.rules.unitTypes[u.type];
  return `<div class="card">
    <div class="card-title" style="--side:${world.scenario.sides[u.side].color}">${u.name}</div>
    <div class="muted">${type.name} · ${u.quality} · ${u.steps} of ${type.maxSteps} strength steps</div>
    <div class="stats">
      <span>Attack <b>${attackStrength(world, u, ui.game)}</b></span>
      <span>Defence <b>${defenseStrength(world, u)}</b></span>
      <span>Moves left <b>${u.movesLeft}</b></span>
    </div>
    ${ui.game.effects.filter((e) => e.unitId === u.id).map((e) => `<div class="tag">${
      { disrupt: `Disrupted by ${e.name}: half attack and movement, easier to hit`, digIn: 'Dug in: attacks against it get worse odds', rail: 'Can move by rail this turn', focus: '', forcedMarch: '' }[e.kind]}</div>`).join('')}
    <div class="${u.inSupply ? 'ok' : 'warn'}">${u.inSupply ? 'In supply' : `Out of supply: half attack and movement${u.turnsCutOff ? `, cut off ${u.turnsCutOff} turn(s)` : ''}`}</div>
  </div>`;
}

function renderAttackPlanner(ui: UI): string {
  const { world, game } = ui;
  const target = game.units.find((u) => u.id === ui.target)!;
  const eligible = eligibleAttackers(world, game, target);
  const chosen = eligible.filter((u) => ui.attackers.has(u.id));
  const p = chosen.length ? previewCombat(world, chosen, target, game) : null;
  return `<div class="card planner">
    <div class="card-title">Attack ${target.name}</div>
    <div class="muted">Choose which adjacent units join the attack.</div>
    ${eligible.map((u) => `<label class="check"><input type="checkbox" data-attacker="${u.id}" ${ui.attackers.has(u.id) ? 'checked' : ''}/> ${u.name} <span class="muted">(${attackStrength(world, u, ui.game)})</span></label>`).join('')}
    ${p ? `
      <div class="odds"><span class="big">${p.columnLabel}</span><span class="muted">${p.attack} attack vs ${p.defense} defence</span></div>
      ${p.modifiers.length ? `<ul class="mods">${p.modifiers.map((m) => `<li>${m.text}</li>`).join('')}</ul>` : ''}
      <div class="outcomes">${p.outcomes.map((o) => `<div class="outcome ${o.result === 'AL' || o.result === 'NE' ? 'bad' : 'good'}">
        <div class="bar" style="width:${(o.chance / 6) * 100}%"></div><span>${RESULT_TEXT[o.result]}</span><b>${o.chance} in 6</b></div>`).join('')}</div>
      <div class="row"><button class="primary" data-action="attack">Attack</button><button data-action="cancel-attack">Cancel</button></div>`
      : '<div class="row"><button data-action="cancel-attack">Cancel</button></div>'}
  </div>`;
}

function renderOutcome(ui: UI): string {
  const o = ui.lastOutcome!;
  const { world, game } = ui;
  const advancers = o.hexVacated
    ? game.units.filter((u) => o.attackerIds.includes(u.id) && u.onMap && distance(u.hex, o.hexVacated!) === 1 && world.rules.unitTypes[u.type].movement > 0)
    : [];
  return `<div class="card result ${o.result === 'AL' || o.result === 'NE' ? 'bad' : 'good'}">
    <div class="card-title">Rolled ${o.roll}: ${RESULT_TEXT[o.result]}</div>
    <div class="muted">${o.text}</div>
    ${advancers.length ? `<div class="muted">The defender's hex is empty. Advance into it?</div>
      ${advancers.map((u) => `<button data-action="advance" data-unit="${u.id}">Advance with ${u.name}</button>`).join('')}` : ''}
    <div class="row"><button data-action="dismiss">${advancers.length ? 'Stay put' : 'OK'}</button></div>
  </div>`;
}

function renderPanel(ui: UI): string {
  const { game } = ui;
  const sel = ui.selected ? game.units.find((u) => u.id === ui.selected && u.onMap) : undefined;
  const parts: string[] = [];
  parts.push(`<div class="help"><b>${phaseLabel(game)}.</b> ${phaseHelp(game)}</div>`);
  if (ui.notice) parts.push(`<div class="notice">${ui.notice}</div>`);
  if (!game.gameOver) parts.push(renderHint(ui));
  parts.push(`<div class="row">
      <button data-action="undo" ${ui.undo.length ? '' : 'disabled'}>Undo move</button>
      <button class="primary" data-action="next" ${game.gameOver ? 'disabled' : ''}>${nextLabel(game)}</button>
    </div>
    <div class="row small">
      <button data-action="supply">${ui.showSupply ? 'Hide' : 'Show'} supply</button>
      <button data-action="fog">Fog of war: ${ui.fog ? 'on' : 'off'}</button>
    </div>`);
  if (game.phase === 'command' && !game.gameOver) parts.push(renderOrders(ui));
  if (ui.lastOutcome) parts.push(renderOutcome(ui));
  if (ui.target) parts.push(renderAttackPlanner(ui));
  else if (sel) parts.push(unitCard(ui, sel));
  parts.push(renderObjectives(ui));
  parts.push(`<div class="log"><div class="log-title">Battle log</div>${[...game.log].reverse().slice(0, 40).map((l) =>
    `<div class="log-line"><span class="muted">T${l.turn}</span> ${l.text}</div>`).join('')}</div>`);
  parts.push(`<div class="row small">
      <button data-action="new" class="${ui.confirmNew ? 'danger' : ''}">${ui.confirmNew ? 'Click again to start over' : 'New game'}</button>
      <button data-action="export">Export save</button>
      <button data-action="import">Import save</button>
    </div>`);
  return parts.join('');
}

function renderHint(ui: UI): string {
  const { world, game } = ui;
  const mine = liveUnits(game, game.side);
  let hint = '';
  if (game.phase === 'command') {
    hint = `You have ${game.commandPoints[game.side]} command points. Play orders below, or keep points for later (up to ${world.rules.command.maxBanked}).`;
  } else if (game.phase === 'move' || game.phase === 'exploit') {
    const n = mine.filter((u) => u.movesLeft > 0).length;
    hint = n ? `${n} of your units can still move. Faded units are done.` : 'All your units have moved. Click the button below to continue.';
  } else {
    const targets = liveUnits(game, enemyOf(game.side)).filter((e) => visibleIds(ui).has(e.id) && eligibleAttackers(world, game, e).length);
    hint = targets.length ? `${targets.length} enemy unit${targets.length > 1 ? 's are' : ' is'} in reach, outlined in red. Odds of 3:2 or better usually pay off.` : 'No enemy units are in reach. Continue to the next step.';
  }
  return `<div class="hint">${hint}</div>`;
}

function renderOrders(ui: UI): string {
  const { world, game } = ui;
  const list = availableInitiatives(world, game);
  const targeting = ui.targeting ? world.rules.initiatives.find((i) => i.id === ui.targeting) : undefined;
  if (targeting) {
    return `<div class="card"><div class="card-title">${targeting.name}: pick a target</div>
      <div class="muted">${targeting.description}</div><div class="muted">Click a highlighted hex on the map.</div>
      <div class="row"><button data-action="cancel-target">Cancel</button></div></div>`;
  }
  return `<div class="orders">
    <div class="cp">${Array.from({ length: world.rules.command.maxBanked }, (_, i) => `<span class="${i < game.commandPoints[game.side] ? 'on' : ''}"></span>`).join('')}
      <b>${game.commandPoints[game.side]} command points</b></div>
    ${list.map(({ initiative: i, canPlay, reason }) => `<div class="order ${canPlay ? '' : 'off'}" data-ini="${i.id}">
      <div class="order-top"><b>${i.name}</b><span class="cost">${i.cost} CP</span></div>
      <div class="muted">${i.description}</div>
      ${canPlay ? `<button data-action="play">${i.target === 'none' ? 'Play' : 'Choose target'}</button>` : `<div class="muted small">${reason}</div>`}
    </div>`).join('')}
  </div>`;
}

function renderObjectives(ui: UI): string {
  const { world, game } = ui;
  const sc = score(world, game);
  const turnsLeft = world.scenario.turns - game.turn;
  return `<div class="card">
    <div class="card-title">Objectives</div>
    <div class="muted">${world.scenario.sides[game.side].goal}</div>
    <table class="obj">${world.scenario.places.map((p) => {
      const owner = game.owners[hexKey(p.hex)];
      return `<tr><td>${p.name}</td><td class="num">${p.vp} VP</td><td><span class="dot" style="background:${world.scenario.sides[owner].color}"></span>${world.scenario.sides[owner].name}</td></tr>`;
    }).join('')}</table>
    <div class="muted">Steps destroyed: Allied ${game.stepsLost.allied}, German ${game.stepsLost.german}. Score ${sc.total >= 0 ? '+' : ''}${sc.total} (${sc.grade}). ${turnsLeft > 0 ? `${turnsLeft} turn${turnsLeft > 1 ? 's' : ''} left after this one.` : 'Final turn.'}</div>
  </div>`;
}

function renderBriefing(ui: UI): string {
  const { world, game } = ui;
  const side = world.scenario.sides[game.side];
  const other = world.scenario.sides[enemyOf(game.side)];
  const sc = world.scenario.scoring;
  return `<div class="overlay soft"><div class="dialog wide">
    <div class="pill side" style="--side:${side.color}">${side.name} · Turn ${game.turn}</div>
    <h2>${world.scenario.name}</h2>
    <p>${world.scenario.description}</p>
    <div class="brief-grid">
      <div><h3>Your goal</h3><p>${side.goal}</p></div>
      <div><h3>How you win</h3><p>After ${world.scenario.turns} turns the score decides. Germany scores for each place it captures and each Allied strength step destroyed; the Allies score for each German step destroyed. Germany needs +${sc.germanVictoryAt} to win; the Allies win at ${sc.alliedVictoryAt} or by holding Germany under +${sc.germanVictoryAt}.</p></div>
    </div>
    <h3>Each turn has four steps</h3>
    <ol class="brief-steps">${PHASES.map((p) => `<li><b>${p.label}.</b> ${p.help}</li>`).join('')}</ol>
    <h3>What affects what</h3>
    <ul class="brief-links">
      <li><b>Orders</b> set up the turn: an air strike weakens a target, a point of main effort improves nearby attacks, digging in hardens a defender.</li>
      <li><b>Supply</b> comes from your map edge (${side.supplyEdge}). Units too far from it, or cut off by enemy units, attack and move at half strength and wear down.</li>
      <li><b>Terrain</b> slows movement and protects defenders: rivers most, then forests, hills and cities.</li>
      <li><b>Odds</b> compare attack and defence strength. Better odds mean the defender is more likely to retreat or lose strength.</li>
      <li><b>Fog of war</b> hides ${other.name} units until yours are close. Forests hide units until you are next to them.</li>
    </ul>
    <div class="row"><button class="primary" data-action="close-briefing">Got it</button></div>
  </div></div>`;
}

function renderHandoff(ui: UI): string {
  const side = ui.world.scenario.sides[ui.game.side];
  return `<div class="overlay"><div class="dialog">
    <div class="pill side" style="--side:${side.color}">${side.name}</div>
    <h2>Turn ${ui.game.turn}: ${side.name} to move</h2>
    <p>Pass the device to the ${side.name} player. Enemy units are hidden until your forces are close enough to see them.</p>
    <p><b>Your goal:</b> ${side.goal}</p>
    <p>You have ${ui.game.commandPoints[ui.game.side]} command points to spend on orders this turn.</p>
    <button class="primary" data-action="handoff">Start turn</button>
  </div></div>`;
}

function renderGameOver(ui: UI): string {
  const sc = score(ui.world, ui.game);
  return `<div class="overlay soft"><div class="dialog">
    <h2>${sc.grade}</h2>
    <p>Germany scored ${sc.german} points (places captured and Allied steps destroyed). The Allies scored ${sc.allied} points (German steps destroyed). Final score ${sc.total >= 0 ? '+' : ''}${sc.total}.</p>
    <div class="row"><button class="primary" data-action="new">Play again</button></div>
  </div></div>`;
}
