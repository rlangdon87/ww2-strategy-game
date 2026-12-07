// Round 11.0: the screens for "known results, hidden reserves" (newGame options.combat 'known').
// The attack planner shows one result on a five-zone track (no die), the strength behind it, the next zone and
// what the enemy may hide (a reserve ringed on the map, unknown traits or orders) as a hatched stretch of the track.
// The result card turns the "?" over: a hidden reserve that joined is the new dice moment. Reserves are set from the
// unit plate, counted at the top of the map, ringed on it, and a Broken result's pursuit is picked on the map.
import { type KnownForecast, KNOWN_WORD, canProbe } from '../engine/combat';
import { pursuitHexes } from '../engine/game';
import { type Hex, hexKey } from '../engine/hex';
import { reserveBlock, reserveList } from '../engine/reserves';
import type { CombatResult, GameState, Unit } from '../engine/types';
import { type World, enemyOf, placeAt } from '../engine/world';
import { type UI, geo, half, hexPoints, isKnownGame, sideName, viewer } from './core';
import { ic } from './glyphs';
import { shortName } from './combat-ui';

// The five zones of the track, worst to best; Stand fast's "holds with a loss" results sit beside their retreat.
export const ZONES: { r: CombatResult; label: string }[] = [
  { r: 'AL', label: 'Thrown back' }, { r: 'NE', label: 'Stalled' }, { r: 'DR', label: 'Pushed back' }, { r: 'DLR', label: '+ loss' }, { r: 'DB', label: 'Broken' },
];
export const zoneOf = (r: CombatResult): number => ({ AL: 0, NE: 1, DR: 2, DL: 2, DLR: 3, DL2: 3, DB: 4 } as Record<CombatResult, number>)[r];
const toneOf = (o: KnownForecast['outcome']) => (o === 'take' ? 'good' : o === 'hurt' ? 'fair' : 'bad');

// What the result means, in one sentence.
export function meaning(world: World, game: GameState, kf: Pick<KnownForecast, 'result' | 'outcome' | 'pursuit'>, attackers: Unit[], target: Unit): string {
  const def = shortName(target.name);
  const pl = placeAt(world, target.hex);
  const gain = pl && game.owners[hexKey(pl.hex!)] !== attackers[0]?.side ? ` and ${pl.name} is yours` : '';
  const strongest = [...attackers].sort((a, b) => b.steps - a.steps)[0];
  // The planner's header already names the defender, so the sentence says "it".
  switch (kf.result) {
    case 'AL': return `${strongest ? shortName(strongest.name) : 'Your strongest unit'} loses a step; ${def} holds.`;
    case 'NE': return 'Nothing gives: nobody loses a step.';
    case 'DR': return `It falls back a hex${gain}.`;
    case 'DL': return kf.outcome === 'take' ? `It is wiped out${gain}.` : 'It loses a step but holds.';
    case 'DL2': return kf.outcome === 'take' ? `It is wiped out${gain}.` : 'It loses two steps but holds.';
    case 'DLR': return `It loses a step and falls back${gain}.`;
    case 'DB': return `It breaks: two steps lost, and it falls back${gain}.${kf.pursuit ? ` Then pursue ${kf.pursuit} hex.` : ''}`;
  }
}

// The track: zones up to the result in your colour, the result zone marked, a hatched "?" stretch down to the worst
// case if the enemy hides something.
export function zoneTrack(kf: KnownForecast, side: 'german' | 'allied' = 'german'): string {
  const at = zoneOf(kf.result), worst = zoneOf(kf.range.worst);
  return `<div class="kn-track atk-${side}" role="img" aria-label="Result: ${kf.word}${worst < at ? `; could drop to ${KNOWN_WORD[kf.range.worst]} if the enemy hides something` : ''}">${ZONES.map((z, i) => {
    const cls = i === at ? `cur ${toneOf(kf.outcome)}` : i < at ? (i >= worst ? 'risk' : 'mine') : 'theirs';
    return `<span class="kz ${cls}"><i>${z.label}</i>${i === at ? '<b aria-hidden="true">▲</b>' : ''}</span>`;
  }).join('')}</div>`;
}

// The planner's body for a known-results attack (the attacker chips and style buttons stay as they are).
export function knownBody(ui: UI, kf: KnownForecast, attackers: Unit[], target: Unit, extra: { styles: string; arms: string; foot: string; why: string }): string {
  const world = ui.world!, game = ui.game!;
  const p = kf.preview;
  const probe = p.style === 'probe';
  const chips = kf.chunks.map((m) => `<span class="kchip ${m.shift > 0 ? 'up' : 'down'}" title="${m.text.replace(/"/g, '&quot;')}">${chunkName(m.text)} ${m.shift > 0 ? '+' : '−'}${Math.abs(m.shift)}</span>`).join('');
  const r = kf.reserve;
  let res = '';
  const joinTip = 'A hidden reserve joins only an attack that would succeed, and only one; then it is used up.';
  if (!probe && r.status === 'maybe' && r.ifJoins && r.ifJoins.result !== kf.result) {
    // Only when a reserve would change the result: what it would be, and how to find out first.
    const tip = canProbe(attackers) && p.style !== 'probe' ? '<button class="ghost-btn" data-action="attack-style" data-style="probe">Probe first</button>' : '';
    res = `<div class="kn-res maybe" title="${joinTip}"><b>? A reserve may be near</b> <span class="small">(ringed on the map)</span><div class="small">If one joins: <b>${r.ifJoins.word}</b>${r.flips ? ' instead' : ''}.</div>
      <div class="small muted">Air reconnaissance (Orders) or a probe finds it.</div>${tip ? `<div class="row">${tip}</div>` : ''}</div>`;
  } else if (!probe && r.status === 'maybe' && r.ifJoins) {
    res = `<div class="kn-res none small muted" title="${joinTip}">? A reserve may be near (ringed), but it would not change this.</div>`;
  } else if (!probe && r.status === 'seen' && r.unitId) {
    const u = game.units.find((x) => x.id === r.unitId);
    res = `<div class="kn-res seen">${ic('eye', 13)} <b>${u ? shortName(u.name) : 'A reserve'}</b> backs it up from reserve: it joins and takes the first loss.</div>`;
  } else if (!probe && r.status === 'none' && reserveList(world, game, viewer(game)).count[target.side]) {
    res = '<div class="kn-res none small muted">No reserve in reach.</div>';
  }
  const others = p.hidden.filter((h) => !/reserve/i.test(h)).map((h) => `<span class="ichip" title="${h.replace(/"/g, '&quot;')}">❓${h.startsWith('Traits') ? 'traits' : 'orders'}</span>`).join('');
  return `${extra.styles}
    <div class="kn-head"><div class="kn-word ${toneOf(kf.outcome)}">${kf.word}</div><div class="kn-mean">${meaning(world, game, kf, attackers, target)}</div>${others ? `<div class="kn-hid">${others}</div>` : ''}</div>
    ${probe ? '' : zoneTrack(kf, attackers[0]?.side ?? 'german')}
    <div class="kn-str"><span>You <b>${half(kf.attack)}</b> vs <b>${half(kf.defense)}</b></span>${chips}</div>
    ${!probe && kf.next ? `<div class="kn-next small">${half(Math.ceil(kf.next.moreAttack * 2) / 2)} more strength: <b>${kf.next.word}</b></div>` : ''}
    ${res}
    ${probe ? '' : extra.arms}
    ${extra.foot}${extra.why}`;
}
const chunkName = (t: string) => t.replace(/:.*$/, '').replace(/\s*\(.*\)$/, '').replace(/^Defender (in|behind) (the )?/i, '').replace(/^./, (c) => c.toUpperCase()).slice(0, 26);

// The result card's reveal: the "?" turned over, or "no reserve came".
export function revealHtml(world: World, game: GameState, o: NonNullable<UI['lastOutcome']>): string {
  const r = o.reserve;
  if (!o.known) return '';
  if (!r) return o.said && o.said !== o.result ? `<div class="kn-changed small">The planner showed <b>${KNOWN_WORD[o.said]}</b>: something the enemy hid changed it. See why below.</div>` : '';
  if (r.joined) {
    const dir = r.from && o.at ? directionWord(world, r.from, o.at) : '';
    return `<div class="kn-reveal"><span class="kn-q" aria-hidden="true">?</span><span class="kn-arrow" aria-hidden="true">→</span><span class="kn-card">${shortName(r.name ?? 'Reserve')}</span>
      <div class="small">${r.hidden ? 'A hidden reserve was waiting' : 'The reserve you saw joined'}: <b>${r.name}</b> came in${dir ? ` from the ${dir}` : ''} and took the first loss. It is used up now: another attack near it goes in clean.</div></div>`;
  }
  if (o.said && o.said !== o.result) return `<div class="kn-changed small">The planner showed <b>${KNOWN_WORD[o.said]}</b>: something the enemy hid changed it${r.hadRisk ? ' (no reserve came)' : ''}. See why below.</div>`;
  return r.hadRisk ? '<div class="kn-noreserve small">No reserve came: exactly what the planner showed.</div>' : '';
}
function directionWord(world: World, from: Hex, to: Hex): string {
  const g = geo(world);
  const [x1, y1] = g.center(from), [x2, y2] = g.center(to);
  const a = (Math.atan2(y1 - y2, x1 - x2) * 180) / Math.PI; // where the reserve came from, seen from the defender
  const names = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
  return names[(Math.round(a / 45) + 8) % 8];
}

// The unit plate's reserve button (known games, your own units).
export function reserveButton(world: World, game: GameState, u: Unit): string {
  if (!isKnownGame(game) || u.side !== viewer(game) || game.side !== u.side || game.gameOver) return '';
  if (u.reserveSet !== undefined) return `<button class="ghost-btn rs-btn on" data-action="reserve" data-unit="${u.id}" title="In reserve: it holds still and backs up friends near it. Release it to move it again.">${ic('shield', 13)} In reserve · release</button>`;
  const why = reserveBlock(world, game, u);
  if (why === "Headquarters, forts and garrisons can't be a reserve") return '';
  return `<button class="ghost-btn rs-btn" data-action="reserve" data-unit="${u.id}" ${why ? `disabled title="${why}."` : `title="Hold it in reserve: it stays put and backs up friends ${game.side === 'german' ? 'within 2 hexes from the next enemy turn' : 'beside it from the second enemy turn'}. The enemy sees the unit, not the order."`}>${ic('shield', 13)} Hold in reserve</button>`;
}

// The count at the top of the map: the enemy's reserves (how many, not where) and yours.
export function reservePill(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  if (!isKnownGame(game) || game.gameOver) return '';
  const me = viewer(game), them = enemyOf(me);
  const L = reserveList(world, game, me);
  const hidden = L.count[them] - L.enemySpotted.length;
  return `<div class="res-pill" title="Known results: each headquarters in supply can hide one reserve. You know how many the enemy holds, not where (air reconnaissance or a probe finds them).">${ic('shield', 13)}<span><b>${sideName(world, them)}</b>: ${L.count[them] ? `${L.count[them]} reserve${L.count[them] > 1 ? 's' : ''}${hidden < L.count[them] ? ` (${L.count[them] - hidden} found)` : ' somewhere'}` : 'no reserves'}</span><span class="muted">· yours ${L.count[me]} of ${L.cap[me]}</span></div>`;
}

// On the map: your reserves (a ring), enemy reserves you found (a red ring), possible reserves for the attack being
// planned (dashed rings), and a Broken result's pursuit hexes (gold).
export function renderKnownLayer(ui: UI, candidates: string[] = []): string {
  const world = ui.world!, game = ui.game!;
  if (!isKnownGame(game)) return '';
  const g = geo(world);
  const me = viewer(game);
  const L = reserveList(world, game, me);
  const ring = (h: Hex, cls: string, label: string) => {
    const [x, y] = g.center(h);
    return `<g class="kn-ring ${cls}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(g.R * 0.92).toFixed(2)}"/><title>${label}</title></g>`;
  };
  const out: string[] = [];
  for (const e of L.own) out.push(ring(e.hex, `own${e.ready ? '' : ' wait'}`, `${e.name}: in reserve${e.ready ? '' : ` (backs up others from turn ${e.readyTurn})`}`));
  for (const e of L.enemySpotted) out.push(ring(e.hex, 'foe', `${e.name}: an enemy reserve you found`));
  for (const id of candidates) {
    const u = game.units.find((x) => x.id === id);
    if (!u?.onMap) continue;
    const [x, y] = g.center(u.hex);
    out.push(ring(u.hex, 'maybe', `${u.name} might be a hidden reserve`).replace('</g>', `<text class="kn-q-tag" x="${(x + g.R * 0.7).toFixed(1)}" y="${(y - g.R * 0.62).toFixed(1)}">?</text></g>`));
  }
  if (ui.pursuer) for (const h of pursuitHexes(world, game, ui.pursuer)) {
    const [x, y] = g.center(h);
    out.push(`<polygon class="kn-pursue" data-hex="${h.join(',')}" points="${hexPoints(x, y, g.R * 0.94)}"><title>Pursue into this hex</title></polygon>`);
  }
  return out.length ? `<g class="kn-layer">${out.join('')}</g>` : '';
}
