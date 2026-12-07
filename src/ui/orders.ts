// The Orders panel as a hand of picture tiles (round 10.5c, M1). Each tile: art, name, an effect pictogram and
// its cost as gold dots. Hover a tile and the map shows where the order would act; tap pins it and opens a
// one-line card with the button. The full rules text sits behind "full rules".
import { availableInitiatives, initiativeTargets, orderCost } from '../engine/game';
import type { GameState, Initiative } from '../engine/types';
import { type UI, dateOf, sideName, viewer } from './core';
import { ic } from './glyphs';
import { hqPips } from './hq';
import { orderIcon } from './focus';
import { knownChanceNext } from '../engine/rng';

// Chances as words a newcomer reads at a glance: "1 in 3", not ⅓.
const frac = (x: number) => (x === 0.5 ? '1 in 2' : Math.abs(x - 1 / 3) < 0.02 ? '1 in 3' : Math.abs(x - 2 / 3) < 0.02 ? '2 in 3' : x === 0.25 ? '1 in 4' : `${Math.round(x * 100)}%`);

// Known-results games have no dice: odds become "steps" on the result track, and chances are said as what happens next.
// lossNext: in a known game, whether this air strike costs its target a step (the engine's running total).
export interface LineOpts { known?: boolean; lossNext?: boolean; interceptNext?: boolean }
const better = (n: number, o: LineOpts) => (o.known ? `${n} step${n > 1 ? 's' : ''} better` : `odds +${n}`);

// The line under a tile's name: one icon and a few plain words (the newcomer found ◎1 ⊘½ ⊠⅓ cryptic).
export function effectLine(i: Initiative, o: LineOpts = {}): string {
  switch (i.effect) {
    case 'airStrike': return `${ic('aim', 12)}1 enemy: ${o.known ? '1 step better' : 'odds +1'}, half attack${!i.stepLossChance ? '' : o.known ? (o.lossNext ? ', loses a step' : ', no step lost this time') : `, ${frac(i.stepLossChance)} loses a step`}`;
    case 'focus': return `${ic('star', 12)}one hex: ${better(i.bonus ?? 1, o)}`;
    case 'forcedMarch': return `${ic('tank', 12)}tanks +${i.bonus ?? 2} moves`;
    case 'paratroopers': return `${ic('chute', 12)}drop up to ${i.range ?? 3} hexes away`;
    case 'buildBridge': return `${ic('bridge', 12)}bridge for tanks, stays`;
    case 'fighterCover': return `${ic('shield', 12)}guards ${i.range ?? 3} hexes, ${o.known ? 'turns back every other strike' : `stops ${frac(i.interceptChance ?? 0.5)}`}`;
    case 'digIn': return `${ic('shield', 12)}attacks on it: ${o.known ? `${i.bonus ?? 1} step worse` : `odds −${i.bonus ?? 1}`}`;
    case 'recon': return `${ic('eye', 12)}finds hidden reserves within ${i.range ?? 3} hexes`;
    case 'rail': return `${ic('train', 12)}one unit, ${i.range ?? 8} hexes by rail`;
    case 'blowBridges': return `${ic('boom', 12)}blow the bridges by a unit`;
    case 'evacuate': return `${ic('ship', 12)}ship out from a port`;
    default: return '';
  }
}

// One plain line on the pinned card.
export function orderLine(i: Initiative, o: LineOpts = {}): string {
  switch (i.effect) {
    case 'airStrike': return `Hits one enemy you can see. Until your next turn, attacks on it are 1 step better and it attacks at half strength${!i.stepLossChance ? '' : o.known ? `; ${o.lossNext ? 'this strike also costs it a step' : 'this strike costs it no step (every few strikes do: no luck)'}` : `; ${frac(i.stepLossChance)} times it also loses a step`}.`;
    case 'focus': return `Your attacks on and beside one hex get ${o.known ? '' : 'odds '}${i.bonus ?? 1} step better this turn.`;
    case 'forcedMarch': return `Tanks and motorised units get ${i.bonus ?? 2} extra moves this turn.`;
    case 'paratroopers': return `Drops an airborne unit on empty enemy ground within ${i.range ?? 3} hexes of your units.`;
    case 'buildBridge': return 'Bridges every river beside one unit and its neighbours, so tanks can cross. They stay.';
    case 'fighterCover': return `Fighters guard ${i.range ?? 3} hexes around one unit: enemy air strikes there ${o.known ? (o.interceptNext ? 'are turned back (the next one for sure)' : 'are turned back every other time (not the next one)') : 'may be turned back'}.`;
    case 'recon': return `Finds every hidden enemy reserve within ${i.range ?? 3} hexes of the hex you pick, and rings it on the map. You can't undo it.`;
    case 'digIn': return 'One unit digs in: attacks on it are 1 step worse until your next turn.';
    case 'rail': return `One unit in supply moves up to ${i.range ?? 8} hexes by rail this turn.`;
    case 'blowBridges': return 'Blows every bridge beside one of your units.';
    case 'evacuate': return 'Ships take off your units in and beside a port you hold.';
    default: return i.description;
  }
}

// A price raised by recent use, said on the tile rather than only in a tooltip.
// A tile you can't afford says the price against your points instead (the newcomer only found out after tapping).
function heatNote(game: GameState, i: Initiative, cp: number): string {
  const c = orderCost(game, i);
  const h = game.orderHeat?.[i.id];
  const extra = c - i.cost;
  const heat = extra > 0 && (h?.level ?? 0) > 0 ? (h!.turn === game.turn ? `+${extra} next time` : `+${extra}: used last turn`) : '';
  if (c > cp) return `<span class="ot-heat short">${ic('warn', 11)}costs ${c}, you have ${cp}</span>`;
  return heat ? `<span class="ot-heat">${ic('warn', 11)}${heat}</span>` : '';
}

// What a known-results game says on the tile instead of a chance: whether the next strike costs a step.
function lineOpts(game: GameState, i: Initiative): LineOpts {
  if (game.options?.combat !== 'known') return {};
  const side = i.side;
  return {
    known: true,
    lossNext: i.effect === 'airStrike' && !!i.stepLossChance && knownChanceNext(game, side, 'airLoss', i.stepLossChance),
    interceptNext: i.effect === 'fighterCover' && knownChanceNext(game, side === 'german' ? 'allied' : 'german', 'intercept', i.interceptChance ?? 0.5),
  };
}

// Cost as gold dots, or a FREE tag when the plan or a card made it free.
function costPips(game: GameState, i: Initiative): string {
  const c = orderCost(game, i);
  const why = (game.mods ?? []).filter((m) => (m.kind === 'freeOrder' || m.kind === 'orderCost') && m.id === i.id && m.side === i.side && m.from <= game.turn && game.turn <= m.to);
  const area = why.some((m) => m.at) ? ' Only in the area shown on the map; elsewhere it costs the normal price.' : '';
  if (c === 0) return `<span class="ot-free" title="${why.map((m) => m.label).join(', ')}: free this turn.${area}">FREE</span>`;
  const heat = c > i.cost;
  const cheap = c < i.cost + (game.orderHeat?.[i.id]?.level ?? 0) && why.length;
  const title = heat ? `Used recently: costs ${c - i.cost} more until you rest it for a turn` : cheap ? `${why.map((m) => m.label).join(', ')}: cheaper this turn.${area}` : `Costs ${c} command point${c > 1 ? 's' : ''}`;
  return `<span class="ot-cost ${heat ? 'up' : cheap ? 'down' : ''}" title="${title}"><b class="ot-n">${c}</b>${'<i></i>'.repeat(Math.min(c, 6))}${heat ? '↑' : cheap ? '↓' : ''}</span>`;
}

// Orders that are free and playable right now (a plan or card made them free).
export function freeOrders(ui: UI): string[] {
  const world = ui.world, game = ui.game;
  if (!world || !game || game.gameOver || game.phase !== 'command' || game.side !== viewer(game)) return [];
  return availableInitiatives(world, game).filter((x) => x.canPlay && madeFree(game, x.initiative)).map((x) => x.initiative.id);
}
// Free because a plan or card made it so (an order that always costs nothing, like Blow bridges, is not news).
const madeFree = (game: GameState, i: Initiative) => i.cost > 0 && orderCost(game, i) === 0;

export function renderOrdersHand(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  if (game.gameOver) return '';
  if (game.phase !== 'command') return renderOrdersInEffect(ui);
  if (game.side !== viewer(game)) return '';
  const list = availableInitiatives(world, game);
  const cp = game.commandPoints[viewer(game)];
  const pinId = ui.targeting ?? ui.orderPin ?? null;
  const tiles = list.map(({ initiative: i, canPlay, reason }) => {
    const once = i.oncePerGame ? '<span class="ot-once">once</span>' : '';
    const lo = lineOpts(game, i);
    // Round 13: a free order is not played by itself, so it says so and glows until you play it.
    const free = canPlay && madeFree(game, i);
    return `<button class="otile ${canPlay ? '' : 'off'} ${pinId === i.id ? 'pinned' : ''}${free ? ' free-now' : ''}" data-action="order-tile" data-ini="${i.id}" data-hl="order:${i.id}" title="${canPlay ? '' : `${reason}. `}${i.name}: ${orderLine(i, lo).replace(/"/g, '&quot;')}">
      <span class="ot-art">${ic(orderIcon(i), 24)}</span>${costPips(game, i)}${once}
      <b class="ot-name">${i.name}</b>${free ? '<span class="ot-play">Free: play it now ▸</span>' : `<span class="ot-fx">${effectLine(i, lo)}</span>`}${heatNote(game, i, cp)}</button>`;
  }).join('');
  const pinned = pinId ? list.find((x) => x.initiative.id === pinId) : undefined;
  return `<div class="card orders" data-budget="45" data-panel="orders">
    <div class="card-h">Orders <span class="cp" title="Command points: ${cp} of ${world.rules.command.maxBanked}. Unspent points carry over.">${Array.from({ length: world.rules.command.maxBanked }, (_, k) => ic('pip', 13, k < cp ? 'on' : '')).join('')}<b class="cp-n">${cp} point${cp === 1 ? '' : 's'} left</b></span>${hqPips(ui, viewer(game))}</div>
    <div class="ohand">${tiles}</div>
    ${pinned ? pinnedCard(ui, pinned.initiative, pinned.canPlay, pinned.reason) : ''}
  </div>`;
}

function pinnedCard(ui: UI, i: Initiative, canPlay: boolean, reason?: string): string {
  const targeting = ui.targeting === i.id;
  const c = orderCost(ui.game!, i);
  const noTargets = targeting && i.target !== 'none' && initiativeTargets(ui.world!, ui.game!, i).length === 0;
  return `<div class="ocard">
    <div class="oc-h">${ic(orderIcon(i), 16)} <b>${i.name}</b><span class="muted">${c ? `${c} pt` : 'free'}</span></div>
    <div class="small">${orderLine(i, lineOpts(ui.game!, i))}</div>
    ${targeting ? (noTargets ? `<div class="small warn-soft">${ic('warn', 13)} Nowhere to use it right now${i.effect === 'buildBridge' ? ': no unbridged river beside your units' : ''}.</div>` : `<div class="small hot-line">${ic('aim', 13)} Click a purple hex on the map</div>`) : canPlay ? '' : `<div class="small warn-soft">${ic('warn', 13)} ${reason}</div>`}
    <div class="row">${targeting ? '<button data-action="cancel-target">Cancel</button>' : canPlay ? `<button class="primary" data-action="play" data-ini="${i.id}">${i.target === 'none' ? 'Play' : 'Choose target'}</button>` : ''}
      <details class="full-rules"><summary class="small">full rules</summary><div class="small muted">${i.description}</div></details></div>
  </div>`;
}

// Outside the Orders step: what is running now, as icon chips.
function renderOrdersInEffect(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const me = viewer(game);
  const mine = game.effects.filter((e) => e.owner === me);
  const pont = me === 'german' ? game.bridgesBuilt.length : 0;
  const live = new Map<string, number>();
  for (const m of game.mods ?? []) if (m.from <= game.turn && game.turn <= m.to && m.to < 99) live.set(`${m.label} (${sideName(world, m.side)})`, Math.max(live.get(`${m.label} (${sideName(world, m.side)})`) ?? 0, m.to));
  if (!mine.length && !pont && !live.size) return '';
  const effIcon: Record<string, string> = { disrupt: 'plane', focus: 'star', digIn: 'dig', forcedMarch: 'speed', rail: 'train', fighterCover: 'shieldPlane', shaken: 'warn' };
  const chips = mine.map((e) => {
    const u = e.unitId ? game.units.find((x) => x.id === e.unitId) : undefined;
    const icon = e.kind === 'focus' && me === 'allied' ? 'counter' : effIcon[e.kind] ?? 'star';
    return `<span class="fx-chip" title="${e.name}${u ? `: ${u.name}` : ''}">${ic(icon, 13)}${e.name}${u ? ` <span class="muted">${u.name.replace(/ (Corps|Division)$/, '')}</span>` : ''}</span>`;
  });
  if (pont) chips.push(`<span class="fx-chip" title="Pontoon bridges on the map (black bars on rivers)">${ic('bridge', 13)}${pont}</span>`);
  return `<div class="card" data-budget="25" data-panel="orders-live"><div class="card-h">In effect</div><div class="fx-chips">${chips.join('')}</div>
    ${[...live].map(([l, to]) => `<div class="small muted">${ic('clock', 12)} ${l}${to > game.turn ? `, to ${dateOf(world, to)}` : ''}</div>`).join('')}</div>`;
}

