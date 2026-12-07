import { type CombatOutcome, RESULT_TEXT, attackStrength, defenseStrength, eligibleAttackers, knownForecast, previewCombat } from '../engine/combat';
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
import { TRAIT_TEXT, canStandFast, orderKnown, traitsKnown } from '../engine/tactics';
import { type Look, type UnitView, artNation, artType, labelBelow, lookFor, lookTransition, overlaps, unitArt, unitArtDefs, unitBox, unitPlate } from './units';
import { SCENARIOS } from './scenarios';
import europeJson from '../data/europe-context.json';

import { renderHqLayer } from './hq';
import { renderSupplyLayer } from './supply-ui';
import { renderDangerLayer } from './danger';
import { renderKnownLayer, renderKnownTop } from './known-ui';
import { pennantFor } from './clock';
import { firstUseOn } from './glyphs';
import { ghostOn, renderFront1940 } from './ghost-1940';
import { renderStudyLayer } from './study';
import { filmWrap, renderFilmGone, renderFilmLayer } from './film';
import { renderGoalMarks } from './goals';
import { EUROPE, PAD, UI, dateOf, geo, hexPoints, isKnownGame, sideColor, sideName, supplied0, unitNums, viewer, visibleIds } from './core';
import { COACH } from './panels';
import { ghostBoxes, renderClarityLayer } from './overlay';
import { exposedUnits, exposureOf } from './clarity';
import { renderPlanLayer } from './plan-sketch';
import { renderPlanVs } from './plan-vs';
// Plain-words reason an enemy unit can't be attacked right now.
export function whyCantAttack(world: World, game: GameState, target: Unit): string {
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
export function reachMark(world: World, game: GameState, u: Unit, hex: Hex, visible: Set<string>): '' | 'attack' | 'river' {
  const foes = liveUnits(game, enemyOf(u.side)).filter((e) => visible.has(e.id) && distance(e.hex, hex) === 1);
  if (!foes.length) return '';
  const mech = !!world.rules.river.mechanizedNeedBridge && !!world.rules.unitTypes[u.type].exploits;
  if (!mech) return 'attack';
  return foes.some((e) => !unbridgedRiver(world, game, hex, e.hex)) ? 'attack' : 'river';
}

export function attackWarning(world: World, game: GameState, u: Unit): string {
  if (!world.rules.unitTypes[u.type].exploits) return '';
  const foes = liveUnits(game, enemyOf(u.side)).filter((e) => distance(e.hex, u.hex) === 1);
  if (!foes.length) return '';
  const blocked = foes.filter((e) => unbridgedRiver(world, game, u.hex, e.hex));
  if (blocked.length !== foes.length) return '';
  return `Heads up: ${u.name} faces the enemy across the ${riverBetween(world, u.hex, blocked[0].hex)} with no bridge, so it can't attack from here.`;
}

// Sides on 10 May 1940, for the Europe map and the land beyond the battle.
export const SIDE_1940: Record<string, { fill: string; label: string }> = {
  axis: { fill: '#a9b896', label: 'Germany and its allies' },
  occupied: { fill: '#c4b8a4', label: 'Occupied by Germany' },
  allied: { fill: '#a8b8d2', label: 'Allies' },
  soviet: { fill: '#d4b0a8', label: 'Soviet Union (neutral for now)' },
};

// Europe beyond the battle: muted coast, nearby borders and 1940 names, with the battle area framed.
export function renderContext(w: number, h: number): string {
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
export function renderEurope(ui: UI): string {
  const world = ui.world!, game = ui.game!, g = geo(world), e = EUROPE;
  const [x0, y0, w, h] = e.bounds;
  // German-held ground inside the battle box, so the box shows how this battle stands right now.
  const held: string[] = [];
  for (let r = 0; r < world.rows; r++) for (let c = 0; c < world.cols; c++) {
    if (controlAt(world, game, [c, r]) !== 'german') continue;
    const [x, y] = g.center([c, r]);
    held.push(`M${(x - g.R).toFixed(0)} ${(y - g.R).toFixed(0)}h${(2 * g.R).toFixed(0)}v${(2 * g.R).toFixed(0)}h-${(2 * g.R).toFixed(0)}z`);
  }
  // Big places inside the battle box, most valuable first, skipping any whose name would overlap one already shown.
  const inBox: [number, number, Place][] = [];
  for (const p of [...world.scenario.places].filter((q) => q.vp >= 4 && q.hex).sort((a, b) => b.vp - a.vp)) {
    const [x, y] = g.center(p.hex!);
    if (!inBox.some(([x2, y2, q]) => Math.abs(y2 - y) < 50 && Math.abs(x2 - x) < (p.name.length + q.name.length) * 13)) inBox.push([x, y, p]);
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
      ${e.cities.filter((c) => big.includes(c.name)).map((c) => `<circle cx="${c.at[0]}" cy="${c.at[1]}" r="7" fill="#6e6252"/><text class="eu-city" x="${c.at[0]}" y="${c.at[1] + 52}">${c.name}</text>`).join('')}
      ${inBox.map(([x, y, p]) => `<circle cx="${x}" cy="${y}" r="6" fill="#3b3125"/><text class="eu-city in" x="${x}" y="${y + 40}">${p.name}</text>`).join('')}
      <rect x="0" y="0" width="${g.width}" height="${g.height}" fill="none" stroke="#b3261e" stroke-width="7"/>
      <text class="eu-here" x="${g.width / 2}" y="${g.height + 70}">${world.scenario.name}: playing now</text>
      ${e.fronts.map((f) => `<g class="eu-front"><circle cx="${f.at[0]}" cy="${f.at[1]}" r="16"/><text x="${f.at[0]}" y="${f.at[1] + 80}">${f.name}</text><text class="when" x="${f.at[0]}" y="${f.at[1] + 134}">${f.when} · coming later</text></g>`).join('')}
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

export function renderMap(ui: UI): string {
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
  // Hexes the player is asked to click (attack marks, order targets): city labels keep off them.
  const hot: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const hexBox = (x: number, y: number) => ({ x0: x - g.R * 0.6, x1: x + g.R * 0.6, y0: y - g.R * 0.6, y1: y + g.R * 0.6 });
  if (game.phase === 'combat') {
    for (const e of liveUnits(game, enemyOf(viewer(game)))) if (visible.has(e.id) && eligibleAttackers(world, game, e).length) attackable.add(e.id);
  }
  const o: string[] = [];
  o.push(`<svg class="map" width="${((g.width + 2 * PAD) * z).toFixed(0)}" height="${((g.height + 2 * PAD) * z).toFixed(0)}" viewBox="${-PAD} ${-PAD} ${(g.width + 2 * PAD).toFixed(1)} ${(g.height + 2 * PAD).toFixed(1)}" xmlns="http://www.w3.org/2000/svg">`);
  o.push(`<defs>${outhatchDef()}</defs>`);
 o.push(`<defs><marker id="arrow-bold" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3" markerHeight="3" orient="auto"><path d="M0 0L10 5L0 10z" fill="#5b21b6"/></marker><marker id="arrow-cautious" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3" markerHeight="3" orient="auto"><path d="M0 0L10 5L0 10z" fill="#7c3aed"/></marker></defs>`);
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
        if (mark === 'attack') { o.push(`<text class="rmark atk" x="${x}" y="${y + 1.2}">⚔<title>From here it can attack</title></text>`); hot.push(hexBox(x, y)); }
        if (mark === 'river') o.push(`<g class="rmark-riv" pointer-events="none"><circle cx="${x}" cy="${y}" r="1.9"/><path d="M${x - 1.3} ${y + 1.3}L${x + 1.3} ${y - 1.3}"/></g>`);
      }
      else if (groupReach.has(key)) o.push(`<polygon class="reach grp" points="${hexPoints(x, y, g.R * 0.86)}"/>`);
      if (targets.has(key)) { o.push(`<polygon class="tgt" points="${hexPoints(x, y, g.R * 0.86)}"/>`); hot.push(hexBox(x, y)); }
      if (supplied && !supplied.has(key)) o.push(`<polygon class="nosup" points="${hexPoints(x, y, g.R)}"/>`);
      if (t.char === 'F') o.push(`<g class="deco" fill="#7f9c6c"><circle cx="${x - 1.6}" cy="${y - 0.8}" r="1.3"/><circle cx="${x + 1.4}" cy="${y - 1.4}" r="1.1"/><circle cx="${x + 0.3}" cy="${y + 1.2}" r="1.3"/></g>`);
      if (t.char === 'H') o.push(`<path class="deco" d="M${x - 3} ${y + 1.2} l1.6 -2 l1.2 1.2 l1.1 -1.6 l2.1 2.4" fill="none" stroke="#9c8a5c" stroke-width=".5"/>`);
      if (t.char === 'X') o.push(`<path class="deco" d="M${x - 3.2} ${y + 2} h6.4" stroke="#5f584f" stroke-width=".9" stroke-dasharray=".9 .6"/>`);
    }
  }
  // Where the selection can go stays bright with a gold outline; the rest of the map dims.
  const lit = [...reach.keys(), ...groupReach];
  if (lit.length) {
    if (sel) lit.push(hexKey(sel.hex));
    const holes = lit.map((k) => { const [c, r] = k.split(',').map(Number); const [x, y] = g.center([c, r]); return `<polygon points="${hexPoints(x, y, g.R)}" fill="black"/>`; }).join('');
    o.push(`<defs><mask id="reach-mask"><rect x="-2000" y="-2000" width="20000" height="20000" fill="white"/>${holes}</mask></defs><rect class="reach-dim" x="-2000" y="-2000" width="20000" height="20000" mask="url(#reach-mask)" pointer-events="none"/>`);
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
  const pontoonLabels: [number, number][] = [];
  for (const [key, name] of world.riverEdges) {
    const [a, b] = key.split('|').map((s) => s.split(',').map(Number) as Hex);
    const [x1, y1] = g.center(a), [x2, y2] = g.center(b);
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy);
    const px = (-dy / L) * g.R * 0.5, py = (dx / L) * g.R * 0.5;
    o.push(`<line class="river" x1="${(mx + px).toFixed(2)}" y1="${(my + py).toFixed(2)}" x2="${(mx - px).toFixed(2)}" y2="${(my - py).toFixed(2)}"><title>${name}</title></line>`);
    const built = game.bridgesBuilt.includes(key), blown = game.bridgesBlown.includes(key), orig = world.bridges.has(key);
    // With a tank or motorised unit selected, rivers it can't cross near it turn dark ink (ground, not the enemy).
    if (selMech && !built && (!orig || blown) && (reach.has(hexKey(a)) || reach.has(hexKey(b)) || sameHex(a, sel!.hex) || sameHex(b, sel!.hex))) {
      o.push(`<line class="river-block" x1="${(mx + px).toFixed(2)}" y1="${(my + py).toFixed(2)}" x2="${(mx - px).toFixed(2)}" y2="${(my - py).toFixed(2)}"><title>${name}: no bridge, tanks and trucks can't cross or attack here</title></line>`);
    }
    // Bridges as small planks across the river (pontoons dashed), so a newcomer can see where tanks cross.
    // With a tank or motorised unit selected, the crossings it can use nearby glow green.
    const near = selMech && (reach.has(hexKey(a)) || reach.has(hexKey(b)) || sameHex(a, sel!.hex) || sameHex(b, sel!.hex));
    if (built || (orig && !blown)) {
      const ux = dx / L, uy = dy / L, vx = -uy, vy = ux, len = L * (built ? 0.42 : 0.38), w = g.R * (built ? 0.3 : 0.26);
      const pt = (su: number, sv: number) => `${(mx + ux * su * len / 2 + vx * sv * w / 2).toFixed(2)},${(my + uy * su * len / 2 + vy * sv * w / 2).toFixed(2)}`;
      const plank = `${pt(-1, -1)} ${pt(1, -1)} ${pt(1, 1)} ${pt(-1, 1)}`;
      if (near) o.push(`<polygon class="bridge-ok" points="${plank}"/>`);
      o.push(`<polygon class="${built ? 'pontoon' : 'bridge'}" points="${plank}"/>`);
      if (built && firstUseOn('pontoon')) pontoonLabels.push([mx + vx * w * 1.6, my + vy * w * 1.6]);
    } else if (orig && blown) o.push(`<path class="blown" d="M${mx - 1.3} ${my - 1.3} l2.6 2.6 M${mx + 1.3} ${my - 1.3} l-2.6 2.6"/>`);
  }
  // First sightings of your own pontoon say what it is (fades after a few turns, like the other glyph words).
  // One label per group of planks: a pontoon bridges several edges side by side (round 11 review saw it twice).
  const labelAt = pontoonLabels.filter((p, i) => pontoonLabels.slice(0, i).every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) > g.R * 4));
  for (const [x, y] of labelAt.slice(0, 2)) o.push(`<text class="fu-map" x="${x.toFixed(2)}" y="${y.toFixed(2)}" style="font-size:${(g.R * 0.42).toFixed(2)}px" pointer-events="none">your bridge</text>`);
  if (targetIni?.effect === 'buildBridge') {
    const edges = new Set([...targets].flatMap((k) => pontoonEdges(world, game, k.split(',').map(Number) as Hex)));
    for (const key of edges) {
      const [a, b] = key.split('|').map((s) => s.split(',').map(Number) as Hex);
      const [x1, y1] = g.center(a), [x2, y2] = g.center(b);
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1;
      o.push(`<line class="pontoon-preview" x1="${mx - dx * 0.3}" y1="${my - dy * 0.3}" x2="${mx + dx * 0.3}" y2="${my + dy * 0.3}" pointer-events="none"/>`);
    }
  }
  // The selected unit's supply route: green back to where supply comes from, or orange to where it breaks.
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
  // Plan vs reality (round 11.13): in your Attack and Exploit, each arrow given this turn shows as planned beside
  // where its units really went, instead of the live arrow.
  const pvr = renderPlanVs(ui);
  o.push(pvr);
  const noted = new Set(pvr ? (ui.planVs?.arrows ?? []).map((p) => p.id) : []);
  // Your arrow orders: a broad violet arrow from the units to their destination, solid for Bold, dashed for Cautious.
  for (const a of game.arrows ?? []) {
    if (a.side !== viewer(game) || noted.has(a.id)) continue;
    const units = a.unitIds.map((id) => game.units.find((u) => u.id === id && u.onMap)).filter((u): u is Unit => !!u);
    if (!units.length) continue;
    const pts = units.map((u) => g.center(u.hex));
    const x1 = pts.reduce((s2, p) => s2 + p[0], 0) / pts.length, y1 = pts.reduce((s2, p) => s2 + p[1], 0) / pts.length;
    const [x2, y2] = g.center(a.target);
    const L = Math.hypot(x2 - x1, y2 - y1);
    const tip = `${a.intent === 'bold' ? 'Bold' : 'Cautious'} arrow order: ${units.map((u) => u.name).join(', ')}`;
    if (L > g.R) {
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2 - L * 0.08;
      o.push(`<path class="intent ${a.intent}" d="M${x1.toFixed(1)} ${y1.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}" marker-end="url(#arrow-${a.intent})"><title>${tip}</title></path>`);
    }
    o.push(`<circle class="intent-dest ${a.intent}${a.stalled ? ' stalled' : ''}" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="${(g.R * 0.55).toFixed(1)}" pointer-events="none"/>`);
    if (a.stalled) o.push(`<text class="intent-flag" x="${x1.toFixed(1)}" y="${(y1 - g.R * 0.9).toFixed(1)}" text-anchor="middle">stalled</text>`);
  }
  // Arrows for the enemy moves you could see during its last turn.
  if (ui.aiReport && !ui.studyView && !ui.film && (game.phase === 'command' || game.phase === 'move')) {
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
  // The real 1940 front under the units: this turn's line as a yardstick while you play (round 11.14), and the last
  // turn's on the final map for History's verdict.
  if (game.gameOver ? ui.reviewing : ghostOn(ui)) o.push(renderFront1940(ui));
  o.push(renderGoalMarks(ui)); // round 11.17: the plan's goals, round their places
  o.push(renderDangerLayer(ui)); // under the units, over the ground
  // Known results: reserve rings (yours, found enemy ones, and possible ones for the attack being planned) and pursuit.
  let knownCands: string[] = [];
  if (isKnownGame(game)) {
    const tgt = ui.target ? game.units.find((u) => u.id === ui.target && u.onMap) : undefined;
    const atk = tgt ? game.units.filter((u) => ui.attackers.has(u.id) && u.onMap) : [];
    const kf = tgt && atk.length ? knownForecast(world, atk, tgt, game, { style: ui.attackStyle ?? undefined, viewer: viewer(game) }) : undefined;
    // Rings only where a reserve could change the result.
    knownCands = kf?.reserve.ifJoins && kf.reserve.ifJoins.result !== kf.result ? kf.reserve.candidates : [];
    o.push(renderKnownLayer(ui, knownCands));
  }
  // Units, back rows first so figures in front overlap the ones behind, like on a table.
  const look = lookFor(z, g.R);
  const tr = lookTransition(world, look);
  const fade = tr.prev ? { prev: tr.prev, elapsed: tr.elapsed } : undefined;
  const shown = liveUnits(game).filter((u) => visible.has(u.id)).sort((a, b) => a.hex[1] - b.hex[1] || a.hex[0] - b.hex[0]);
  const filmGone = (ui.film?.gone ?? []).map((x) => game.units.find((u) => u.id === x.id)).filter((u): u is Unit => !!u);
  o.push(unitArtDefs([...shown, ...filmGone].map((u) => ({ nation: artNation(u.nation, u.side), type: artType(u.type) })), fade ? [look, fade.prev] : [look], z, g.R));
  const views = new Map<string, UnitView>();
  for (const u of shown) {
    const hl = sel?.id === u.id || ui.target === u.id || ui.attackers.has(u.id) || ui.group.has(u.id);
    const v = unitView(ui, u, hl);
    views.set(u.id, v);
    o.push(filmWrap(ui, u.id, renderUnit(ui, u, v, attackable.has(u.id), look, fade)));
  }
  // The enemy-turn film (round 11.16): your units it destroyed stand where they were until their moment.
  o.push(renderFilmGone(ui, (id, hex) => {
    const u = game.units.find((x) => x.id === id)!, at = { ...u, hex, onMap: true, steps: Math.max(1, u.steps) };
    return renderUnit(ui, at, unitView(ui, at, false), false, look);
  }));
  // Nameplates, above every unit. Zoomed in, every unit shows its number; the name joins it where it fits without
  // covering another unit or plate (selected units first, then yours), so a plate never hides a neighbour.
  // The full plate also shows on hover.
  // Zoomed out (tiles), the plate shows only for selected units and on hover.
  type Box = { x0: number; x1: number; y0: number; y1: number };
  const taken: { id: string; box: Box }[] = shown.map((u) => { const v = views.get(u.id)!; return { id: u.id, box: unitBox(v.x, v.y, g.R, look) }; });
  const plates = shown.map((u) => ({ u, v: views.get(u.id)!, p: unitPlate(views.get(u.id)!, look, hexKey(u.hex), u.side === viewer(game)) }));
  if (look !== 'tile') for (const { u, p } of plates) taken.push({ id: u.id, box: p.chip! });
  const rank = (x: (typeof plates)[number]) => (x.v.selected ? 0 : x.u.side === viewer(game) ? 1 : 2);
  const modes = new Map<string, 'chip' | 'full'>();
  for (const x of [...plates].sort((a, b) => rank(a) - rank(b))) {
    const fits = (look === 'tile' && x.v.selected) || (look !== 'tile' && !taken.some((t) => t.id !== x.u.id && overlaps(t.box, x.p.full)));
    modes.set(x.u.id, fits ? 'full' : 'chip');
    if (fits) taken.push({ id: x.u.id, box: x.p.full });
  }
  // During the film the plates would sit where the units end up, so they wait for it to finish.
  if (!ui.film) o.push(`<g class="plates${fade ? ' fade-in' : ''}"${fade ? ` style="animation-delay:${-Math.round(fade.elapsed)}ms"` : ''}>${plates.map((x) => x.p.svg(modes.get(x.u.id)!)).join('')}</g>`);
  // Cities and objectives: name tags drawn over the map. A tag sits in its hex when the hex is empty; with a unit
  // there it moves to a free side (above, below, right, left, then further out), never over a unit or nameplate.
  // If no side is free it shrinks and fades. Text never gets smaller than a legible size on screen.
  if (world.map) {
    const occupied = (h: Hex) => { const u = unitAt(game, h); return !!u && visible.has(u.id); };
    const placed: Box[] = [...taken.map((t) => t.box), ...hot, ...ghostBoxes(ui)];
    // The clarity layer's "in danger" labels under exposed units count as taken too.
    if (game.side === viewer(game) && game.phase === 'exploit' && !game.gameOver) {
      for (const ex of exposedUnits(world, game, viewer(game), visible)) { const [ux, uy] = g.center(ex.unit.hex); const ly = labelBelow(uy, g.R, z); placed.push({ x0: ux - 5, x1: ux + 5, y0: ly - 2.2, y1: ly + 0.8 }); }
    }
    const area = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    const unitBottom = look === 'tile' ? g.R * 0.95 : g.R * 0.66;
    // Objectives first, so the important names get the best spots.
    const cities = [...world.map.cities].sort((a, b) => Number(!!placeAt(world, b.hex as Hex)) - Number(!!placeAt(world, a.hex as Hex)));
    for (const c of cities) {
      const hex = c.hex as Hex;
      const [x, y] = g.center(hex);
      const place = placeAt(world, hex);
      let fs = Math.max(place ? 2.9 : 2.3, (place ? 11 : 9.5) / z);
      const sizeOf = (fs: number) => {
        const pen = place ? pennantFor(world, game, place) : null; // the clock pennant (clock.ts)
        const vpT = place ? String(place.vp) : '', erT = pen?.text ?? '';
        const nameW = c.name.length * fs * (place ? 0.62 : 0.56);
        const vpW = place ? vpT.length * fs * 0.62 + fs * 0.35 : 0, erW = erT ? erT.length * fs * 0.62 + fs * 0.35 : 0;
        const w = place ? fs * 0.5 + fs * 0.9 + nameW + fs * 0.28 + vpW + (erW ? erW + fs * 0.2 : 0) + fs * 0.28 : nameW + fs * 0.35;
        return { vpT, erT, nameW, vpW, w, pen };
      };
      let m = sizeOf(fs);
      const occ = occupied(hex);
      // Candidate spots: [centre x, baseline y].
      const cands = (fs: number, w: number): [number, number][] => {
        const above = y - g.R - fs * 0.25, below = y + Math.max(g.R + fs * 0.7, (occ ? unitBottom : 0) + fs * 1.15);
        const side = y + fs * 0.35, dx = g.R * 0.92 + w / 2;
        return [...(occ ? [] : [[x, y + g.R * 0.45] as [number, number]]), [x, above], [x, below], [x + dx, side], [x - dx, side],
          [x, above - fs * 1.7], [x, below + fs * 1.7], [x + dx, side - fs * 1.7], [x - dx, side - fs * 1.7]];
      };
      const boxAt = ([cx, t]: [number, number], fs: number, w: number): Box => ({ x0: cx - w / 2, x1: cx + w / 2, y0: t - fs * 1.05, y1: t + fs * 0.5 });
      let spot = cands(fs, m.w).find((p) => !placed.some((b) => overlaps(b, boxAt(p, fs, m.w))));
      let faded = false;
      if (!spot) {
        // Nowhere free: a smaller tag in the least crowded spot, faded so the units under it still read.
        fs = Math.max(fs * 0.8, 2);
        m = sizeOf(fs);
        const all = cands(fs, m.w);
        const cost = (p: [number, number]) => placed.reduce((s2, b) => s2 + area(b, boxAt(p, fs, m.w)), 0);
        spot = all.find((p) => cost(p) === 0);
        if (!spot) { spot = all.reduce((best, p) => (cost(p) < cost(best) ? p : best), all[0]); faded = true; }
      }
      const [cx, ty] = spot;
      placed.push(boxAt(spot, fs, m.w));
      const fsty = `font-size:${fs.toFixed(2)}px`;
      if (place) {
        const owner = game.owners[hexKey(place.hex!)];
        const { vpT, erT, nameW, vpW, w, pen } = m;
        const bw = (t: string) => t.length * fs * 0.62 + fs * 0.35;
        const badge = (t: string, bx: number, cls: string) => `<rect class="tag-b ${cls}" x="${bx.toFixed(2)}" y="${(ty - fs * 0.78).toFixed(2)}" width="${bw(t).toFixed(2)}" height="${(fs * 1.05).toFixed(2)}" rx="${(fs * 0.5).toFixed(2)}"/><text class="tag-bt" style="font-size:${(fs * 0.76).toFixed(2)}px" x="${(bx + bw(t) / 2).toFixed(2)}" y="${(ty - fs * 0.02).toFixed(2)}">${t}</text>`;
        const x0 = cx - w / 2, nx = x0 + fs * 0.5 + fs * 0.9;
        o.push(`<g class="ctag${faded ? ' faded' : ''}" pointer-events="none"><rect class="tag" x="${x0.toFixed(2)}" y="${(ty - fs * 1.05).toFixed(2)}" width="${w.toFixed(2)}" height="${(fs * 1.55).toFixed(2)}" rx="${(fs * 0.4).toFixed(2)}" style="--own:${sideColor(world, owner)};stroke-width:${(fs * 0.12).toFixed(2)}px"/>
          <circle cx="${(x0 + fs * 0.28 + fs * 0.4).toFixed(2)}" cy="${(ty - fs * 0.3).toFixed(2)}" r="${(fs * 0.36).toFixed(2)}" fill="${sideColor(world, owner)}" stroke="#fff" stroke-width="${(fs * 0.1).toFixed(2)}"/>
          <text class="city obj" style="${fsty}" x="${nx.toFixed(2)}" y="${ty.toFixed(2)}">${c.name}</text>
          ${badge(vpT, nx + nameW + fs * 0.28, 'vp')}${erT && pen ? badge(erT, nx + nameW + fs * 0.28 + vpW + fs * 0.2, `early ${pen.state}`) + (pen.state === 'missed' ? `<line class="tag-strike" x1="${(nx + nameW + fs * 0.28 + vpW + fs * 0.3).toFixed(2)}" x2="${(nx + nameW + fs * 0.28 + vpW + fs * 0.1 + erT.length * fs * 0.62 + fs * 0.25).toFixed(2)}" y1="${(ty - fs * 0.27).toFixed(2)}" y2="${(ty - fs * 0.27).toFixed(2)}" style="stroke-width:${(fs * 0.1).toFixed(2)}px"/>` : '') : ''}<title>${c.name}: worth ${place.vp} to whoever holds it at the end. Held by ${sideName(world, owner)}.${pen ? ` ${pen.title}.` : ''}</title></g>`);
      } else {
        o.push(`<text class="city${faded ? ' faded' : ''}" style="${fsty};stroke-width:${(fs * 0.3).toFixed(2)}px" x="${cx.toFixed(2)}" y="${ty.toFixed(2)}" pointer-events="none">${c.name}</text>`);
      }
    }
  }
  // The clarity layer (pins, ghosts, danger rings, replay) sits on top as its own layer.
  o.push(renderClarityLayer(ui));
  o.push(renderKnownTop(ui, knownCands)); // over labels: reserve "?" tags and pursuit
  if (ui.showHex) {
    const [x, y] = g.center(ui.showHex);
    o.push(`<polygon class="show-hex" points="${hexPoints(x, y, g.R * 0.95)}"/>`);
  }
  if (ui.lastOutcome?.hexVacated) {
    const [x, y] = g.center(ui.lastOutcome.hexVacated);
    o.push(`<polygon class="vacated" points="${hexPoints(x, y, g.R * 0.86)}" pointer-events="none"/>`);
  }
  // The result stamp's retreat arrow: where the defender was pushed to.
  const lo = ui.lastOutcome;
  if (lo?.at && lo.defId) {
    const d = game.units.find((u) => u.id === lo.defId);
    if (d?.onMap && !sameHex(d.hex, lo.at)) {
      const [x1, y1] = g.center(lo.at), [x2, y2] = g.center(d.hex);
      const L = Math.hypot(x2 - x1, y2 - y1) || 1;
      o.push(`<line class="retreat" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${(x2 - ((x2 - x1) / L) * g.R * 0.6).toFixed(1)}" y2="${(y2 - ((y2 - y1) / L) * g.R * 0.6).toFixed(1)}" marker-end="url(#arrow)" pointer-events="none"/>`);
    }
  }
  // Hover-to-map highlights (focus.ts) draw here, on top of everything, without redrawing the map.
  o.push(renderSupplyLayer(ui, sel));
  o.push(renderHqLayer(ui, sel));
  o.push(renderPlanLayer(ui)); // round 11.11: the opening plan being reviewed
  o.push(renderStudyLayer(ui));
  o.push(renderFilmLayer(ui)); // the move that would have won, replayed over the units (round 11.15)
  o.push('<g id="hl-layer" pointer-events="none"></g>');
  o.push('</svg>');
  return o.join('');
}

// Grey hatch: outside supply (and the ground beyond the battle box). The Key draws its swatch with the same pattern.
export const outhatchDef = (id = 'outhatch'): string => `<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="rgba(120,120,120,.10)"/><line x1="0" y1="0" x2="0" y2="6" stroke="rgba(90,90,90,.16)" stroke-width="1.6"/></pattern>`;

export const BADGES = {
  supply: { color: '#ef6c00', text: 'Orange dot: out of supply. Half attack and moves; loses a step after 2 turns cut off. Reopen a route to your map edge or a held city.' },
  disrupt: { color: '#64748b', text: 'Grey dashed ring: disrupted by an air strike. Half attack until its side\'s next turn, and easier to hit.' },
  digIn: { color: '#8d6e4f', text: 'Brown dot: dug in. Harder to attack this turn.' },
  rail: { color: '#14b8a6', text: 'Teal dot: can move by rail this turn.' },
  danger: { color: '#c62828', text: 'Red dot: in danger. Enemy units close by could attack it at bad odds next turn' },
  exposed: { color: '#ef6c00', hollow: true, text: 'Hollow orange dot: out on a limb. No friendly unit within 2 hexes, so it is easy to surround and cut off. Bring infantry up or pull it back.' },
  shaken: { color: '#e83e8c', text: 'Pink dot: shaken. Panic has spread through these reservists: attacks on it are 1 step better until its next turn.' },
  standFast: { color: '#374151', text: 'Dark dot: ordered to stand fast. Retreats become step losses, and attackers can\'t advance into its hex. Full combined arms (tanks, infantry and support) ignores it.' },
  preparing: { color: '#7c3aed', text: 'Violet dot: preparing an attack. Next turn its attack on the marked hex is 1 step better and ignores thick armour, but it can\'t advance afterwards.' },
  reserve: { color: '#5bc0eb', text: 'Light blue dot: in reserve. A tank or motorised unit that held back last turn, so friendly units next to it defend at odds one step better until it is used.' },
};

// Out on a limb: one of the viewer's own units with no friend within 2 hexes, standing on enemy ground
// (past the front line). Uses only what the player can see.
export function lonely(world: World, game: GameState, u: Unit): boolean {
  if (u.side !== viewer(game) || world.rules.unitTypes[u.type].movement === 0 || world.rules.unitTypes[u.type].hq) return false;
  if (liveUnits(game, u.side).some((f) => f.id !== u.id && !world.rules.unitTypes[f.type].hq && distance(f.hex, u.hex) <= 2)) return false;
  return controlAt(world, game, u.hex) === enemyOf(u.side);
}

// Could this unit of the player's be destroyed next turn? Counts the attack of seen enemy units within 2 hexes
// against its defence, and whether it has anywhere to retreat to.
export function danger(world: World, game: GameState, u: Unit): string {
  if (u.side !== viewer(game) || world.rules.unitTypes[u.type].movement === 0) return '';
  const seen = visibleEnemies(world, game, u.side);
  // The shared exposed-unit check: alone, with enemies that can reach it next turn.
  const ex = exposureOf(world, game, u, seen);
  if (ex) return `: it is alone, and ${ex.threats.length} enemy unit${ex.threats.length > 1 ? 's' : ''} can reach it next turn`;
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

export function earlyOpen(world: World, game: GameState, p: Place): boolean {
  return !!p.early && game.turn <= p.early.by && !game.early?.includes(p.name);
}

export function unitBadges(world: World, game: GameState, u: Unit) {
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
  if (hasEffect(game, 'shaken', u.id)) out.push(BADGES.shaken);
  if (u.defenceOrder === 'standFast' && canStandFast(u) && orderKnown(game, viewer(game), u)) out.push(BADGES.standFast);
  if (u.preparing && u.preparing.turn >= game.turn - 1) out.push(BADGES.preparing);
  return out;
}

export function hqNote(world: World, u: Unit): string {
  return world.rules.unitTypes[u.type].hq ? 'Headquarters: a moving supply depot. If it is destroyed or cut off, your side gets 1 less command point each turn. A destroyed one is rebuilt once, 2 turns later, at a safe city.' : '';
}

export function movesNote(world: World, game: GameState, u: Unit, m: number): string {
  if (world.rules.unitTypes[u.type].movement === 0) return 'fortress, never moves';
  if (u.reserveSet !== undefined && u.side === viewer(game)) return 'in reserve: holds still';
  if (u.side !== viewer(game) || game.phase === 'command') return 'per turn';
  if (m > 0) return 'left this turn';
  return game.phase === 'combat' ? 'no moving while attacking' : 'already moved';
}

export function unitSummary(world: World, game: GameState, u: Unit): string {
  const n = unitNums(world, game, u);
  const type = world.rules.unitTypes[u.type];
  return [`${u.name} (${type.name.toLowerCase()}, ${u.quality})`,
    `Attack ${n.a} · Defence ${n.d} · Moves ${n.m} (${movesNote(world, game, u, n.m)})`,
    `Strength ${u.steps} of ${type.maxSteps}`,
    traitsKnown(game, viewer(game), u) ? (u.traits ?? []).map((t) => TRAIT_TEXT[t].text).join('\n') : 'Traits unknown until you probe it, attack it, or stay next to it for a whole turn.',
    hqNote(world, u),
    ...unitBadges(world, game, u).map((b) => b.text)].join('\n');
}

// One unit in look D (src/ui/units.ts): a tile when zoomed out, a figurine on a base when zoomed in. The nameplate
// (big number, name, strength) is drawn in its own layer above every unit, see renderMap. During a crossfade the
// look that is going out is drawn too, fading away.
export function unitView(ui: UI, u: Unit, highlighted: boolean): UnitView {
  const world = ui.world!, game = ui.game!;
  const g = geo(world);
  const [x, y] = g.center(u.hex);
  const type = world.rules.unitTypes[u.type];
  const mine = u.side === viewer(game);
  const spent = mine && ((game.phase === 'combat' && u.hasAttacked) || ((game.phase === 'move' || game.phase === 'exploit') && u.movesLeft === 0));
  // One big number: attack strength, rounded (defence for units that only defend). Defence and moves on hover.
  const att = attackStrength(world, u, game);
  return {
    x, y, R: g.R, zoom: ui.zoom, nation: artNation(u.nation, u.side), type: artType(u.type),
    steps: u.steps, maxSteps: type.maxSteps, big: att > 0 ? Math.round(att) : Math.round(defenseStrength(world, u)), def: att <= 0, name: u.name,
    selected: highlighted, spot: ui.tutorial !== null && COACH[ui.tutorial]?.spot === u.id, spent,
    disrupted: hasEffect(game, 'disrupt', u.id), garrison: !!u.garrison, quality: u.quality,
    badges: unitBadges(world, game, u).filter((b) => b !== BADGES.disrupt), disruptText: BADGES.disrupt.text,
  };
}

export function renderUnit(ui: UI, u: Unit, v: UnitView, attackable: boolean, look: Look, fade?: { prev: Look; elapsed: number }): string {
  const world = ui.world!, game = ui.game!;
  const g = geo(world);
  const mine = u.side === viewer(game);
  const delay = fade ? ` style="animation-delay:${-Math.round(fade.elapsed)}ms"` : '';
  return `<g data-hex="${hexKey(u.hex)}" class="unit ${mine ? 'mine' : 'foe'} side-${u.side} ${v.spent ? 'spent' : ''} ${v.spot ? 'spot' : ''}${v.selected ? ' keep' : ''}">
    ${attackable ? `<polygon class="attackable" points="${hexPoints(v.x, v.y, g.R * 0.92)}"/>` : ''}
    ${fade ? `<g class="art look-${fade.prev} fade-out"${delay}>${unitArt(v, fade.prev)}</g>` : ''}
    <g class="art look-${look}${fade ? ' fade-in' : ''}"${delay}>${unitArt(v, look)}</g>
    ${!u.inSupply ? `<polygon class="pocket" points="${hexPoints(v.x, v.y, g.R * (look === 'tile' ? 1.0 : 0.97))}"><title>${BADGES.supply.text}</title></polygon>` : ''}
    <title>${unitSummary(world, game, u)}</title>
  </g>`;
}
