// Round 11.0: the screens for "known results, hidden reserves" (newGame options.combat 'known').
// The attack planner shows one result on a five-zone track (no die), the strength behind it, the next zone and
// what the enemy may hide (a reserve ringed on the map, unknown traits or orders) as a hatched stretch of the track.
// The result card turns the "?" over: a hidden reserve that joined is the new dice moment. Reserves are set from the
// unit plate, counted at the top of the map, ringed on it, and a Broken result's pursuit is picked on the map.
import { type KnownForecast, KNOWN_WORD, canProbe } from '../engine/combat';
import { pursuitHexes } from '../engine/game';
import { type Hex, distance, hexKey } from '../engine/hex';
import { reserveBlock, reserveList } from '../engine/reserves';
import type { CombatResult, GameState, Unit } from '../engine/types';
import { type World, enemyOf, placeAt } from '../engine/world';
import { type UI, dateOf, geo, half, hexPoints, isKnownGame, sideName, viewer } from './core';
import { ic, mapGlyph } from './glyphs';
import { shortName } from './combat-ui';
import { modTitle } from './panels';
import { coachLine } from './known-coach';

// The five zones of the track, worst to best; Stand fast's "holds with a loss" results sit beside their retreat.
export const ZONES: { r: CombatResult; label: string }[] = [
  { r: 'AL', label: 'Thrown back' }, { r: 'NE', label: 'Stalled' }, { r: 'DR', label: 'Pushed back' }, { r: 'DLR', label: 'Pushed back + loss' }, { r: 'DB', label: 'Broken' },
];
export const zoneOf = (r: CombatResult): number => ({ AL: 0, NE: 1, DR: 2, DL: 2, DLR: 3, DL2: 3, DB: 4 } as Record<CombatResult, number>)[r];
const toneOf = (o: KnownForecast['outcome']) => (o === 'take' ? 'good' : o === 'hurt' ? 'fair' : 'bad');

// What the result means, in one sentence. kf.loss counts what really happens (a shaken unit's rout, a blocked
// retreat), so a shaken "Pushed back" says it loses a step, and a unit with too few steps is "wiped out".
export function meaning(world: World, game: GameState, kf: Pick<KnownForecast, 'result' | 'outcome' | 'pursuit'> & Partial<Pick<KnownForecast, 'loss' | 'wipedOut'>>, attackers: Unit[], target: Unit): string {
  const def = shortName(target.name);
  const pl = placeAt(world, target.hex);
  const gain = pl && game.owners[hexKey(pl.hex!)] !== attackers[0]?.side ? ` and ${pl.name} is yours` : '';
  const strongest = [...attackers].sort((a, b) => b.steps - a.steps)[0];
  const r = kf.result;
  const loss = kf.loss ?? (r === 'DL' || r === 'DLR' ? 1 : r === 'DL2' || r === 'DB' ? 2 : 0);
  const lost = loss === 1 ? 'loses a step' : loss === 2 ? 'loses two steps' : `loses ${loss} steps`;
  const retreats = r === 'DR' || r === 'DLR' || r === 'DB';
  // The planner's header already names the defender, so the sentence says "it".
  if (r === 'AL') return `${strongest ? shortName(strongest.name) : 'Your strongest unit'} loses a step; ${def} holds.`;
  if (r === 'NE') return 'Nothing gives: nobody loses a step.';
  if (kf.wipedOut || (kf.outcome === 'take' && !retreats)) return `It is wiped out${gain}.${kf.pursuit ? ` Then pursue ${kf.pursuit} hex.` : ''}`;
  if (r === 'DB') return `It breaks: ${lost.replace('loses', '')} lost, and it falls back${gain}.${kf.pursuit ? ` Then pursue ${kf.pursuit} hex.` : ''}`.replace(':  ', ': ');
  if (retreats) return loss ? `It ${lost} and falls back${gain}.` : `It falls back a hex${gain}.`;
  return `It ${lost} but holds.`;
}

// The track: zones up to the result in your colour, the result zone marked, a hatched "?" stretch down to the worst
// case if the enemy hides something.
export function zoneTrack(kf: KnownForecast, side: 'german' | 'allied' = 'german'): string {
  const at = zoneOf(kf.result), worst = zoneOf(kf.range.worst);
  // Only the result is coloured; the other zones are neutral (round 11 review: gold below the result read as "earned").
  const track = `<div class="kn-track atk-${side}" role="img" aria-label="Result: ${kf.word}${worst < at ? `; could drop to ${KNOWN_WORD[kf.range.worst]} if the enemy hides something` : ''}">${ZONES.map((z, i) => {
    const cls = i === at ? `cur ${toneOf(kf.outcome)}` : i < at && i >= worst ? 'risk' : i < at ? 'below' : 'above';
    return `<span class="kz ${cls}"><i>${z.label}</i>${i === at ? '<b aria-hidden="true">▲</b>' : ''}</span>`;
  }).join('')}</div>`;
  return worst < at ? `${track}<div class="kn-legend small muted"><span class="kz-sw" aria-hidden="true"></span>could drop this far (${hiddenWhat(kf)})</div>` : track;
}

// The planner's body for a known-results attack (the attacker chips and style buttons stay as they are).
export function knownBody(ui: UI, kf: KnownForecast, attackers: Unit[], target: Unit, extra: { styles: string; arms: string; foot: string; why: string }): string {
  const world = ui.world!, game = ui.game!;
  const p = kf.preview;
  const probe = p.style === 'probe';
  const chips = kf.chunks.map((m) => `<span class="kchip ${m.shift > 0 ? 'up' : 'down'}" title="${modTitle(m)}">${chunkName(m.text)} ${m.shift > 0 ? '+' : '−'}${Math.abs(m.shift)}</span>`).join('');
  const r = kf.reserve;
  let res = '';
  const joinTip = 'A hidden reserve joins only an attack that would succeed, and only one; then it is used up.';
  if (!probe && r.status === 'maybe' && r.ifJoins && r.ifJoins.result !== kf.result) {
    // Only when a reserve would change the result: what it would be, and how to find out first.
    const tip = canProbe(attackers) && p.style !== 'probe' ? '<button class="ghost-btn" data-action="attack-style" data-style="probe">Probe first</button>' : '';
    res = `${coachLine(ui, 'reserve', ['track'])}<div class="kn-res maybe" title="${joinTip}"><b>? A reserve may be near</b> <span class="small">(ringed on the map)</span><div class="small">If one joins: <b>${r.ifJoins.word}</b>${r.flips ? ' instead' : ''}.</div>
      <div class="small muted">Air reconnaissance (Orders) or a probe finds it.</div>${tip ? `<div class="row">${tip}</div>` : ''}</div>`;
  } else if (!probe && r.status === 'seen' && r.unitId) {
    const u = game.units.find((x) => x.id === r.unitId);
    res = `<div class="kn-res seen">${ic('eye', 13)} <b>${u ? shortName(u.name) : 'A reserve'}</b> backs it up from reserve: the result above counts it.</div>`;
  } else if (!probe && r.status === 'none') {
    // A reserve you found beside the target that can't join yet looks like a bug unless the planner says why.
    const L = reserveList(world, game, viewer(game));
    const waiting = L.enemySpotted.find((e) => !e.ready && distance(e.hex, target.hex) <= e.reach);
    if (waiting) res = `<div class="kn-res none small">${ic('shield', 13)} <b>${shortName(waiting.name)}</b> is in reserve near it but can't join until ${dateOf(world, waiting.readyTurn)}.</div>`;
    else if (L.count[target.side]) res = '<div class="kn-res none small muted">No reserve in reach.</div>';
  }
  const others = p.hidden.filter((h) => !/reserve/i.test(h)).map((h) => `<span class="ichip" title="${h.replace(/"/g, '&quot;')}">❓${h.startsWith('Traits') ? 'traits' : 'orders'}</span>`).join('');
  // A probe has no result to show (it never costs or wins a step in known games): say what it is for instead.
  const head = probe
    ? `<div class="kn-word fair">Probe</div><div class="kn-mean">A careful look, no losses. It shows the defender's traits, orders and any reserve beside it. Uses ${attackers.length > 1 ? 'these units\'' : 'this unit\'s'} attack this turn.</div>`
    : `<div class="kn-word ${toneOf(kf.outcome)}">${kf.word}</div><div class="kn-mean">${meaning(world, game, kf, attackers, target)}</div>`;
  return `${extra.styles}
    <div class="kn-head">${head}${others ? `<div class="kn-hid">${others}</div>` : ''}</div>
    ${probe ? '' : `${coachLine(ui, 'track')}${zoneTrack(kf, attackers[0]?.side ?? 'german')}`}
    <div class="kn-str"><span>You <b>${half(kf.attack)}</b> vs <b>${half(kf.defense)}</b></span>${chips}</div>
    ${!probe && kf.next ? `<div class="kn-next small">${half(Math.ceil(kf.next.moreAttack * 2) / 2)} more strength: <b>${kf.next.word}</b></div>` : ''}
    ${res}
    ${probe ? '' : extra.arms}
    ${extra.foot}${extra.why}`;
}
// A modifier's short name for a chip: the part before the colon, without brackets, never cut mid-word.
export const chunkName = (t: string): string => {
  const s = t.replace(/:.*$/, '').replace(/\s*\([^)]*\)?/g, '').replace(/^Defender (in|behind) (the )?/i, '').trim().replace(/^./, (c) => c.toUpperCase());
  if (s.length <= 30) return s;
  return `${s.slice(0, 30).replace(/\s+\S*$/, '')}…`;
};

// What the hatched stretch of the track stands for, from what the planner can't see ("hidden traits or orders").
function hiddenWhat(kf: KnownForecast): string {
  const bits: string[] = [];
  if (kf.reserve.status === 'maybe' && kf.reserve.ifJoins && kf.reserve.ifJoins.result !== kf.result) bits.push('reserve');
  for (const h of kf.preview.hidden) {
    if (/^Traits/.test(h) && !bits.includes('traits')) bits.push('traits');
    else if (/order/i.test(h) && !/reserve/i.test(h) && !bits.includes('orders')) bits.push('orders');
  }
  return bits.length ? `hidden ${bits.join(', ').replace(/, ([^,]*)$/, ' or $1')}` : 'something hidden';
}

// The reserve reveal's clock (round 11.4): the "?" holds for a moment, then turns over to show the unit, on the
// result card and on the map at once. The screens re-render often, so each reveal remembers when it was first
// drawn and a redraw carries the flip on from where it was (a negative animation delay) instead of starting again.
export const FLIP_HOLD = 350, FLIP_TURN = 600; // ms: the "?" alone, then the turn
const firstSeen = new WeakMap<object, number>();
export function flipAge(key: object, now = Date.now()): number {
  if (!firstSeen.has(key)) firstSeen.set(key, now);
  return now - firstSeen.get(key)!;
}
// Start a reveal's flip again (a replay step shown again turns its "?" over again).
export function restartFlip(key: object): void { firstSeen.delete(key); }
// ' anim' plus the style that carries the flip on, or nothing once it is over (the card then simply shows the unit).
export function flipAttrs(key: object, now = Date.now()): { cls: string; style: string } {
  const age = flipAge(key, now);
  return age >= FLIP_HOLD + FLIP_TURN ? { cls: '', style: '' } : { cls: ' anim', style: ` style="--flip-at:${FLIP_HOLD - age}ms"` };
}

// The result card's reveal: the "?" turned over, or "no reserve came".
export function revealHtml(world: World, game: GameState, o: NonNullable<UI['lastOutcome']>): string {
  const r = o.reserve;
  if (!o.known) return '';
  if (o.style === 'probe') return probeHtml(o);
  if (!r) return o.said && o.said !== o.result ? `<div class="kn-changed small">The planner showed <b>${KNOWN_WORD[o.said]}</b>: something the enemy hid changed it. See why below.</div>` : '';
  if (r.joined) {
    const dir = r.from && o.at ? directionWord(world, r.from, o.at) : '';
    const f = flipAttrs(o);
    const short = shortName((r.name ?? 'Reserve').replace(/ \(.*\)$/, '')); // the card says who; the words say what happened
    return `<div class="kn-reveal"><div class="kn-flip${f.cls}"${f.style} aria-hidden="true"><div class="kn-flip-in"><span class="kn-face kn-front">?</span><span class="kn-face kn-back">${short}</span></div></div>
      <div class="small"><b>${r.hidden ? 'Hidden reserve' : 'The reserve you saw'}:</b> ${short} came in${dir ? ` from the ${dir}` : ''} and ${o.reserveLost ? `took the first loss${o.reserveLost > 1 ? ` (${o.reserveLost} steps)` : ''}` : 'joined the defence'}. Used up now: the next attack near it goes in clean.</div></div>`;
  }
  if (o.said && o.said !== o.result) return `<div class="kn-changed small">The planner showed <b>${KNOWN_WORD[o.said]}</b>: something the enemy hid changed it${r.hadRisk ? ' (no reserve came)' : ''}. See why below.</div>`;
  return r.hadRisk ? '<div class="kn-noreserve small">No reserve came: exactly what the planner showed.</div>' : '';
}
// After a probe: what it found (the engine's log line says "Found: … has no reserve beside it" or "… waits in reserve beside it").
function probeHtml(o: NonNullable<UI['lastOutcome']>): string {
  const def = o.defId ? shortName(o.text.match(/Found: (.*?) has /)?.[1] ?? 'it') : 'it';
  const res = o.text.match(/and (.+?) waits in reserve beside it/);
  if (res) return `<div class="kn-probe small">${ic('eye', 13)} Found: <b>${shortName(res[1])}</b> waits in reserve beside ${def}. A full attack now meets it too: hit elsewhere, or come back stronger.</div>`;
  if (/has no reserve beside it/.test(o.text)) return `<div class="kn-probe small ok">${ic('eye', 13)} No reserve can back up ${def}: a full attack goes in clean.</div>`;
  return '';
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
  if (u.reserveSet !== undefined) return `<button class="ghost-btn rs-btn on" data-action="reserve" data-unit="${u.id}" title="In reserve: it holds still and backs up friends near it. Release it to move it again. Key: R">${ic('shield', 13)} In reserve · release</button>`;
  const why = reserveBlock(world, game, u);
  if (why === "Headquarters, forts and garrisons can't be a reserve") return '';
  return `<button class="ghost-btn rs-btn" data-action="reserve" data-unit="${u.id}" ${why ? `disabled title="${why}."` : `title="Hold it in reserve: it stays put and backs up friends ${game.side === 'german' ? 'within 2 hexes from the next enemy turn' : 'beside it from the second enemy turn'}. The enemy sees the unit, not the order. Key: R"`}>${ic('shield', 13)} Hold in reserve</button>`;
}

// The unit plate's reserve row (known games): the button for your own units in every phase, and what a reserve does
// and from when. Enemy reserves you found say so too. Round 11 review: it was hidden under More ▾ on the bar.
export function reserveLine(world: World, game: GameState, u: Unit): string {
  if (!isKnownGame(game) || game.gameOver || !u.onMap) return '';
  const reach = world.rules.combat.known?.reserveReach?.[u.side] ?? (u.side === 'german' ? 2 : 1);
  const within = reach > 1 ? `within ${reach} hexes` : 'beside it';
  const mine = u.side === viewer(game);
  if (u.reserveSet !== undefined) {
    if (!mine && !u.reserveSpotted) return '';
    const L = reserveList(world, game, viewer(game));
    const e = [...L.own, ...L.enemySpotted].find((x) => x.unitId === u.id);
    const when = !e || e.ready ? 'now' : `from ${dateOf(world, e.readyTurn)}`;
    const release = mine && game.side === u.side ? ` <button class="link rs-btn on" data-action="reserve" data-unit="${u.id}" title="Release it: it can move again${u.reserveSet === game.turn ? ' this turn' : ' next turn'}. Key: R">release</button>` : '';
    return `<div class="uc-res">${ic('shield', 13)} <b>${mine ? 'In reserve' : 'Enemy reserve (found)'}</b>: backs up ${mine ? 'friends' : 'its side'} ${within} ${when}; holds still.${release}</div>`;
  }
  if (!mine || game.side !== u.side) return '';
  const why = reserveBlock(world, game, u);
  if (why === "Headquarters, forts and garrisons can't be a reserve") return '';
  const from = game.side === 'german' ? 'from the next enemy turn' : 'from the second enemy turn';
  return `<div class="uc-res">${reserveButton(world, game, u)}<span class="muted small">${why ? `${why}.` : `backs up friends ${within} ${from}`}</span></div>`;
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

// On the map, under the units: reserves as light-blue rings (the colour of the "in reserve" dot; purple stays for
// Schwerpunkt and order targets). Yours solid (dashed until ready), enemy reserves you found solid and thick,
// possible hidden reserves for the attack being planned dashed. Their "?" tags and pursuit go on top (renderKnownTop).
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
  for (const e of L.own) out.push(ring(e.hex, `own${e.ready ? '' : ' wait'}`, `${e.name}: in reserve${e.ready ? '' : `, backs up friends from ${dateOf(world, e.readyTurn)}`}`));
  for (const e of L.enemySpotted) out.push(ring(e.hex, `foe${e.ready ? '' : ' wait'}`, `${e.name}: an enemy reserve you found${e.ready ? '' : `, can join from ${dateOf(world, e.readyTurn)}`}`));
  for (const id of candidates) {
    const u = game.units.find((x) => x.id === id);
    if (u?.onMap) out.push(ring(u.hex, 'maybe', `${u.name} might be a hidden reserve`));
  }
  return out.length ? `<g class="kn-layer">${out.join('')}</g>` : '';
}

// On top of labels: the "?" tags of possible reserves (never covered by a city name), and pursuit hexes with a
// chevron pointing the way of the breakthrough.
export function renderKnownTop(ui: UI, candidates: string[] = []): string {
  const world = ui.world!, game = ui.game!;
  if (!isKnownGame(game)) return '';
  const g = geo(world);
  const out: string[] = [];
  // The rings again, over city names and the aim line, so a label never hides one (round 11 UX review). These
  // ignore the mouse; the rings under the units keep their hover titles.
  const L = reserveList(world, game, viewer(game));
  const top = (h: Hex, cls: string) => { const [x, y] = g.center(h); return `<g class="kn-ring ${cls}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(g.R * 0.92).toFixed(2)}"/></g>`; };
  for (const e of L.own) out.push(top(e.hex, `own${e.ready ? '' : ' wait'}`));
  for (const e of L.enemySpotted) out.push(top(e.hex, `foe${e.ready ? '' : ' wait'}`));
  for (const id of candidates) {
    const u = game.units.find((x) => x.id === id);
    if (u?.onMap) out.push(top(u.hex, 'maybe'));
  }
  for (const id of candidates) {
    const u = game.units.find((x) => x.id === id);
    if (!u?.onMap) continue;
    const [x, y] = g.center(u.hex);
    const tx = x + g.R * 0.72, ty = y - g.R * 0.66;
    out.push(`<g class="kn-q-tag"><circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="${(g.R * 0.36).toFixed(2)}"/><text x="${tx.toFixed(1)}" y="${(ty + g.R * 0.02).toFixed(1)}">?</text><title>${u.name} might be a hidden reserve</title></g>`);
  }
  const pu = ui.pursuer && game.phase === 'combat' ? game.units.find((x) => x.id === ui.pursuer) : undefined;
  if (pu) for (const h of pursuitTargets(ui)) {
    const [x, y] = g.center(h), [ux, uy] = g.center(pu.hex);
    const a = (Math.atan2(y - uy, x - ux) * 180) / Math.PI;
    const c = g.R * 0.32;
    out.push(`<g class="kn-pursue" data-hex="${h.join(',')}"><polygon points="${hexPoints(x, y, g.R * 0.9)}"/><path d="M${-c} ${-c} L0 0 L${-c} ${c} M${c * 0.1} ${-c} L${c * 1.1} 0 L${c * 0.1} ${c}" transform="translate(${(x - Math.cos(a * Math.PI / 180) * c * 0.4).toFixed(2)} ${(y - Math.sin(a * Math.PI / 180) * c * 0.4).toFixed(2)}) rotate(${a.toFixed(1)})"/><title>Pursue into this hex</title></g>`);
  }
  // The reserve that just joined, under the result card.
  const r = ui.lastOutcome?.reserve;
  if (r?.joined && r.from && ui.lastOutcome?.at) out.push(`<defs>${REVEAL_DEFS}</defs>${revealMark(world, ui.lastOutcome, r.from, ui.lastOutcome.at)}`);
  return out.length ? `<g class="kn-top">${out.join('')}</g>` : '';
}

// On the map, the reserve that joined (round 11.4): its "?" turns over beside it at the moment the result card's
// does, and a light-blue arrow runs to the unit it backed up. Shown under the result card, and on the replay step
// where your own hidden reserve joined a defence. `key` is the outcome or replay step (its clock, see flipAge).
export function revealMark(world: World, key: object, from: Hex, to: Hex): string {
  const g = geo(world);
  const [x1, y1] = g.center(from), [x2, y2] = g.center(to);
  const L = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / L, uy = (y2 - y1) / L;
  const tx = x1 + g.R * 0.72, ty = y1 - g.R * 0.66, r = g.R * 0.42;
  const f = flipAttrs(key);
  const c = (n: number) => n.toFixed(2);
  return `<g class="kn-reveal-map${f.cls}"${f.style} pointer-events="none">
    <line class="kr-line" x1="${c(x1 + ux * g.R * 0.55)}" y1="${c(y1 + uy * g.R * 0.55)}" x2="${c(x2 - ux * g.R * 0.75)}" y2="${c(y2 - uy * g.R * 0.75)}" marker-end="url(#kr-head)"/>
    <circle class="kr-halo" cx="${c(x1)}" cy="${c(y1)}" r="${c(g.R * 0.95)}"/>
    <g class="kr-front"><circle cx="${c(tx)}" cy="${c(ty)}" r="${c(r)}"/><text x="${c(tx)}" y="${c(ty + g.R * 0.02)}">?</text></g>
    <g class="kr-back"><circle cx="${c(tx)}" cy="${c(ty)}" r="${c(r)}"/>${mapGlyph('shield', tx, ty, r * 1.15)}</g></g>`;
}
export const REVEAL_DEFS = '<marker id="kr-head" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L10 5L0 10z" fill="#5bc0eb"/></marker>';

// Where the pursuing unit may go: the engine's hexes, minus the one it came from (pursuit goes forward or sideways).
export function pursuitTargets(ui: UI): Hex[] {
  const world = ui.world!, game = ui.game!;
  if (!ui.pursuer || game.phase !== 'combat') return [];
  const from = ui.pursueFrom;
  return pursuitHexes(world, game, ui.pursuer).filter((h) => !from || h[0] !== from[0] || h[1] !== from[1]);
}

// The card that takes the result card's place while a pursuit is open: what it is and a way to stop.
export function pursueCard(ui: UI): string {
  const game = ui.game!;
  const u = ui.pursuer ? game.units.find((x) => x.id === ui.pursuer) : undefined;
  if (!u || !pursuitTargets(ui).length) return '';
  return `<div class="card result pursue-card"><div class="card-h">Pursue</div>
    ${coachLine(ui, 'pursue')}<div class="small"><b>${shortName(u.name)}</b> broke through and can go one hex further: click a gold hex with an arrow.</div>
    <div class="row"><button data-action="stop-pursuit">Stop here</button></div></div>`;
}
