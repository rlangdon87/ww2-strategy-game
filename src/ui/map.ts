import { HELD_AT_SUPPLY } from '../engine/arrows';
import { frontOn, renderFrontLayer } from './front';
import { renderCmdLayer } from './commander-ui';
import { renderStrikeBack } from './strike-back';
import { type CombatOutcome, RESULT_TEXT, attackStrength, defenseStrength, eligibleAttackers, knownForecast, previewCombat } from '../engine/combat';
import {
  advanceAfterCombat, attack, availableInitiatives, cutOffLimits, cloneState, initiativeTargets, moveUnit, newGame, nextPhase,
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
import { EDGE_B, EDGE_R, EUROPE, PAD, UI, dateOf, geo, hexPoints, isKnownGame, sideColor, sideName, supplied0, unitNums, viewer, visibleIds } from './core';
import { COACH } from './panels';
import { ghostBoxes, renderClarityLayer } from './overlay';
import { exposedUnits, exposureOf } from './clarity';
import { renderPlanLayer } from './plan-sketch';
import { labels as beyondLabels } from './europe-map';
import { atlasBase, atlasBorders, atlasControl } from './atlas';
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

// The land beyond the battle and the Europe view live in europe-map.ts.
export { renderEurope } from './europe-map';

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
  // EDGE_R/EDGE_B: scroll room past the right column and the bottom bar, drawn as more of the land beyond.
  const vw = g.width + 2 * PAD + EDGE_R / z, vh = g.height + 2 * PAD + EDGE_B / z;
  o.push(`<svg class="map atlas-on" width="${(vw * z).toFixed(0)}" height="${(vh * z).toFixed(0)}" viewBox="${-PAD} ${-PAD} ${vw.toFixed(1)} ${vh.toFixed(1)}" xmlns="http://www.w3.org/2000/svg">`);
  o.push(`<defs>${outhatchDef()}</defs>`);
 o.push(`<defs><marker id="arrow-bold" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3" markerHeight="3" orient="auto"><path d="M0 0L10 5L0 10z" fill="#5b21b6"/></marker><marker id="arrow-cautious" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3" markerHeight="3" orient="auto"><path d="M0 0L10 5L0 10z" fill="#7c3aed"/></marker></defs>`);
  o.push(`<defs><marker id="arrow" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#b3261e"/></marker></defs>`);
  // Real Europe around the battle; the battle's own sea and land are cut to the hex grid's zigzag edge.
  // One real map under the battle and the land around it, with who holds what laid over it as soft colour.
  o.push(atlasBase(), atlasControl(world, game));
  for (let r = 0; r < world.rows; r++) {
    for (let c = 0; c < world.cols; c++) {
      const hex: Hex = [c, r];
      const t = terrainAt(world, hex);
      if (t.impassable) continue;
      const [x, y] = g.center(hex);
      const key = hexKey(hex);
      // Forests and hills get their own light wash above the side colour, so terrain reads at a glance.
      const fill = t.char === 'F' ? 'rgba(84,124,70,.24)' : t.char === 'H' ? 'rgba(160,128,78,.2)' : 'FHPS.'.includes(t.char) ? 'transparent' : t.color;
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
  o.push(atlasBorders(), beyondLabels(g.width, g.height, z));
  // A front line runs where control changes (the ground itself is coloured by the atlas layer).
  const front: string[] = [];
  for (let r = 0; r < world.rows; r++) {
    for (let c = 0; c < world.cols; c++) {
      const side = controlAt(world, game, [c, r]);
      if (!side) continue;
      const [x, y] = g.center([c, r]);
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
  // Pontoons are built only by a side with the Pontoon bridge order: the other side sees "enemy bridge" (round 13).
  const ownPontoon = world.rules.initiatives.some((i) => i.effect === 'buildBridge' && i.side === viewer(game));
  const bridgeWord = `${ownPontoon ? 'your' : 'enemy'} bridge`;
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
    // Engine PR 112: an arrow held back so as not to outrun supply says so ("held: supply"), not just "stalled".
    if (a.stalled) o.push(`<text class="intent-flag" x="${x1.toFixed(1)}" y="${(y1 - g.R * 0.9).toFixed(1)}" text-anchor="middle">${a.stalled === HELD_AT_SUPPLY ? 'held: supply' : 'stalled'}<title>${a.stalled}</title></text>`);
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
  const frontView = frontOn(ui) && !ui.film; // the front view: armies over faded corps (front.ts); the film shows corps
  if (frontView) o.push('<g class="front-dim">');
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
  if (frontView) o.push('</g>');
  // Nameplates, above every unit. Zoomed in, every unit shows its number; the name joins it where it fits without
  // covering another unit or plate (selected units first, then yours), so a plate never hides a neighbour.
  // The full plate also shows on hover.
  // Zoomed out (tiles), the plate shows only for selected units and on hover.
  type Box = { x0: number; x1: number; y0: number; y1: number };
  const taken: { id: string; box: Box }[] = shown.map((u) => { const v = views.get(u.id)!; return { id: u.id, box: unitBox(v.x, v.y, g.R, look) }; });
  const plates = shown.map((u) => ({ u, v: views.get(u.id)!, p: unitPlate(views.get(u.id)!, look, hexKey(u.hex), u.side === viewer(game)) }));
  if (look !== 'tile') for (const { u, p } of plates) taken.push({ id: u.id, box: p.chip! });
  const rank = (x: (typeof plates)[number]) => (x.v.selected ? 0 : x.u.side === viewer(game) ? 1 : 2);
  // Cities and objectives: name tags pinned to their city (round 13 UX: they drifted, shrank and faded at a busy
  // front). An empty city hex carries its tag inside it. With a unit there, the tag takes the first free side right
  // beside the hex (above, below, right, left) with a small pointer to its city; if none is free, it sits on its own
  // hex over the top of the unit's figure. Always full size, never faded, never over a strength number. Tags go
  // before nameplates, so a plate that would cover a tag shows only its number.
  const tagsSvg: string[] = [];
  const tagBoxes: Box[] = [];
  if (world.map) {
    const occupied = (h: Hex) => { const u = unitAt(game, h); return !!u && visible.has(u.id); };
    const bodies: Box[] = taken.map((t) => t.box); // unit figures and their number chips
    const placed: Box[] = [...hot, ...ghostBoxes(ui)];
    // The clarity layer's "in danger" labels under exposed units count as taken too.
    if (game.side === viewer(game) && game.phase === 'exploit' && !game.gameOver) {
      for (const ex of exposedUnits(world, game, viewer(game), visible)) { const [ux, uy] = g.center(ex.unit.hex); const ly = labelBelow(uy, g.R, z); placed.push({ x0: ux - 5, x1: ux + 5, y0: ly - 2.2, y1: ly + 0.8 }); }
    }
    const unitBottom = look === 'tile' ? g.R * 0.95 : g.R * 0.66;
    // Objectives first, so the important names get the best spots.
    const cities = [...world.map.cities].sort((a, b) => Number(!!placeAt(world, b.hex as Hex)) - Number(!!placeAt(world, a.hex as Hex)));
    for (const c of cities) {
      const hex = c.hex as Hex;
      const [x, y] = g.center(hex);
      const place = placeAt(world, hex);
      const fs = Math.max(place ? 2.9 : 2.3, (place ? 11 : 9.5) / z);
      const pen = place ? pennantFor(world, game, place) : null; // the clock pennant (clock.ts)
      // Round 13: the value reads as points ("+4", like the aim strip), not a bare number.
      const vpT = place ? `+${place.vp}` : '', erT = pen?.text ?? '';
      const nameW = c.name.length * fs * (place ? 0.62 : 0.56);
      const vpW = place ? vpT.length * fs * 0.62 + fs * 0.35 : 0, erW = erT ? erT.length * fs * 0.62 + fs * 0.35 : 0;
      const w = place ? fs * 0.5 + fs * 0.9 + nameW + fs * 0.28 + vpW + (erW ? erW + fs * 0.2 : 0) + fs * 0.28 : nameW + fs * 0.35;
      const occ = occupied(hex);
      // Candidate spots: [centre x, baseline y, where the pointer goes].
      type Spot = [number, number, 'in' | 'up' | 'down' | 'left' | 'right'];
      const above = y - g.R - fs * 0.25, below = y + Math.max(g.R + fs * 0.7, (occ ? unitBottom : 0) + fs * 1.15);
      const side = y + fs * 0.35, dx = g.R * 0.92 + w / 2;
      const inHex: Spot = occ ? [x, y - g.R * 0.32, 'in'] : [x, y + g.R * 0.45, 'in'];
      const ring: Spot[] = [[x, above, 'down'], [x, below, 'up'], [x + dx, side, 'left'], [x - dx, side, 'right']];
      const cands: Spot[] = occ ? ring : [inHex, ...ring];
      const boxAt = ([cx, t]: Spot): Box => ({ x0: cx - w / 2, x1: cx + w / 2, y0: t - fs * 1.05, y1: t + fs * 0.5 });
      const spot = cands.find((p) => ![...bodies, ...placed, ...tagBoxes].some((bx) => overlaps(bx, boxAt(p)))) ?? inHex;
      const [cx, ty, ptr] = spot;
      tagBoxes.push(boxAt(spot));
      const fsty = `font-size:${fs.toFixed(2)}px`;
      if (place) {
        const owner = game.owners[hexKey(place.hex!)];
        const bw = (t: string) => t.length * fs * 0.62 + fs * 0.35;
        const badge = (t: string, bx: number, cls: string) => `<rect class="tag-b ${cls}" x="${bx.toFixed(2)}" y="${(ty - fs * 0.78).toFixed(2)}" width="${bw(t).toFixed(2)}" height="${(fs * 1.05).toFixed(2)}" rx="${(fs * 0.5).toFixed(2)}"/><text class="tag-bt" style="font-size:${(fs * 0.76).toFixed(2)}px" x="${(bx + bw(t) / 2).toFixed(2)}" y="${(ty - fs * 0.02).toFixed(2)}">${t}</text>`;
        const x0 = cx - w / 2, nx = x0 + fs * 0.5 + fs * 0.9;
        const y0 = ty - fs * 1.05, y1 = ty + fs * 0.5, k = fs * 0.42;
        // The pointer: a small notch from the tag's edge toward its city, so a tag beside the hex still reads as its.
        const pt = ptr === 'down' ? `M${(cx - k).toFixed(2)} ${y1.toFixed(2)} L${cx.toFixed(2)} ${(y1 + k).toFixed(2)} L${(cx + k).toFixed(2)} ${y1.toFixed(2)}Z`
          : ptr === 'up' ? `M${(cx - k).toFixed(2)} ${y0.toFixed(2)} L${cx.toFixed(2)} ${(y0 - k).toFixed(2)} L${(cx + k).toFixed(2)} ${y0.toFixed(2)}Z`
          : ptr === 'left' ? `M${x0.toFixed(2)} ${(ty - fs * 0.27 - k).toFixed(2)} L${(x0 - k).toFixed(2)} ${(ty - fs * 0.27).toFixed(2)} L${x0.toFixed(2)} ${(ty - fs * 0.27 + k).toFixed(2)}Z`
          : ptr === 'right' ? `M${(x0 + w).toFixed(2)} ${(ty - fs * 0.27 - k).toFixed(2)} L${(x0 + w + k).toFixed(2)} ${(ty - fs * 0.27).toFixed(2)} L${(x0 + w).toFixed(2)} ${(ty - fs * 0.27 + k).toFixed(2)}Z` : '';
        tagsSvg.push(`<g class="ctag ptr-${ptr}" data-city="${c.name}" pointer-events="none">${pt ? `<path class="tag-ptr" d="${pt}" style="--own:${sideColor(world, owner)};stroke-width:${(fs * 0.12).toFixed(2)}px"/>` : ''}<rect class="tag" x="${x0.toFixed(2)}" y="${y0.toFixed(2)}" width="${w.toFixed(2)}" height="${(fs * 1.55).toFixed(2)}" rx="${(fs * 0.4).toFixed(2)}" style="--own:${sideColor(world, owner)};stroke-width:${(fs * 0.12).toFixed(2)}px"/>
          <circle cx="${(x0 + fs * 0.28 + fs * 0.4).toFixed(2)}" cy="${(ty - fs * 0.3).toFixed(2)}" r="${(fs * 0.36).toFixed(2)}" fill="${sideColor(world, owner)}" stroke="#fff" stroke-width="${(fs * 0.1).toFixed(2)}"/>
          <text class="city obj" style="${fsty}" x="${nx.toFixed(2)}" y="${ty.toFixed(2)}">${c.name}</text>
          ${badge(vpT, nx + nameW + fs * 0.28, 'vp')}${erT && pen ? badge(erT, nx + nameW + fs * 0.28 + vpW + fs * 0.2, `early ${pen.state}`) + (pen.state === 'missed' ? `<line class="tag-strike" x1="${(nx + nameW + fs * 0.28 + vpW + fs * 0.3).toFixed(2)}" x2="${(nx + nameW + fs * 0.28 + vpW + fs * 0.1 + erT.length * fs * 0.62 + fs * 0.25).toFixed(2)}" y1="${(ty - fs * 0.27).toFixed(2)}" y2="${(ty - fs * 0.27).toFixed(2)}" style="stroke-width:${(fs * 0.1).toFixed(2)}px"/>` : '') : ''}<title>${c.name}: worth ${place.vp} to whoever holds it at the end. Held by ${sideName(world, owner)}.${pen ? ` ${pen.title}.` : ''}</title></g>`);
      } else {
        tagsSvg.push(`<text class="city" data-city="${c.name}" style="${fsty};stroke-width:${(fs * 0.3).toFixed(2)}px" x="${cx.toFixed(2)}" y="${ty.toFixed(2)}" pointer-events="none">${c.name}</text>`);
      }
    }
  }
  const modes = new Map<string, 'chip' | 'full'>();
  for (const x of [...plates].sort((a, b) => rank(a) - rank(b))) {
    const fits = (look === 'tile' && x.v.selected) || (look !== 'tile' && !taken.some((t) => t.id !== x.u.id && overlaps(t.box, x.p.full)) && !tagBoxes.some((t) => overlaps(t, x.p.full)));
    modes.set(x.u.id, fits ? 'full' : 'chip');
    if (fits) taken.push({ id: x.u.id, box: x.p.full });
  }
  // During the film the plates would sit where the units end up, so they wait for it to finish.
  if (!frontView && !ui.film) o.push(`<g class="plates${fade ? ' fade-in' : ''}"${fade ? ` style="animation-delay:${-Math.round(fade.elapsed)}ms"` : ''}>${plates.map((x) => x.p.svg(modes.get(x.u.id)!)).join('')}</g>`);
  o.push(...tagsSvg);
  // First sightings of a pontoon say what it is, beside the planks where nothing else is (never over a number).
  for (const [bx, by] of labelAt.slice(0, 2)) {
    const fs = g.R * 0.42, bw = bridgeWord.length * fs * 0.55;
    const box: Box = { x0: bx - bw / 2, x1: bx + bw / 2, y0: by - fs, y1: by + fs * 0.3 };
    if ([...taken.map((t) => t.box), ...tagBoxes].some((t) => overlaps(t, box))) continue;
    o.push(`<text class="fu-map" x="${bx.toFixed(2)}" y="${by.toFixed(2)}" style="font-size:${fs.toFixed(2)}px" pointer-events="none">${bridgeWord}</text>`);
  }
  o.push(renderCmdLayer(ui)); // commander play: your operations as arrows (labels on top of the army tokens)
  o.push(renderFrontLayer(ui));
  o.push(renderStrikeBack(ui)); // round 11.26: a city you just took that the enemy can strike back at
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
    // Engine PR 129: cut-off armour can hold out longer on air supply, so the limits come per unit.
    const lim = cutOffLimits(world, u);
    const step = Math.max(1, lim.stepLossAt - u.turnsCutOff), give = lim.surrenderAt - u.turnsCutOff;
    out.push({ ...BADGES.supply, text: `${BADGES.supply.text} Cut off ${u.turnsCutOff} turn${u.turnsCutOff === 1 ? '' : 's'} so far: loses a step in ${step} turn${step > 1 ? 's' : ''}${give < 9 ? `, surrenders in ${Math.max(1, give)}` : ''} unless relieved${lim.air ? ` (air supply: ${lim.air} turn${lim.air > 1 ? 's' : ''} longer)` : ''}.` });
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
