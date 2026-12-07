// The attack planner as pictures and the result as a stamp (round 10.5c, M4). Planner: attacker chips, a strength
// bar, the odds with a one-word verdict, the arms slots ("lit = bonus earned"), the six die faces in words, one
// "why" line and factor chips; the full reasoning sits behind "why, in words". Result: a stamp (RETREATS,
// LOSES 1, BROKEN...), the roll, the defender's strength pips with the lost one falling, Advance + risk chip.
import { type CombatPreview, attackStrength, canProbe, defenseStrength, eligibleAttackers, forecastFromPreview, knownForecast, previewCombat, STEADY_MIN_GOOD, shortMod, KNOWN_WORD, WIPED_OUT_WORD, outcomeOf } from '../engine/combat';
import { ZONES, knownBody, revealHtml, zoneOf } from './known-ui';
import { canPrepare, preparedBy } from '../engine/tactics';
import { distance, hexKey } from '../engine/hex';
import type { AttackStyle, GameState, Side } from '../engine/types';
import { type World, liveUnits, placeAt, unbridgedRiver } from '../engine/world';
import { GLOSS, exposureIfMoved, fmtPts, glossify, helpersFor, nationWord } from './clarity';
import { type UI, dateOf, half, isKnownGame, sideColor, viewer } from './core';
import { firstUse, ic } from './glyphs';
import { battleTip, styleText, cantJoinReason, modTitle, oddsInWords, plainMod, sortedMods, stukaNote } from './panels';
import { lastDay } from './verdict';

export const shortName = (n: string) => n.replace(/ Panzer Corps$/, ' Pz').replace(/ (Corps|Division|Army)$/, '').replace(/^Panzergruppe /, 'Pz Gp ');
const TYPE_ICON: Record<string, string> = { armor: 'tank', motorized: 'truck', infantry: 'infantry', airborne: 'chute', fortress: 'fort', hq: 'flag' };
export const typeIcon = (type: string, size = 13) => ic(TYPE_ICON[type] ?? 'infantry', size);

// The die faces in words, as the brief has them.
export const FACE_WORD: Record<string, string> = { AL: 'you lose 1', NE: 'nothing', DR: 'retreat', DL: 'loses 1', DLR: '1 + back', DL2: 'loses 2', DB: 'broken' };
export const STAMP_WORD: Record<string, string> = { AL: 'YOU LOSE 1', NE: 'NO EFFECT', DR: 'RETREATS', DL: 'LOSES 1', DLR: 'LOSES 1 + BACK', DL2: 'LOSES 2', DB: 'BROKEN' };

// Fairer luck, shown before the roll: the likely result (the most common face) and the worst case, with how
// often each comes up. Faces ranked from the attacker's side: losing strength is worst, breaking the enemy best.
const FACE_RANK: Record<string, number> = { AL: 0, NE: 1, DR: 2, DL: 3, DLR: 4, DL2: 5, DB: 6 };
export function luckOf(faces: string[]) {
  const count = new Map<string, number>();
  for (const f of faces) count.set(f, (count.get(f) ?? 0) + 1);
  const ranked = [...count.entries()].sort((a, b) => b[1] - a[1] || (FACE_RANK[a[0]] ?? 0) - (FACE_RANK[b[0]] ?? 0));
  const worst = [...count.entries()].sort((a, b) => (FACE_RANK[a[0]] ?? 0) - (FACE_RANK[b[0]] ?? 0))[0];
  return { likely: ranked[0][0], likelyN: ranked[0][1], worst: worst[0], worstN: worst[1] };
}
export function luckRow(p: CombatPreview, sure = false): string {
  const l = luckOf(sure ? p.faces.filter((f) => f !== 'AL' && f !== 'NE') : p.faces);
  const bad = (r: string) => (r === 'AL' ? 'bad' : r === 'NE' ? 'meh' : 'good');
  return `<div class="luck-row"><span class="lchip ${bad(l.likely)}" title="The most common result: ${l.likelyN} of the ${sure ? 'good' : '6'} rolls">${ic('die', 12)}likely <b>${FACE_WORD[l.likely]}</b></span>${l.worst !== l.likely ? `<span class="lchip ${bad(l.worst)}" title="The worst that can happen${sure ? ' (steady luck rules out a failure)' : ''}: ${l.worstN} of the 6 rolls">${ic('warn', 12)}worst <b>${FACE_WORD[l.worst]}</b> <i>${l.worstN} in 6</i></span>` : ''}</div>`;
}

// Steady luck (engine option, on by default for Easy): a good-odds attack (4 or more good rolls in 6) can't fail
// twice running for the same side. applies: this attack counts; sure: the last one failed, so this one can't.
export function steadyFor(p: CombatPreview, game: GameState | null | undefined, side: Side): { applies: boolean; sure: boolean } {
  // Nothing to steady when no roll fails (or the attack is a probe).
  if (!game?.options?.steadyLuck || p.style === 'probe' || !p.faces.some((x) => x === 'AL' || x === 'NE')) return { applies: false, sure: false };
  const f = forecastFromPreview(p, game, side);
  return { applies: f.steadyApplies, sure: f.steady };
}
export function steadyChip(st: { applies: boolean; sure: boolean }): string {
  if (st.sure) return `<span class="vchip steady" title="Steady luck: your last good-odds attack failed, so this one can't. A failing roll is turned into one of the good results.">${ic('shield', 12)}Steady luck: can't fail</span>`;
  if (st.applies) return `<span class="ichip steady" title="Steady luck is on: if this good-odds attack fails, your next good-odds attack can't.">${ic('shield', 11)}steady</span>`;
  return '';
}

// After a roll that did nothing or cost you: one line on why, so luck never feels invisible.
export function badRollWhy(p: CombatPreview, roll: number, result: string): string {
  if (result !== 'AL' && result !== 'NE') return '';
  const { good } = goodChances(p);
  const fail = 6 - good;
  if (good >= 4) return `Bad luck: only ${fail} roll${fail > 1 ? 's' : ''} in 6 fail at ${p.columnLabel}, and you rolled ${roll}.`;
  const fix = !p.arms.tanks ? 'Tanks alongside' : !p.arms.support ? 'An air strike first' : !p.arms.infantry ? 'Infantry alongside' : 'More units';
  return `At ${p.columnLabel} this fails ${fail} times in 6. ${fix} would shift the odds.`;
}

export function goodChances(p: CombatPreview) {
  const good = p.outcomes.filter((o) => o.result !== 'AL' && o.result !== 'NE').reduce((s, o) => s + o.chance, 0);
  const loss = p.outcomes.filter((o) => o.result === 'AL').reduce((s, o) => s + o.chance, 0);
  return { good, loss };
}

// What each roll does to the hex, in the newcomer's terms: it takes the hex (the defender leaves or is wiped out),
// only hurts it (loses strength but stays), or fails (nothing, or you lose strength). With the defender's steps,
// a step loss that wipes it out counts as taking the hex.
export function rollSplit(p: CombatPreview, defSteps?: number): { take: number; hurt: number; fail: number } {
  let take = 0, hurt = 0, fail = 0;
  for (const f of p.faces) {
    if (f === 'AL' || f === 'NE') fail++;
    else if (f === 'DR' || f === 'DLR' || f === 'DB') take++;
    else if (defSteps !== undefined && defSteps <= (f === 'DL2' ? 2 : 1)) take++;
    else hurt++;
  }
  return { take, hurt, fail };
}

// The verdict from the six die faces. The word follows how often the attack does any good; the text says
// exactly what the rolls do, so "Sure win" only ever means every roll takes the hex.
// Shape as well as colour (tick, warning, cross).
export function verdictWords(good: number, take = good): { cls: string; word: string; icon: string; text: string } {
  const fail = 6 - good, hurt = good - take;
  const [cls, word, icon] = take >= 6 ? ['good', 'Sure win', 'check'] : good >= 5 ? ['good', 'Good', 'check'] : good >= 3 ? ['risky', 'Risky', 'warn'] : ['bad', 'Long shot', 'cross'];
  if (take >= 6) return { cls, word, icon, text: 'every roll takes the hex' };
  const parts = [
    take ? `${take} in 6 take${take > 1 ? '' : 's'} the hex` : '',
    hurt ? `${hurt}${take ? '' : ' in 6'} only hurt${hurt > 1 ? '' : 's'} it` : '',
    fail ? `${fail}${take || hurt ? '' : ' in 6'} fail${fail > 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  return { cls, word, icon, text: parts.join(', ') };
}
export function verdictChip(p: CombatPreview, defSteps?: number, sure = false): string {
  const { good, loss } = goodChances(p);
  if (p.style === 'probe') return `<span class="vchip probe" title="A careful look, not a real attack. ${loss} in 6 your unit loses a step. Either way you learn its traits, orders and any reserve.">${ic('eye', 12)}Probe</span>`;
  const split = rollSplit(p, defSteps);
  if (sure && good > 0) {
    // Steady luck: the failing rolls become good ones, so the good results share all six.
    const take = Math.round((split.take * 6) / good);
    const v = verdictWords(6, take);
    return `<span class="vchip ${v.cls}" title="Steady luck covers this attack: no roll fails. Of the six: about ${take} take the hex, ${6 - take} only hurt the defender.">${ic(v.icon, 12)}${v.word}: ${v.text}</span>`;
  }
  const { take } = split;
  const v = verdictWords(good, take);
  return `<span class="vchip ${v.cls}" title="Of the six rolls: ${take} take the hex, ${good - take} only hurt the defender, ${6 - good} fail${loss ? ` (${loss} of them cost you strength)` : ''}.">${ic(v.icon, 12)}${v.word}: ${v.text}</span>`;
}

// One "why" line from the biggest factors: "Why: combined arms and Schwerpunkt outweigh the river."
export function whyOne(p: CombatPreview): string {
  const mods = sortedMods(p.modifiers).filter((m) => m.shift && m.kind !== 'cap');
  if (!mods.length) return '';
  const name = (t: string) => shortMod(t).replace(/^Defender (in|behind) (the )?/i, '').replace(/^./, (c) => c.toLowerCase());
  const list = (ms: typeof mods) => ms.slice(0, 2).map((m) => name(m.text)).join(' and ');
  const pos = mods.filter((m) => m.shift > 0), neg = mods.filter((m) => m.shift < 0);
  if (pos.length && neg.length) return p.column >= p.baseColumn ? `Why: ${list(pos)} outweigh ${list(neg)}.` : `Why: ${list(neg)} outweigh ${list(pos)}.`;
  return pos.length ? `Why: ${list(pos)} help.` : `Why: ${list(neg)} hold you back.`;
}

// Dice on the same track as known results (round 11.5, one look for both modes): each zone lists the rolls that
// land there and is shaded by how many; the likeliest zone is outlined like known results' one result. A roll that
// only hurts the defender (it loses a step and holds) gets its own zone, shown only when some roll does that; one
// that wipes the defender out counts with "Pushed back + loss" (the hex is yours). Steady luck strikes the failing
// rolls through (they become good ones).
export function diceTrack(p: CombatPreview, defSteps: number, sure = false): string {
  const hurtZone = p.faces.some((f) => outcomeOf(f, defSteps) === 'hurt');
  const zones = hurtZone ? [...ZONES.slice(0, 2), { r: 'DL' as const, label: 'Holds, hurt' }, ...ZONES.slice(2)] : ZONES;
  const shift = hurtZone ? 1 : 0;
  const zoneFor = (f: CombatPreview['faces'][number]): number => {
    if (f === 'DL' || f === 'DL2') return outcomeOf(f, defSteps) === 'hurt' ? 2 : zoneOf('DLR') + shift;
    const z = zoneOf(f);
    return z >= 2 ? z + shift : z;
  };
  const by: number[][] = zones.map(() => []);
  p.faces.forEach((f, i) => by[zoneFor(f)].push(i + 1));
  const top = Math.max(...by.map((b) => b.length));
  const said = zones.map((z, i) => (by[i].length ? `${z.label}: ${by[i].length} in 6` : '')).filter(Boolean).join(', ');
  return `<div class="kn-track dice" style="--zones:${zones.length}" role="img" aria-label="Rolls: ${said}">${zones.map((z, i) => {
    const n = by[i].length, fail = i <= 1, hurt = hurtZone && i === 2;
    const cls = !n ? 'above' : `has ${fail ? 'bad' : hurt ? 'fair' : 'good'}${n === top ? ' cur' : ''}${sure && fail ? ' steadied' : ''}`;
    const tip = n ? `${n} in 6: roll ${by[i].join(', ')}${sure && fail ? '. Steady luck turns these into good results' : ''}` : 'No roll lands here';
    return `<span class="kz ${cls}" style="--n:${n}" title="${tip}"><i>${z.label}</i>${n ? `<em>${by[i].map((d) => `<u>${d}</u>`).join('')}</em>` : ''}</span>`;
  }).join('')}</div>`;
}

export function dieFacesWords(p: CombatPreview, sure = false): string {
  return `<div class="faces">${p.faces.map((r, i) => {
    const fail = r === 'AL' || r === 'NE';
    return `<div class="face ${r === 'AL' ? 'bad' : r === 'NE' ? 'meh' : 'good'}${sure && fail ? ' steadied' : ''}" title="Roll ${i + 1}: ${FACE_WORD[r]}${sure && fail ? '. Steady luck turns this roll into a good result' : ''}"><b>${i + 1}</b><span>${FACE_WORD[r]}</span></div>`;
  }).join('')}</div>`;
}

// Greyed-out attackers say why in a word or two, so nobody has to hover to find out.
export function cantJoinShort(why: string): string {
  if (/without a bridge/.test(why)) return 'no bridge';
  if (/already attacked/.test(why)) return 'attacked';
  if (/preparing/.test(why)) return 'preparing';
  if (/only defends/.test(why)) return 'defends only';
  return "can't";
}

// The reasons under the headline: "7½ vs 4½ = 3:2 → 1:2: river −2, city −1". Plain names, signed steps; the cap
// is said as "penalties stop at −3" instead of a jargon chip.
export function oddsWhy(p: CombatPreview, baseLabel: string): string {
  const name = (t: string) => shortMod(t).replace(/^Defender (in|behind) (the )?/i, '').replace(/^./, (c) => c.toLowerCase());
  const mods = sortedMods(p.modifiers).filter((m) => m.shift && m.kind !== 'cap');
  const shown = mods.slice(0, 4).map((m) => `<span class="${m.shift > 0 ? 'up' : 'down'}" title="${modTitle(m)}">${name(m.text)} ${m.shift > 0 ? '+' : '−'}${Math.abs(m.shift)}</span>`);
  const more = mods.length - shown.length;
  const cap = p.modifiers.find((m) => m.kind === 'cap');
  const n = cap?.text.match(/at most (\d+) steps/)?.[1];
  const capWords = cap && n ? (cap.shift > 0 ? `penalties stop at −${n}` : `bonuses stop at +${n}`) : '';
  const head = p.column !== p.baseColumn ? `${baseLabel} → <b>${p.columnLabel}</b>` : `<b>${p.columnLabel}</b>`;
  return `<div class="odds-why"><b>${half(p.attack)}</b> vs <b>${half(p.defense)}</b> = ${head}${shown.length ? `: ${shown.join(', ')}${more ? `, ${more} more` : ''}` : ''}${capWords ? ` <span class="muted">(${capWords})</span>` : ''}</div>`;
}

export function renderPlanner(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const target = game.units.find((u) => u.id === ui.target)!;
  const eligible = eligibleAttackers(world, game, target);
  const chosen = eligible.filter((u) => ui.attackers.has(u.id));
  const me = viewer(game);
  const p = chosen.length ? previewCombat(world, chosen, target, game, { style: ui.attackStyle ?? undefined, viewer: me }) : null;
  const prepUnits = chosen.filter((u) => canPrepare(world, game, u, target));
  const styles: AttackStyle[] = ['hasty', ...(preparedBy(game, chosen, target) ? ['prepared' as const] : []), ...(canProbe(chosen) ? ['probe' as const] : [])];
  const chips = eligible.map((u) => `<button class="achip ${ui.attackers.has(u.id) ? 'on' : ''}" data-action="toggle-attacker" data-unit="${u.id}" title="${u.name}: attack ${half(attackStrength(world, u, game))}. Tap to ${ui.attackers.has(u.id) ? 'leave it out' : 'bring it in'}.">${typeIcon(u.type)}${shortName(u.name)} <b>${half(attackStrength(world, u, game))}</b>${u.preparing && preparedBy(game, [u], target) ? ic('aim', 11, 'gold') : ''}</button>`).join('');
  const blocked = liveUnits(game, game.side).filter((u) => distance(u.hex, target.hex) === 1 && !eligible.includes(u))
    .map((u) => { const why = cantJoinReason(world, game, u, target); return `<span class="achip no" title="${u.name}: ${why}">${typeIcon(u.type)}${shortName(u.name)} <i>${cantJoinShort(why)}</i></span>`; }).join('');
  let body = '';
  if (p) {
    const arms = p.arms;
    const slot = (on: boolean, icon: string, name: string, hint: string) => `<div class="slot ${on ? 'on' : ''}" title="${name}: ${on ? 'lit, bonus earned' : hint}">${ic(icon, 13)}${name}</div>`;
    const infNear = liveUnits(game, game.side).find((u) => !ui.attackers.has(u.id) && eligible.includes(u) && !world.rules.unitTypes[u.type].armour);
    const tHint = 'add an armoured unit for combined arms (odds 1 step better)';
    const iHint = infNear ? `${infNear.name} is next to the target and can join` : 'add infantry or motorised troops';
    const sHint = game.side === 'german' ? `${stukaNote(world, game)}, or prepare a turn ahead. All three slots break a Stand fast order` : 'prepare a turn ahead (Allied air strikes don\'t count). All three slots break a Stand fast order';
    const cols = world.rules.combat.columns;
    const st = steadyFor(p, game, game.side);
    const g6 = goodChances(p).good;
    const verdict = st.sure && g6 ? verdictWords(6, Math.round((rollSplit(p, target.steps).take * 6) / g6)) : verdictWords(g6, rollSplit(p, target.steps).take);
    const next = cols[p.baseColumn + 1];
    const need = next ? Math.max(0, next.minRatio * p.defense - p.attack) : 0;
    const warn = [
      ...p.hidden.map((h) => `<span class="ichip" title="${h.replace(/"/g, '&quot;')}">❓${h.startsWith('Traits') ? 'traits' : 'orders'}</span>`),
      p.standFast ? `<span class="ichip" title="${target.name} is ordered to stand fast: retreats become step losses, and you can't advance into the hex.">🧱 stand fast</span>` : '',
      p.standFastBroken ? `<span class="ichip" title="${target.name} is ordered to stand fast, but full combined arms will break it.">🧱 broken by arms</span>` : '',
    ].filter(Boolean).join('');
    const segs = styles.length > 1 ? `<div class="segs">${styles.map((st) => `<button class="seg ${p.style === st ? 'on' : ''}" data-action="attack-style" data-style="${st}" title="${styleText(st, isKnownGame(game))}">${st[0].toUpperCase() + st.slice(1)}</button>`).join('')}</div>` : '';
    const armsHtml = p.style !== 'probe' ? `<div class="arms-h small muted">${firstUse('arms', 'Lit = bonus earned')}</div><div class="arms">${slot(arms.tanks, 'tank', 'Tanks', tHint)}${slot(arms.infantry, 'infantry', 'Inf', iHint)}${slot(arms.support, 'plane', 'Air', sHint)}</div>` : '';
    const why = p.modifiers.length && p.style !== 'probe' ? `<details class="mods-d"><summary class="small">why, in words</summary><div class="small muted">${oddsInWords(world, p, isKnownGame(game))}</div><ul class="mods">${sortedMods(p.modifiers).map((m) => `<li><b class="chip ${m.shift > 0 ? 'up' : m.shift < 0 ? 'down' : 'note'}">${m.shift ? `${m.shift > 0 ? '+' : '−'}${Math.abs(m.shift)}` : '·'}</b> ${plainMod(m)}</li>`).join('')}</ul><div class="small muted">${styleText(p.style, isKnownGame(game))}</div></details>` : '';
    const foot = `<div class="row planner-foot"><button class="primary" data-action="attack">${p.style === 'probe' ? 'Probe' : 'Attack'}</button>${prepUnits.length && game.turn < world.scenario.turns ? `<button data-action="prepare" title="${prepUnits.map((u) => u.name).join(', ')} stand still this turn and get ready. Next turn an attack on this hex that includes ${prepUnits.length > 1 ? 'one of them' : 'it'} is 1 step better and ignores thick armour. The enemy sees the marker.">${ic('aim', 13)}Prepare</button>` : ''}<button data-action="cancel-attack">Cancel</button>`;
    // Known results: one result on a track, no dice (known-ui.ts).
    const kf = isKnownGame(game) ? knownForecast(world, chosen, target, game, { style: ui.attackStyle ?? undefined, viewer: me }) : undefined;
    body = kf ? knownBody(ui, kf, chosen, target, { styles: segs, arms: armsHtml, foot, why: `${why}</div>` }) : `${segs}
      <div class="odds-row">${p.style === 'probe' ? '' : `<span class="big ${verdict.cls}" title="${GLOSS.odds}${next && need > 0 ? ` ${half(Math.ceil(need * 2) / 2)} more strength would reach ${next.label} before the bonuses and penalties.` : ''}">${p.columnLabel}</span>`}${verdictChip(p, target.steps, st.sure)}${steadyChip(st)}${warn}</div>
      ${p.style !== 'probe' ? `${diceTrack(p, target.steps, st.sure)}${oddsWhy(p, cols[p.baseColumn]?.label ?? '')}` : dieFacesWords(p, st.sure)}
      ${armsHtml}
      ${foot}
      ${why}</div>`;
  } else body = `<div class="small muted">${firstUse('pick-attackers', 'Tap a unit above to bring it in.')}</div><div class="row planner-foot"><button data-action="cancel-attack">Cancel</button></div>`;
  return `<div class="card planner" data-budget="40" data-panel="planner">
    <div class="card-h">${ic('sword', 14)} ${target.name}<span class="def" title="Defence strength">${ic('shield', 12)}${half(defenseStrength(world, target))}</span></div>
    <div class="att-chips">${chips}${blocked}</div>
    ${body}
  </div>`;
}

// The result as a stamp, with the follow-up as the main button and the risk as an icon and a number.
export function renderResult(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const o = ui.lastOutcome!;
  const me = viewer(game);
  const adv = o.hexVacated
    ? game.units.filter((u) => o.attackerIds.includes(u.id) && u.onMap && distance(u.hex, o.hexVacated!) === 1 && world.rules.unitTypes[u.type].movement > 0
      && !(world.rules.unitTypes[u.type].exploits && unbridgedRiver(world, game, u.hex, o.hexVacated!)))
    : [];
  if (o.tip === undefined) o.tip = battleTip(ui, o);
  const p = o.preview;
  const place = o.at ? placeAt(world, o.at) : o.hexVacated ? placeAt(world, o.hexVacated) : undefined;
  const ok = o.result !== 'AL' && o.result !== 'NE';
  // The defender's strength pips: the ones it lost fall away.
  const def = o.defId ? game.units.find((u) => u.id === o.defId) : undefined;
  const maxSteps = def ? world.rules.unitTypes[def.type].maxSteps : 0;
  const before = o.defSteps ?? 0;
  const after = def && def.onMap ? def.steps : 0;
  const lost = Math.max(0, before - after);
  const pips = def ? Array.from({ length: maxSteps }, (_, i) => `<i class="${i < after ? 'on' : i < before ? 'fall' : ''}"></i>`).join('') : '';
  // Known results: the planner's own word, "Wiped out" when the defender is destroyed (round 12: the card said "Pushed back").
  const wiped = ok && !!def && (!def.onMap || def.steps <= 0);
  const stamp = o.style === 'probe' ? 'PROBED' : o.known ? (wiped ? WIPED_OUT_WORD : KNOWN_WORD[o.result]).toUpperCase() : STAMP_WORD[o.result] ?? o.result;
  // The follow-up: the unit least at risk moves in; the risk is an icon and a number.
  const risks = adv.map((u) => ({ u, ex: exposureIfMoved(world, game, u.id, o.hexVacated!) }));
  risks.sort((a, b) => Number(!!a.ex) - Number(!!b.ex) || b.u.steps - a.u.steps);
  const best = risks[0];
  let risk = '';
  if (best?.ex) {
    const help = helpersFor(world, game, o.hexVacated!, me, [best.u.id]);
    risk = `<span class="risk-chip" title="${best.u.name} would be alone there: ${best.ex.threats.length} ${nationWord(world, best.ex.threats[0].side)} unit${best.ex.threats.length > 1 ? 's' : ''} can reach it next turn. ${help.length ? `Bring ${help[0].name} beside it in Exploit.` : 'Nothing of yours can get beside it in Exploit.'}">${ic('warn', 12)}alone: ${best.ex.threats.length} can hit it</span>`;
  }
  const gain = place && o.hexVacated && game.owners[hexKey(place.hex!)] !== me ? place.vp + (me === 'german' && place.early && game.turn <= place.early.by && !game.early?.includes(place.name) ? place.early.vp : 0) : 0;
  // Everything else (every factor, the roll needed, what happened, a tip) folds away under "why".
  const mods = sortedMods(p.modifiers);
  const rows = mods.map((m) => `<li>${m.shift ? `<b class="chip ${m.shift > 0 ? 'up' : 'down'}">${m.shift > 0 ? '+' : '−'}${Math.abs(m.shift)}</b>` : '<b class="chip note">·</b>'}<span>${plainMod(m)}</span></li>`);
  const goodFaces = p.faces.map((r, i) => (r !== 'AL' && r !== 'NE' ? i + 1 : 0)).filter(Boolean);
  if (o.style !== 'probe' && !o.known) rows.push(`<li><b class="chip odds">${p.columnLabel}</b><span>Rolled <b>${o.roll}</b>. ${!goodFaces.length ? 'No roll would have done it.' : goodFaces.length === 6 ? 'Any roll would have done it.' : goodFaces[0] === 6 ? 'Only a 6 would have done it.' : `${goodFaces[0]} or more would have done it.`}</span></li>`);
  let mid = o.text.slice(o.headline.length).replace(/Roll:.*$/, '').trim();
  if (o.why) mid = mid.replace(`Why: ${o.why}`, '');
  const events = mid.replace(/^[;.\s]+|[.\s]+$/g, '').split(/;\s*/).filter(Boolean);
  const found = o.text.match(/Found: .*$/)?.[0];
  const myObj = game.objectives?.find((x) => x.source === `plan:${me}` && !x.done);
  const aimBit = place && myObj?.hold.includes(place.name) ? ` ${place.name} counts toward "${myObj.label}" if you still hold it ${myObj.atEndOfTurn === 'end' ? 'at the end' : `on ${lastDay(world, myObj.atEndOfTurn)}`}.` : '';
  return `<div class="card result stamp-card ${ok ? 'good' : 'bad'}" data-budget="${ok ? 12 : 28}" data-panel="result">
    <div class="stamp-row"><div class="stamp ${ok ? 'good' : o.result === 'AL' ? 'bad' : 'meh'}">${stamp}</div>${o.known ? '<span class="roll known" title="Known results: no dice">no dice</span>' : `<span class="roll" title="You rolled ${o.roll}">${ic('die', 18)}${o.roll}</span>`}</div>
    ${revealHtml(world, game, o)}
    ${o.steadied ? `<div class="steady-why">${ic('shield', 13)}Steady luck: your last good-odds attack failed, so this one couldn't.</div>` : ''}
    ${o.style !== 'probe' && !o.known && badRollWhy(p, o.roll, o.result) ? `<div class="bad-why">${ic('die', 13)}${badRollWhy(p, o.roll, o.result)}${!ok && game.options?.steadyLuck && goodChances(p).good >= STEADY_MIN_GOOD ? ' Steady luck: your next good-odds attack can\'t fail.' : ''}</div>` : ''}
    ${def ? `<div class="res-def">${typeIcon(def.type)}<span class="rd-name">${shortName(def.name)}</span> <span class="spips" title="Strength steps: ${after} of ${maxSteps} left${lost ? `, ${lost} lost in this attack` : ''}">${pips}</span>${lost && def.onMap && def.steps > 0 ? `<span class="chip down" title="Strength steps it lost">−${lost} step${lost > 1 ? 's' : ''}</span>` : ''}${!def.onMap || def.steps <= 0 ? `<span class="chip down">${ic('cross', 10)}destroyed</span>` : ''}${o.pts ? `<span class="pts ${o.pts > 0 ? 'good' : 'bad'}" title="What this attack did to the score">${fmtPts(o.pts)} score</span>` : ''}</div>` : ''}
    <div class="row res-btns">${best ? `<button class="primary" data-action="advance" data-unit="${best.u.id}" title="Move ${best.u.name} into ${place?.name ?? 'the gap'}">Advance ▸${gain ? ` <span class="gain" title="Taking ${place?.name ?? 'it'} adds this to the score">${fmtPts(me === 'german' ? gain : gain)} score</span>` : ''}</button>${risk}` : ''}${risks[1] ? `<button data-action="advance" data-unit="${risks[1].u.id}" title="Move ${risks[1].u.name} in instead${risks[1].ex ? ' (it would be alone)' : ''}">${shortName(risks[1].u.name)}</button>` : ''}
    <button ${best ? '' : 'class="primary"'} data-action="dismiss">${best ? 'Stay' : 'OK'}</button></div>
    <details class="why-d"><summary class="small">why</summary><ul class="why-list">${rows.join('')}</ul>
      ${events.length ? `<div class="small">${glossify(events.map((e) => e[0].toUpperCase() + e.slice(1)).join('. '))}.</div>` : ''}
      ${found ? `<div class="small">${found}</div>` : ''}${aimBit ? `<div class="small">${aimBit}</div>` : ''}
      ${o.tip ? `<div class="small tip">💡 ${o.tip}</div>` : ''}</details>
  </div>`;
}

