// The Orders panel as a hand of picture tiles (round 10.5c, M1). Each tile: art, name, an effect pictogram and
// its cost as gold dots. Hover a tile and the map shows where the order would act; tap pins it and opens a
// one-line card with the button. The full rules text sits behind "full rules".
import { availableInitiatives, initiativeTargets, orderCost } from '../engine/game';
import type { GameState, Initiative } from '../engine/types';
import { type UI, dateOf, sideName, viewer } from './core';
import { ic } from './glyphs';
import { hqPips } from './hq';
import { orderIcon } from './focus';

// Chances as words a newcomer reads at a glance: "1 in 3", not ⅓.
const frac = (x: number) => (x === 0.5 ? '1 in 2' : Math.abs(x - 1 / 3) < 0.02 ? '1 in 3' : Math.abs(x - 2 / 3) < 0.02 ? '2 in 3' : x === 0.25 ? '1 in 4' : `${Math.round(x * 100)}%`);

// The line under a tile's name: one icon and a few plain words (the newcomer found ◎1 ⊘½ ⊠⅓ cryptic).
export function effectLine(i: Initiative): string {
  switch (i.effect) {
    case 'airStrike': return `${ic('aim', 12)}1 enemy: odds +1, half attack${i.stepLossChance ? `, ${frac(i.stepLossChance)} loses a step` : ''}`;
    case 'focus': return `${ic('star', 12)}one hex: odds +${i.bonus ?? 1}`;
    case 'forcedMarch': return `${ic('tank', 12)}tanks +${i.bonus ?? 2} moves`;
    case 'paratroopers': return `${ic('chute', 12)}drop up to ${i.range ?? 3} hexes away`;
    case 'buildBridge': return `${ic('bridge', 12)}bridge for tanks, stays`;
    case 'fighterCover': return `${ic('shield', 12)}guards ${i.range ?? 3} hexes, stops ${frac(i.interceptChance ?? 0.5)}`;
    case 'digIn': return `${ic('shield', 12)}attacks on it: odds −${i.bonus ?? 1}`;
    case 'rail': return `${ic('train', 12)}one unit, ${i.range ?? 8} hexes by rail`;
    case 'blowBridges': return `${ic('boom', 12)}blow the bridges by a unit`;
    case 'evacuate': return `${ic('ship', 12)}ship out from a port`;
    default: return '';
  }
}

// One plain line on the pinned card.
export function orderLine(i: Initiative): string {
  switch (i.effect) {
    case 'airStrike': return `Hits one enemy you can see. Until your next turn, attacks on it are 1 step better and it attacks at half strength${i.stepLossChance ? `; ${frac(i.stepLossChance)} times it also loses a step` : ''}.`;
    case 'focus': return `Your attacks on and beside one hex get odds ${i.bonus ?? 1} step better this turn.`;
    case 'forcedMarch': return `Tanks and motorised units get ${i.bonus ?? 2} extra moves this turn.`;
    case 'paratroopers': return `Drops an airborne unit on empty enemy ground within ${i.range ?? 3} hexes of your units.`;
    case 'buildBridge': return 'Bridges every river beside one unit and its neighbours, so tanks can cross. They stay.';
    case 'fighterCover': return `Fighters guard ${i.range ?? 3} hexes around one unit: enemy air strikes there may be turned back.`;
    case 'digIn': return 'One unit digs in: attacks on it are 1 step worse until your next turn.';
    case 'rail': return `One unit in supply moves up to ${i.range ?? 8} hexes by rail this turn.`;
    case 'blowBridges': return 'Blows every bridge beside one of your units.';
    case 'evacuate': return 'Ships take off your units in and beside a port you hold.';
    default: return i.description;
  }
}

// A price raised by recent use, said on the tile rather than only in a tooltip.
function heatNote(game: GameState, i: Initiative): string {
  const extra = orderCost(game, i) - i.cost;
  return extra > 0 && (game.orderHeat?.[i.id]?.level ?? 0) > 0 ? `<span class="ot-heat">${ic('warn', 11)}+${extra}: used last turn</span>` : '';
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
  return `<span class="ot-cost ${heat ? 'up' : cheap ? 'down' : ''}" title="${title}">${'<i></i>'.repeat(Math.min(c, 6))}${heat ? '↑' : cheap ? '↓' : ''}</span>`;
}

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
    return `<button class="otile ${canPlay ? '' : 'off'} ${pinId === i.id ? 'pinned' : ''}" data-action="order-tile" data-ini="${i.id}" data-hl="order:${i.id}" title="${canPlay ? '' : `${reason}. `}${i.name}: ${orderLine(i).replace(/"/g, '&quot;')}">
      <span class="ot-art">${ic(orderIcon(i), 24)}</span>${costPips(game, i)}${once}
      <b class="ot-name">${i.name}</b><span class="ot-fx">${effectLine(i)}</span>${heatNote(game, i)}</button>`;
  }).join('');
  const pinned = pinId ? list.find((x) => x.initiative.id === pinId) : undefined;
  return `<div class="card orders" data-budget="45" data-panel="orders">
    <div class="card-h">Orders <span class="cp" title="Command points: ${cp} of ${world.rules.command.maxBanked}. Unspent points carry over.">${Array.from({ length: world.rules.command.maxBanked }, (_, k) => ic('pip', 13, k < cp ? 'on' : '')).join('')}</span>${hqPips(ui, viewer(game))}</div>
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
    <div class="small">${orderLine(i)}</div>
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

