// The map Key (round 11.7, "one map language"): every ring, hatch, line and dot the map can draw, grouped by what its
// colour means. Each row draws its swatch with the map's own CSS classes (and the same hatch patterns), so the Key
// can't drift from the map. Rows for marks on the map right now come first and bold; "All marks" shows the rest.
// The grammar (designs/visual-language/map-language.md): colour says what a mark is about, line style how sure it
// is (solid = known now, dashed or hollow = maybe or not yet).
import type { UI } from './core';
import { hexPoints, sideColor } from './core';
import { BADGES, outhatchDef } from './map';
import { dangerPatternDef } from './danger';
import { SIDE_COLORS } from './europe-map';
import { SKETCH_WORDS, digSwatch, goalSwatch, sketchDefs, sketchSwatch } from './plan-sketch';

export interface KeyRow {
  id: string;
  label: string; // at most five words
  marks: string[]; // the map classes this row explains (robot check: tests/ui-key.test.ts)
  on: RegExp; // found in the map's SVG = on the map now
  swatch: string; // SVG inside viewBox -7 -7 14 14 (one hex, R = 5.77, the map's own scale)
}
export interface KeyFamily { id: string; name: string; rule: string; color: string; rows: KeyRow[] }

const R = 10 / Math.sqrt(3);
const ground = `<polygon points="${hexPoints(0, 0, R)}" fill="#efe8d4" stroke="#d6cbb0" stroke-width=".3"/>`;
const hex = (cls: string, r = R * 0.86, extra = '') => `<polygon class="${cls}" points="${hexPoints(0, 0, r)}"${extra}/>`;
const poly = (r: number) => `<polygon points="${hexPoints(0, 0, r)}"/>`;
const dot = (b: { color: string; hollow?: boolean }) => `<circle cx="0" cy="0" r="2.2" fill="${b.hollow ? '#fff' : b.color}" stroke="${b.hollow ? b.color : '#fff'}" stroke-width="${b.hollow ? 1.2 : 0.7}"/>`;
const arrow = (cls: string, head: string) => `<line class="${cls}" x1="-5" y1="3.5" x2="3.2" y2="-2.6" marker-end="url(#${head})"/>`;
const edge = (cls: string) => `<line class="${cls}" x1="-2.9" y1="-5" x2="2.9" y2="5"/>`;
const badgeOn = (b: { color: string; hollow?: boolean }) => new RegExp(`class="ua-badge"[^>]*fill="${b.hollow ? '#fff' : b.color}" stroke="${b.hollow ? b.color : '#fff'}"`);
// A bridge plank across the swatch's river edge, as the map draws one (long side from hex to hex).
const plank = '-2.02,0.3 1.27,-1.6 2.02,-0.3 -1.27,1.6';

// A function, not a constant: key.ts and map.ts import each other through panels.ts.
export const keyDefs = (): string => `<defs>${dangerPatternDef(2, 'k-dz')}${outhatchDef('k-out')}
  <marker id="k-red" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L10 5L0 10z" fill="#c62828"/></marker>
  <marker id="k-blue" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L10 5L0 10z" fill="#5bc0eb"/></marker>
  <marker id="k-vb" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3" markerHeight="3" orient="auto"><path d="M0 0L10 5L0 10z" fill="#5b21b6"/></marker>
  <marker id="k-vc" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3" markerHeight="3" orient="auto"><path d="M0 0L10 5L0 10z" fill="#7c3aed"/></marker></defs>${sketchDefs('k-plan')}`;

export function keyFamilies(ui: Pick<UI, 'world'>): KeyFamily[] {
  const world = ui.world;
  const ger = world ? sideColor(world, 'german') : '#6b7280';
  return [
    { id: 'gold', name: 'Gold', rule: 'you can', color: '#e0a526', rows: [
      { id: 'move', label: 'Can move here', marks: ['reach', 'reach-dim'], on: /class="reach"/, swatch: ground + hex('reach') },
      { id: 'atk', label: 'Can attack from here', marks: ['rmark'], on: /class="rmark atk"/, swatch: ground + hex('reach') + '<text class="rmark atk" x="0" y="1.4">⚔</text>' },
      { id: 'army', label: 'Your army (front view)', marks: ['army-token', 'at-body', 'at-ico', 'at-name', 'at-bar', 'at-fill', 'front-layer', 'front-dim'], on: /class="army-token mine/, swatch: ground + '<rect class="at-body" x="-4.5" y="-2.4" width="9" height="4.8" rx="1.2" style="stroke-width:.3px"/><circle class="at-ico" cx="-2.6" cy="-.4" r=".6"/><circle class="at-ico" cx="-1.2" cy="-.4" r=".6"/><rect class="at-fill ok" x="-3.6" y="1.1" width="6" height=".5" rx=".25"/>' },
      { id: 'mv-dest', label: 'Where it would go', marks: ['mv-dest', 'mv-tag'], on: /class="mv-dest"/, swatch: ground + hex('mv-dest') },
      { id: 'grp', label: 'Group can move here', marks: [], on: /class="reach grp"/, swatch: ground + hex('reach grp') },
      { id: 'pursue', label: 'Can pursue here', marks: ['kn-pursue'], on: /class="kn-pursue"/, swatch: ground + `<g class="kn-pursue">${poly(R * 0.9)}<path d="M-1.6 -1.6 L0 0 L-1.6 1.6 M.2 -1.6 L1.8 0 L.2 1.6"/></g>` },
      { id: 'cutspot', label: 'Cut their supply here', marks: ['cut-spot'], on: /class="cut-spot"/, swatch: ground + `<g class="cut-spot">${poly(R * 0.8)}</g>` },
      { id: 'hqbest', label: 'Best spot for this HQ', marks: ['hq-best', 'hq-to'], on: /class="hq-best"|class="hq-to"/, swatch: ground + `<g class="hq-best">${poly(R * 0.9)}</g>` },
      { id: 'hqmoved', label: 'Supply edge after the move', marks: [], on: /class="hq-edge moved"/, swatch: ground + edge('hq-edge moved') },
    ] },
    { id: 'red', name: 'Red', rule: "the enemy's reach", color: '#c62828', rows: [
      { id: 'danger-zone', label: 'Enemy can attack here', marks: ['dz', 'danger-layer', 'hq-haze'], on: /class="dz |class="hq-haze/, swatch: ground + hex('dz', R * 0.98, ' fill="url(#k-dz)"') },
      { id: 'attackable', label: 'Enemy you can attack', marks: ['attackable'], on: /class="attackable"/, swatch: ground + hex('attackable', R * 0.92) },
      { id: 'in-danger', label: 'In danger next turn', marks: ['danger-ring'], on: new RegExp(`class="danger-ring"|${badgeOn(BADGES.danger).source}`), swatch: ground + `<g class="danger-ring"><circle cx="0" cy="0" r="${(R * 0.95).toFixed(2)}"/></g>` + dot(BADGES.danger) },
      { id: 'threat', label: 'Enemies that can reach it', marks: ['threat', 'threat-tag'], on: /class="threat"/, swatch: ground + arrow('threat', 'k-red') },
      { id: 'aimove', label: 'Enemy move last turn', marks: ['aimove'], on: /class="aimove"/, swatch: ground + arrow('aimove', 'k-red') },
      { id: 'was-here', label: 'Enemy was here', marks: ['was-here'], on: /class="was-here/, swatch: ground + `<g class="was-here"><rect x="-3.7" y="-3.7" width="7.4" height="7.4" rx="1.2"/></g>` },
      { id: 'retreat', label: 'Pushed back', marks: ['retreat'], on: /class="retreat"/, swatch: ground + arrow('retreat', 'k-red') },
    ] },
    { id: 'orange', name: 'Orange', rule: 'cut off', color: '#ef6c00', rows: [
      { id: 'pocket', label: 'Out of supply', marks: ['pocket'], on: new RegExp(`class="pocket"|${badgeOn(BADGES.supply).source}`), swatch: ground + hex('pocket', R * 0.97) + dot(BADGES.supply) },
      { id: 'exposed', label: 'Out on a limb', marks: [], on: badgeOn(BADGES.exposed), swatch: ground + dot(BADGES.exposed) },
      { id: 'ns', label: 'Move ends cut off', marks: [], on: /class="reach ns"/, swatch: ground + hex('reach ns') },
      { id: 'mv-cut', label: 'Cut off by this move', marks: ['mv-cut'], on: /class="mv-cut"/, swatch: ground + `<g class="mv-cut"><circle cx="0" cy="0" r="${(R * 0.8).toFixed(2)}"/></g>` },
      { id: 'cut', label: 'Supply route cut', marks: ['supblock', 'cuts', 'cut-risk'], on: /class="supline cut"|class="supblock"|class="cuts"|class="cut-risk"/, swatch: ground + '<polyline class="supline cut" points="-5,3 -1,0 2,-1"/><text class="supblock" x="3" y=".6">✕</text>' },
    ] },
    { id: 'green', name: 'Green', rule: 'supplied', color: '#2e8b57', rows: [
      { id: 'sup-edge', label: 'Edge of supply', marks: ['sup-edge', 'hq-edge'], on: /class="sup-edge"|class="hq-edge now"/, swatch: ground + edge('sup-edge') },
      { id: 'route', label: 'Supply route', marks: ['supline', 'supsrc'], on: /class="supline ok"/, swatch: ground + '<polyline class="supline ok" points="-4,3 -1,0 2,-1"/><circle class="supsrc" cx="3" cy="-1.3" r="1.6"/>' },
      { id: 'bridge-ok', label: 'Bridge you can cross', marks: ['bridge-ok'], on: /class="bridge-ok"/, swatch: ground + edge('river') + `<polygon class="bridge-ok" points="${plank}"/><polygon class="bridge" points="${plank}"/>` },
    ] },
    { id: 'grey', name: 'Grey hatch', rule: 'outside supply', color: '#8a8a8a', rows: [
      { id: 'nosup', label: 'Outside your supply', marks: ['nosup'], on: /class="nosup"/, swatch: ground + hex('nosup', R, ' style="fill:url(#k-out)"') },
    ] },
    { id: 'blue', name: 'Blue', rule: 'reserves and hidden units', color: '#5bc0eb', rows: [
      { id: 'res-own', label: 'Your reserve', marks: ['kn-ring', 'kn-layer'], on: /class="kn-ring own/, swatch: ground + `<g class="kn-ring own"><circle cx="0" cy="0" r="${(R * 0.92).toFixed(2)}"/></g>` },
      { id: 'res-foe', label: 'Enemy reserve you found', marks: [], on: /class="kn-ring foe/, swatch: ground + `<g class="kn-ring foe"><circle cx="0" cy="0" r="${(R * 0.92).toFixed(2)}"/></g>` },
      { id: 'res-maybe', label: 'Might be a hidden reserve', marks: ['kn-q-tag'], on: /class="kn-ring maybe"|class="kn-q-tag"/, swatch: ground + `<g class="kn-ring maybe"><circle cx="0" cy="0" r="${(R * 0.92).toFixed(2)}"/></g><g class="kn-q-tag"><circle cx="0" cy="0" r="2.1"/><text x="0" y=".1">?</text></g>` },
      { id: 'reveal', label: 'A hidden reserve came in', marks: ['kn-reveal-map', 'kr-line', 'kr-halo', 'kr-front', 'kr-back'], on: /class="kn-reveal-map/, swatch: ground + '<line class="kr-line" x1="-4.5" y1="3.2" x2="3.2" y2="-2.6" marker-end="url(#k-blue)"/>' },
      { id: 'res-dot', label: 'In reserve', marks: [], on: badgeOn(BADGES.reserve), swatch: ground + dot(BADGES.reserve) },
      { id: 'op-res', label: 'Army held in reserve', marks: ['op-reserve'], on: /class="op-reserve/, swatch: ground + '<g class="op-reserve"><rect x="-4.5" y="-1.6" width="9" height="3.2" rx=".8"/></g>' },
      { id: 'study-reserve', label: 'Hidden enemy reserve then', marks: ['study-reserve'], on: /class="study-reserve"/, swatch: ground + '<circle class="study-reserve" cx="0" cy="0" r="4.2"/>' },
      { id: 'ghost', label: 'Enemy last seen here', marks: ['ghost-unit'], on: /class="ghost-unit"/, swatch: ground + `<g class="ghost-unit"><rect x="-3.7" y="-3.7" width="7.4" height="7.4" rx="1.4" stroke="#6b7280"/><text x="0" y="1">?</text></g>` },
    ] },
    { id: 'violet', name: 'Purple', rule: 'your orders', color: '#7c3aed', rows: [
      { id: 'tgt', label: 'Where an order can go', marks: ['tgt'], on: /class="tgt"/, swatch: ground + hex('tgt') },
      { id: 'op', label: 'Your operation', marks: ['op-arrow', 'op-shaft', 'op-head', 'op-chev', 'op-layer', 'op-label', 'op-lbl-bg', 'op-lbl-t', 'op-lbl-s'], on: /class="op-arrow/, swatch: ground + '<g class="op-arrow steady"><path class="op-shaft" d="M-5 3.2 Q-1.5 -0.5 1.2 -1.6" style="stroke-width:1.3px"/><polygon class="op-head" points="4.6,-2.9 0.5,-3.4 1.9,0.2"/></g>' },
      { id: 'op-hold', label: 'Army holding the line', marks: ['op-hold', 'op-teeth'], on: /class="op-hold/, swatch: ground + '<g class="op-hold"><line x1="-4.5" y1="0" x2="4.5" y2="0" style="stroke-width:1.2px"/><path class="op-teeth" d="M-3.4 0L-2.6 1.6L-1.8 0ZM-.8 0L0 1.6L.8 0ZM1.8 0L2.6 1.6L3.4 0Z"/></g>' },
      { id: 'bold', label: 'Bold arrow order', marks: ['intent', 'intent-dest', 'intent-flag'], on: /class="intent bold"|class="intent-dest bold/, swatch: ground + '<path class="intent bold" d="M-5 3.5 Q-1 -1 3 -2.5" marker-end="url(#k-vb)"/>' },
      { id: 'cautious', label: 'Cautious arrow order', marks: [], on: /class="intent cautious"|class="intent-dest cautious/, swatch: ground + '<path class="intent cautious" d="M-5 3.5 Q-1 -1 3 -2.5" marker-end="url(#k-vc)"/>' },
      { id: 'preparing', label: 'Preparing an attack', marks: [], on: badgeOn(BADGES.preparing), swatch: ground + dot(BADGES.preparing) },
      { id: 'pontoon-preview', label: 'Pontoon can go here', marks: ['pontoon-preview'], on: /class="pontoon-preview"/, swatch: ground + edge('river') + '<line class="pontoon-preview" x1="-2.6" y1="1.5" x2="2.6" y2="-1.5"/>' },
      // Round 11.17: the plan's three goals (goals.ts), a bullseye round each place; a star stays the main effort.
      { id: 'goal', label: "Your plan's goal", marks: ['goal-mark', 'goal-ring', 'goal-badge', 'goal-n', 'goal-tick', 'goal-layer'], on: /class="goal-mark/, swatch: ground + '<g class="goal-mark next"><circle class="goal-ring" cx="0" cy="0" r="5.4"/><circle class="goal-ring in" cx="0" cy="0" r="3.4"/><circle class="goal-badge" cx="-4" cy="-4" r="1.9"/><text class="goal-n" x="-4" y="-3.3" font-size="2.2">1</text></g>' },
      { id: 'focus', label: 'Main effort', marks: ['focus'], on: /class="focus"/, swatch: ground + '<g class="focus"><circle cx="0" cy="0" r="5"/></g>' },
      // Round 11.15: the move that would have won, replayed on the map (study.ts). Dashed: not done, on the line without it.
      { id: 'study-change', label: 'The change that would win', marks: ['study-change', 'study-tag'], on: /class="study-change/, swatch: ground + '<circle class="study-change" cx="0" cy="0" r="4.2"/>' },
      // Round 11.13: plan vs reality, in your Attack and Exploit (plan-vs.ts).
      { id: 'pvr-plan', label: 'Arrow order as given', marks: ['pvr-plan', 'pvr-goal', 'pvr-tag'], on: /class="pvr-plan"|class="pvr-goal"/, swatch: ground + '<line class="pvr-plan" x1="-5" y1="3.5" x2="2.4" y2="-2"/><circle class="pvr-goal" cx="3.4" cy="-2.6" r="2.2"/>' },
      { id: 'pvr-done', label: 'Where they really went', marks: ['pvr-done', 'pvr-from'], on: /class="pvr-done"/, swatch: ground + '<line class="pvr-done" x1="-4.5" y1="3" x2="1.5" y2="0"/><circle class="pvr-from" cx="-4.5" cy="3" r=".9"/>' },
      // Round 11.11: the opening plan, drawn on the map while you pick it (plan-sketch.ts).
      { id: 'plan-axis', label: SKETCH_WORDS.axis, marks: ['plan-arrow', 'plan-halo'], on: /class="plan-arrow axis"/, swatch: ground + sketchSwatch('axis', 'k-plan') },
      { id: 'plan-route', label: SKETCH_WORDS.route, marks: [], on: /class="plan-arrow route"/, swatch: ground + sketchSwatch('route', 'k-plan') },
      { id: 'plan-move', label: SKETCH_WORDS.move, marks: ['plan-from'], on: /class="plan-arrow move"/, swatch: ground + sketchSwatch('move', 'k-plan') },
      { id: 'plan-goal', label: SKETCH_WORDS.goal, marks: ['plan-goal', 'plan-flag', 'plan-tag'], on: /class="plan-goal"/, swatch: ground + goalSwatch() },
      { id: 'plan-dig', label: SKETCH_WORDS.dig, marks: ['plan-dig'], on: /class="plan-dig"/, swatch: ground + digSwatch() },
    ] },
    { id: 'ink', name: 'Ink', rule: 'the ground', color: '#1f3b57', rows: [
      { id: 'river', label: 'River', marks: ['river'], on: /class="river"/, swatch: ground + edge('river') },
      { id: 'bridge', label: 'Bridge', marks: ['bridge'], on: /class="bridge"/, swatch: ground + edge('river') + `<polygon class="bridge" points="${plank}"/>` },
      { id: 'pontoon', label: 'Pontoon bridge', marks: ['pontoon'], on: /class="pontoon"/, swatch: ground + edge('river') + `<polygon class="pontoon" points="${plank}"/>` },
      { id: 'blown', label: 'Blown bridge', marks: ['blown'], on: /class="blown"/, swatch: ground + edge('river') + '<path class="blown" d="M-1.3 -1.3 l2.6 2.6 M1.3 -1.3 l-2.6 2.6"/>' },
      { id: 'river-block', label: "Tanks can't cross", marks: ['river-block'], on: /class="river-block"/, swatch: ground + edge('river-block') },
      { id: 'rmark-riv', label: 'Enemy across, no bridge', marks: ['rmark-riv'], on: /class="rmark-riv"/, swatch: ground + '<g class="rmark-riv"><circle cx="0" cy="0" r="1.9"/><path d="M-1.3 1.3L1.3 -1.3"/></g>' },
      { id: 'front', label: 'Front line', marks: ['front'], on: /class="front"/, swatch: ground + '<path class="front" d="M-2.9 -5 L-1 0 L-2.9 5"/>' },
      { id: 'held', label: 'Blue Allied, grey German ground', marks: ['atlas-ctl'], on: /class="atlas-ctl/, swatch: `<polygon points="${hexPoints(0, 0, R)}" fill="#e9e4cf"/><path d="M0 ${-R} L${-R * 0.87} ${-R / 2} L${-R * 0.87} ${R / 2} L0 ${R}Z" fill="${SIDE_COLORS.allies.fill[0]}" opacity=".55"/><path d="M0 ${-R} L${R * 0.87} ${-R / 2} L${R * 0.87} ${R / 2} L0 ${R}Z" fill="${SIDE_COLORS.axis.fill[0]}" opacity=".45"/>` },
      { id: 'f40', label: 'The real 1940 front', marks: ['front-1940', 'f40-halo', 'f40', 'f40-tag'], on: /class="front-1940"/, swatch: ground + '<g class="front-1940"><path class="f40-halo" d="M-2.9 -5 L0 0 L-2.9 5" style="stroke-width:1.7px;stroke-dasharray:0 3"/><path class="f40" d="M-2.9 -5 L0 0 L-2.9 5" style="stroke-width:1px;stroke-dasharray:0 3"/></g>' },
    ] },
    { id: 'units', name: 'On units', rule: 'state', color: '#475569', rows: [
      { id: 'disrupt', label: 'Disrupted by air', marks: [], on: /class="ua-dis"|stroke="#64748b"[^>]*stroke-dasharray/, swatch: ground + `<circle cx="0" cy="0" r="4.2" fill="none" stroke="${BADGES.disrupt.color}" stroke-width=".7" stroke-dasharray="1 .6"/>` },
      { id: 'dig', label: 'Dug in', marks: [], on: badgeOn(BADGES.digIn), swatch: ground + dot(BADGES.digIn) },
      { id: 'rail', label: 'Can move by rail', marks: [], on: badgeOn(BADGES.rail), swatch: ground + dot(BADGES.rail) },
      { id: 'shaken', label: 'Shaken', marks: [], on: badgeOn(BADGES.shaken), swatch: ground + dot(BADGES.shaken) },
      { id: 'stand', label: 'Ordered to stand fast', marks: [], on: badgeOn(BADGES.standFast), swatch: ground + dot(BADGES.standFast) },
      { id: 'done', label: 'Done for this step', marks: ['done-tick'], on: /class="done-tick"/, swatch: ground + '<g class="done-tick"><circle cx="0" cy="0" r="2.6" stroke-width=".7"/><path d="M-1.25 0l.9 1l1.7 -2" stroke-width=".8"/></g>' },
      { id: 'garrison', label: 'Garrison', marks: ['ua-gar'], on: /class="ua-gar"/, swatch: ground + '<g class="ua-gar"><circle cx="0" cy="0" r="2.6"/><text x="0" y="1.1" font-size="3.2">G</text></g>' },
      { id: 'chev', label: 'Training: veteran, regular', marks: ['ua-chev'], on: /class="ua-chev"/, swatch: `<polygon points="${hexPoints(0, 0, R)}" fill="#3f4a3c"/><g fill="none" stroke="#fff" stroke-width=".8" stroke-linecap="round"><polyline points="-1.6,-.6 0,-1.6 1.6,-.6"/><polyline points="-1.6,1.2 0,.2 1.6,1.2"/></g>` },
      { id: 'cover', label: 'Fighter cover', marks: ['cover'], on: /class="cover"/, swatch: ground + `<circle class="cover" cx="0" cy="0" r="5" stroke="${ger}"/>` },
    ] },
  ];
}

// Classes drawn on the map that are not marks the Key explains: labels, hover and replay effects, the Since card's
// numbered pins (the card says what they mean), layer groups and unit art. The robot check needs every map class to
// be a Key row's mark or listed here.
export const NOT_MARKS: Record<string, string> = Object.fromEntries(Object.entries({
  'labels and art': 'atlas-border hex deco city ctag tag tag-b tag-bt tag-strike tag-ptr ptr-in ptr-up ptr-down ptr-left ptr-right when ctx-city ctx-frame ctx-label eu-city eu-front eu-here eu-label fu-map hq-label cut-fu cut-n art unit plates uplate ua-body ua-name ua-num ua-edge ua-badge pchip pfull gb-o gb-i gb-n gb-tick',
  'layer groups': 'danger-layer supply-layer hq-layer kn-top plan-layer plan-sketch mv-preview pvr-layer study-layer film-layer',
  'hover, replay and pointers': 'hl-arrow hl-cover hl-dim hl-edge hl-glow hl-link hl-mark hl-ring hl-step hl-target hl-target-c odds-badge known-pill luck-pill slice replay-from replay-move replay-ring show-hex vacated pin study-move study-atk study-place film-mv film-gone film-atk film-take',
  'words on the map': 'hq-tick hq-warn op-auto sb-layer sb-tag sb-bg sb-t',
}).flatMap(([why, list]) => list.split(' ').map((c) => [c, why])));

export const keyOn = (row: KeyRow, mapSvg: string): boolean => row.on.test(mapSvg);

export function renderKey(ui: UI, mapSvg: string): string {
  const all = !!ui.keyAll;
  const fams = keyFamilies(ui).map((f) => ({ ...f, rows: f.rows.map((r) => ({ r, now: keyOn(r, mapSvg) })) }))
    .map((f) => ({ ...f, rows: all ? [...f.rows.filter((x) => x.now), ...f.rows.filter((x) => !x.now)] : f.rows.filter((x) => x.now) }))
    .filter((f) => f.rows.length);
  const row = ({ r, now }: { r: KeyRow; now: boolean }) => `<div class="kr${now ? ' now' : ''}" data-key-row="${r.id}"><svg class="ksw" viewBox="-7 -7 14 14" aria-hidden="true">${r.swatch}</svg><span>${r.label}</span></div>`;
  return `<div class="key card${all ? ' all' : ''}"><div class="card-h">Key${all ? '' : ' <span class="muted kh-sub">on the map now</span>'} <button class="link" data-action="key" aria-label="Hide key">hide</button></div>
    <svg class="kdefs" width="0" height="0" aria-hidden="true">${keyDefs()}</svg>
    <div class="kfams">${fams.map((f) => `<div class="kf kf-${f.id}"><div class="kf-h"><i style="background:${f.color}"></i><b>${f.name}</b> ${f.rule}</div>${f.rows.map(row).join('')}</div>`).join('') || '<div class="small muted">Nothing marked on the map right now.</div>'}</div>
    <div class="small muted kunit">Number on a unit: attack strength. White dots: strength left.</div>
    <button class="link" data-action="key-all">${all ? 'Only what is on the map' : 'All marks ▸'}</button></div>`;
}
