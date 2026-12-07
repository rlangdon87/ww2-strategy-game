// Hover-to-map (round 10.5c "show, don't tell"). Hovering or tapping an aim, a step of the general's advice, an
// order tile or an enemy unit lights the map: the target pulses, the units to use glow, numbered arrows show the
// order of play, and an order shows where it would act. Tap pins the highlight, tap again or Esc clears it.
// Everything is drawn into one layer (#hl-layer) on top of the map, so a hover never redraws the whole screen.
import { KNOWN_WORD, eligibleAttackers, outcomeOf, previewCombat, type CombatPreview } from '../engine/combat';
import { initiativeTargets, pontoonEdges, reachableHexes, visibleEnemies } from '../engine/game';
import { type Hex, distance, hexKey, neighbors, sameHex } from '../engine/hex';
import { unitMaxMoves } from '../engine/movement';
import type { GameState, Initiative, Side, Unit } from '../engine/types';
import { planOf } from '../engine/plans';
import { type World, edgeKey, enemyOf, liveUnits, placeAt, terrainAt, unbridgedRiver, unitAt } from '../engine/world';
import { type UI, geo, hexPoints, viewer, visibleIds } from './core';
import { mapGlyph } from './glyphs';
import { hqMoveSvg } from './hq';
import { FACE_WORD, luckOf, steadyFor } from './combat-ui';
import { sketchFor, sketchSvg } from './plan-sketch';
import { previewFor, previewSvg } from './move-preview';

// ---------- what a highlight shows ----------
export interface FocusStep { n: number; icon: string; label: string; hexes: Hex[]; units: string[]; ini?: string; enemy?: string }
export interface Focus {
  targets: Hex[]; // pulse
  units: string[]; // glow
  steps: FocusStep[]; // numbered badges and arrows
  marks: { hex: Hex; icon: string }[]; // an order's glyph on each hex it can act on
  edges: string[]; // river edges a pontoon would bridge (gold)
  rings: { hex: Hex; r: number; kind: 'focus' | 'cover' }[]; // Schwerpunkt ring, fighter cover circle
  dim: boolean;
  odds?: { at: Hex; label: string; faces: string[]; joiners: string[]; steady?: boolean; known?: { word: string; tone: string; maybe: boolean } };
  extra?: string; // ready-made SVG (the HQ's supply line if moved)
}
const empty = (): Focus => ({ targets: [], units: [], steps: [], marks: [], edges: [], rings: [], dim: false });

// ---------- reading the general's advice ----------
// Advice lines are plain sentences ("Every Stuka on Sedan. Strike the defenders there first, then attack with
// Schwerpunkt"). The screen reads place, order and unit names out of them, so the text stays the one source.
type ActKind = 'order' | 'attack' | 'hold' | 'move';
const ACTIONS: { re: RegExp; kind: ActKind; ini?: string; icon: string; label: string }[] = [
  { re: /\bStukas?\b/, kind: 'order', ini: 'stuka', icon: 'plane', label: 'Stukas' },
  { re: /\bair strikes?\b/i, kind: 'order', ini: 'raf', icon: 'plane', label: 'air strike' },
  { re: /\bSchwerpunkt\b|\bmain effort\b/, kind: 'order', ini: 'schwerpunkt', icon: 'star', label: 'main effort' },
  { re: /\bpontoon( bridges?)?\b/i, kind: 'order', ini: 'pontoon', icon: 'bridge', label: 'bridge' },
  { re: /\bBlitz\b/, kind: 'order', ini: 'blitz', icon: 'speed', label: 'Blitz' },
  { re: /\bblow (the )?bridges\b/i, kind: 'order', ini: 'blow', icon: 'boom', label: 'blow bridges' },
  { re: /\bdig in\b/i, kind: 'order', ini: 'digin', icon: 'dig', label: 'dig in' },
  { re: /\bcounterattack\b/i, kind: 'order', ini: 'counter', icon: 'counter', label: 'counterattack' },
  { re: /\brail\b/i, kind: 'order', ini: 'rail', icon: 'train', label: 'rail' },
  { re: /\bfighter (cover|umbrella)\b/i, kind: 'order', ini: 'cover', icon: 'shieldPlane', label: 'fighters' },
  { re: /\bparatroop/i, kind: 'order', ini: 'paras', icon: 'chute', label: 'paras' },
  { re: /\bby sea\b|\bevacuat/i, kind: 'order', ini: 'evacuate', icon: 'ship', label: 'evacuate' },
  { re: /\battack\b|\bstrike panzers\b/i, kind: 'attack', icon: 'sword', label: 'attack' },
  { re: /\b(hold|keep|holding)\b/i, kind: 'hold', icon: 'shield', label: 'hold' },
  { re: /\b(take|drive|break out|cross|reach|go for|push|swing|fall back|move fast)\b/i, kind: 'move', icon: 'advance', label: 'go to' },
];
const PHASE_ORDER: Record<ActKind, number> = { order: 0, move: 1, attack: 2, hold: 3 };
const KEEP_ORDER: Record<ActKind, number> = { order: 0, attack: 1, hold: 2, move: 3 };

function placeNames(world: World): { name: string; hex: Hex }[] {
  const seen = new Set<string>();
  const out: { name: string; hex: Hex }[] = [];
  for (const p of world.scenario.places) if (p.hex && !seen.has(p.name)) { seen.add(p.name); out.push({ name: p.name, hex: p.hex }); }
  for (const c of ((world.map as any)?.cities ?? []) as { name: string; hex: Hex }[]) if (c.hex && !seen.has(c.name)) { seen.add(c.name); out.push({ name: c.name, hex: c.hex }); }
  return out.sort((a, b) => b.name.length - a.name.length);
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Which order a step stands for, for the side giving the advice (Allied "air strike" is raf; fighter cover differs).
function iniFor(world: World, side: Side, key?: string): Initiative | undefined {
  if (!key) return undefined;
  const r = world.rules.initiatives.filter((i) => i.side === side);
  if (key === 'cover') return r.find((i) => i.effect === 'fighterCover');
  if (key === 'raf' || key === 'stuka') return r.find((i) => i.effect === 'airStrike');
  return r.find((i) => i.id === key) ?? undefined;
}

// The numbered steps of one advice line: at most 3, in the order a turn is played (orders, moves, attacks).
export function adviceSteps(world: World, game: GameState, side: Side, text: string): FocusStep[] {
  if (!text) return [];
  const places = placeNames(world);
  const mentions: { at: number; name: string; hex: Hex }[] = [];
  let masked = text;
  for (const p of places) {
    const re = new RegExp(`\\b${esc(p.name)}\\b`, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(masked))) { mentions.push({ at: m.index, name: p.name, hex: p.hex }); masked = masked.slice(0, m.index) + ' '.repeat(p.name.length) + masked.slice(m.index + p.name.length); }
  }
  // Clause boundaries: a place belongs to the actions in its own clause first.
  const bounds = [0];
  for (const m of text.matchAll(/[.;:]|,\s*then\b|\bthen\b/g)) bounds.push(m.index!);
  bounds.push(text.length);
  const clauseOf = (i: number) => { let c = 0; for (let k = 0; k < bounds.length - 1; k++) if (i >= bounds[k]) c = k; return c; };
  const acts: { at: number; a: (typeof ACTIONS)[number] }[] = [];
  const used = new Set<string>();
  for (const a of ACTIONS) {
    const m = a.re.exec(text);
    if (!m) continue;
    const key = a.ini ?? a.kind;
    if (used.has(key)) continue;
    if (a.ini && !iniFor(world, side, a.ini)) continue; // an order this side doesn't have
    used.add(key);
    acts.push({ at: m.index, a });
  }
  const objective = game.objectives?.find((o) => o.source === `plan:${side}`);
  const fallback = objective ? objective.hold.map((n) => world.scenario.places.find((p) => p.name === n)?.hex).filter((h): h is Hex => !!h) : [];
  const steps: (FocusStep & { kind: ActKind; at: number })[] = [];
  for (const { at, a } of acts) {
    const c = clauseOf(at);
    const inClause = mentions.filter((m) => clauseOf(m.at) === c);
    const near = inClause.length ? inClause : mentions.length ? [mentions.reduce((b, m) => (Math.abs(m.at - at) < Math.abs(b.at - at) ? m : b))] : [];
    const hexes = a.kind === 'hold' ? near.map((m) => m.hex) : near.slice(0, 1).map((m) => m.hex);
    const where = hexes.length ? hexes : a.kind === 'order' && ['blitz'].includes(a.ini!) ? [] : fallback.slice(0, 1);
    const place = hexes.length ? (near.find((m) => sameHex(m.hex, hexes[0]))?.name ?? '') : '';
    const label = a.kind === 'hold' || a.kind === 'move' ? `${a.kind === 'hold' ? 'hold' : place ? '' : 'go'} ${place}`.trim() : a.label;
    steps.push({ n: 0, icon: a.icon, label: label || a.label, hexes: where, units: [], ini: iniFor(world, side, a.ini)?.id, kind: a.kind, at });
  }
  const kept = steps.sort((x, y) => KEEP_ORDER[x.kind] - KEEP_ORDER[y.kind] || x.at - y.at).slice(0, 3)
    .sort((x, y) => PHASE_ORDER[x.kind] - PHASE_ORDER[y.kind] || x.at - y.at);
  // Unit names in the text become the suggested units; otherwise the closest suitable ones.
  const mine = liveUnits(game, side);
  const named = mine.filter((u) => {
    const short = u.name.replace(/ Corps$/, '');
    return new RegExp(`\\b${esc(short)}\\b`).test(text) || new RegExp(`\\b${esc(u.name.split(' ')[0])}\\b`).test(text) && /^[IVXL]+$|^\d+(e|st|nd|rd|th)$/.test(u.name.split(' ')[0]);
  });
  kept.forEach((s, i) => {
    s.n = i + 1;
    s.units = pickUnits(world, game, side, s, named);
    if (s.kind === 'attack' || s.ini === 'stuka' || s.ini === 'raf') {
      const foe = enemyNear(world, game, side, s.hexes[0]);
      if (foe) s.enemy = foe.id;
    }
  });
  return kept.map(({ kind: _k, at: _a, ...s }) => s);
}

// The enemy unit a step aims at: in the place, or the nearest one beside it.
function enemyNear(world: World, game: GameState, side: Side, hex?: Hex): Unit | undefined {
  if (!hex) return undefined;
  const seen = visibleEnemiesFor(world, game, side);
  const foes = liveUnits(game, enemyOf(side)).filter((e) => seen.has(e.id) && distance(e.hex, hex) <= 2);
  return foes.sort((a, b) => distance(a.hex, hex) - distance(b.hex, hex))[0];
}
let seenMemo: { key: string; set: Set<string> } | null = null;
function visibleEnemiesFor(world: World, game: GameState, side: Side): Set<string> {
  const key = `${side}|${game.turn}|${game.phase}|${game.units.map((u) => (u.onMap ? `${u.hex}` : '')).join(';')}`;
  if (seenMemo?.key !== key) seenMemo = { key, set: visibleEnemies(world, game, side) };
  return seenMemo.set;
}

function pickUnits(world: World, game: GameState, side: Side, s: FocusStep & { kind: ActKind }, named: Unit[]): string[] {
  const at = s.hexes[0];
  const t = (u: Unit) => world.rules.unitTypes[u.type];
  const fighters = liveUnits(game, side).filter((u) => t(u).attackPerStep > 0 && t(u).movement > 0 && !t(u).hq && !u.garrison);
  const byDist = (list: Unit[]) => (at ? [...list].sort((a, b) => distance(a.hex, at) - distance(b.hex, at)) : list);
  if (s.ini) {
    const ini = world.rules.initiatives.find((i) => i.id === s.ini);
    if (ini?.target === 'ownUnit') {
      const ok = new Set(initiativeTargets(world, { ...game, side }, ini).map(hexKey));
      const cands = liveUnits(game, side).filter((u) => ok.has(hexKey(u.hex)));
      const pref = named.filter((u) => ok.has(hexKey(u.hex)));
      return (pref.length ? pref : byDist(cands)).slice(0, 1).map((u) => u.id);
    }
    if (ini?.effect === 'forcedMarch') return fighters.filter((u) => t(u).exploits).slice(0, 4).map((u) => u.id);
    return [];
  }
  if (named.length && s.kind !== 'hold') return named.slice(0, 2).map((u) => u.id);
  if (!at) return [];
  if (s.kind === 'hold') {
    const there = unitAt(game, at);
    if (there && there.side === side) return [there.id];
    return byDist(fighters).filter((u) => distance(u.hex, at) <= 6).slice(0, 1).map((u) => u.id);
  }
  const reachers = byDist(fighters).filter((u) => distance(u.hex, at) <= Math.max(3, t(u).movement + 1));
  const tanks = reachers.filter((u) => t(u).exploits);
  return [...tanks, ...reachers.filter((u) => !t(u).exploits)].slice(0, 2).map((u) => u.id);
}

// The plan's advice for this turn, as steps.
export function currentAdvice(world: World, game: GameState, side: Side) {
  const plan = planOf(world, game, side);
  const tip = plan?.advice?.find((x) => x.from <= game.turn && game.turn <= x.to);
  return { plan, tip, steps: tip ? adviceSteps(world, game, side, tip.text) : [] };
}

// ---------- odds on hover ----------
// Hovering an enemy in Move or Attack: the odds if every unit that can reach it joins, and which units those are.
let oddsMemo: { key: string; map: Map<string, { p: CombatPreview; joiners: string[] } | null> } | null = null;
export function oddsIfAllJoin(world: World, game: GameState, foe: Unit, side: Side): { p: CombatPreview; joiners: string[] } | null {
  const key = `${game.turn}|${game.phase}|${game.side}|${game.bridgesBuilt.join()}|${game.units.map((u) => (u.onMap ? `${u.id}@${u.hex}:${u.steps}:${u.movesLeft}:${u.hasAttacked ? 1 : 0}` : '')).join(';')}`;
  if (oddsMemo?.key !== key) oddsMemo = { key, map: new Map() };
  if (oddsMemo.map.has(foe.id)) return oddsMemo.map.get(foe.id)!;
  let res: { p: CombatPreview; joiners: string[] } | null = null;
  if (game.phase === 'combat') {
    const att = eligibleAttackers(world, game, foe);
    if (att.length) res = { p: previewCombat(world, att, foe, game, { viewer: side }), joiners: att.map((u) => u.id) };
  } else if (game.phase === 'move' || game.phase === 'exploit') {
    // Move each unit that can get beside it onto a free hex next to it (one unit a hex), then preview.
    const t = (u: Unit) => world.rules.unitTypes[u.type];
    const free = neighbors(foe.hex, world.cols, world.rows).filter((n) => !terrainAt(world, n).impassable && (!unitAt(game, n) || unitAt(game, n)!.side === side));
    const taken = new Set<string>();
    const moved: Unit[] = [];
    const cands = liveUnits(game, side).filter((u) => t(u).attackPerStep > 0 && !t(u).hq && !u.garrison && !u.hasAttacked && distance(u.hex, foe.hex) <= unitMaxMoves(world, u, game) + 1)
      .sort((a, b) => distance(a.hex, foe.hex) - distance(b.hex, foe.hex));
    for (const u of cands) {
      const mech = !!world.rules.river.mechanizedNeedBridge && !!t(u).exploits;
      const okEdge = (n: Hex) => !(mech && unbridgedRiver(world, game, n, foe.hex));
      if (distance(u.hex, foe.hex) === 1) { if (okEdge(u.hex)) { taken.add(hexKey(u.hex)); moved.push(u); } continue; }
      if (u.movesLeft <= 0) continue;
      const reach = reachableHexes(world, game, u);
      const spot = free.find((n) => !taken.has(hexKey(n)) && !unitAt(game, n) && reach.has(hexKey(n)) && okEdge(n));
      if (!spot) continue;
      taken.add(hexKey(spot));
      moved.push({ ...u, hex: [...spot] as Hex, movesLeft: 0, moved: true });
    }
    if (moved.length) {
      const st = { ...game, phase: 'combat', units: game.units.map((u) => moved.find((m) => m.id === u.id) ?? u) } as GameState;
      const att = eligibleAttackers(world, st, foe).filter((u) => moved.some((m) => m.id === u.id));
      if (att.length) res = { p: previewCombat(world, att, foe, st, { viewer: side }), joiners: att.map((u) => u.id) };
    }
  }
  oddsMemo.map.set(foe.id, res);
  return res;
}

// ---------- building a focus from a key ----------
// Keys: 'aim', 'advice' (all steps), 'step:<i>', 'order:<id>' (optionally '@c,r' for a hovered target),
// 'foe:<unitId>', 'units:<id,id>', 'place:<name>', 'mv:<unitId>@c,r' (a suggested move).
export function focusFor(ui: UI, key: string): Focus | null {
  const world = ui.world, game = ui.game;
  if (!world || !game || game.gameOver) return null;
  const me = viewer(game);
  const f = empty();
  const [kind, rest = ''] = key.split(/:(.*)/s);
  // Round 11.11: pointing at an opening plan draws its battle plan on the map.
  if (kind === 'plan') {
    const s = sketchFor(ui, rest);
    if (!s) return null;
    f.extra = sketchSvg(world, s, ui.zoom);
    return f;
  }
  if (kind === 'aim') {
    const o = game.objectives?.find((x) => x.source === `plan:${me}`);
    const names = o ? o.hold : world.scenario.places.filter((p) => p.owner !== me && p.vp >= 2).map((p) => p.name).slice(0, 3);
    for (const n of names) { const p = world.scenario.places.find((x) => x.name === n); if (p?.hex) f.targets.push(p.hex); }
    const fighters = liveUnits(game, me).filter((u) => { const t = world.rules.unitTypes[u.type]; return t.attackPerStep > 0 && t.movement > 0 && !t.hq; });
    for (const h of f.targets) {
      const there = unitAt(game, h);
      if (there?.side === me) { f.units.push(there.id); continue; }
      const best = [...fighters].sort((a, b) => distance(a.hex, h) - distance(b.hex, h)).slice(0, 2);
      for (const u of best) if (!f.units.includes(u.id)) f.units.push(u.id);
    }
    // Unnumbered arrows from the suggested units to the nearest target.
    for (const id of f.units) {
      const u = game.units.find((x) => x.id === id);
      if (!u || f.targets.some((t) => sameHex(t, u.hex))) continue;
      const tgt = [...f.targets].sort((a, b) => distance(a, u.hex) - distance(b, u.hex))[0];
      if (tgt) f.steps.push({ n: 0, icon: 'aim', label: '', hexes: [tgt], units: [id] });
    }
    f.dim = true;
    return f;
  }
  if (kind === 'advice' || kind === 'step') {
    const { steps } = currentAdvice(world, game, me);
    const pick = kind === 'step' ? steps.filter((s) => s.n === Number(rest)) : steps;
    if (!pick.length) return null;
    for (const s of pick) {
      f.steps.push(s);
      for (const h of s.hexes) if (!f.targets.some((t) => sameHex(t, h))) f.targets.push(h);
      for (const id of s.units) if (!f.units.includes(id)) f.units.push(id);
      if (s.ini) addOrderPreview(world, game, me, s.ini, f, s.hexes[0], s.units[0]);
    }
    f.dim = true;
    return f;
  }
  if (kind === 'order') {
    const [id, at] = rest.split('@');
    const hover = at ? (at.split(',').map(Number) as Hex) : undefined;
    addOrderPreview(world, game, me, id, f, hover, undefined, !hover);
    return f;
  }
  if (kind === 'foe') {
    const foe = game.units.find((u) => u.id === rest && u.onMap);
    if (!foe || !visibleIds(ui).has(foe.id)) return null;
    const r = oddsIfAllJoin(world, game, foe, me);
    if (!r) return null;
    const kn = r.p.known;
    const out = kn ? outcomeOf(r.p.faces[0], foe.steps) : undefined;
    f.odds = { at: foe.hex, label: r.p.columnLabel, faces: r.p.faces, joiners: r.joiners, steady: steadyFor(r.p, game, me).sure,
      ...(kn ? { known: { word: KNOWN_WORD[r.p.faces[0]], tone: out === 'take' ? 'good' : out === 'hurt' ? 'fair' : 'bad', maybe: kn.reserve === 'maybe' } } : {}) };
    f.units = r.joiners;
    return f;
  }
  // Round 11.12: pointing at a hex the selected unit can reach previews the move.
  if (kind === 'mvp') {
    const p = previewFor(ui, rest, () => drawFocus(ui));
    if (!p) return null;
    f.extra = previewSvg(ui, p);
    return f;
  }
  if (kind === 'hqmove') {
    const [id, at] = rest.split('@');
    const hq = game.units.find((u) => u.id === id && u.onMap);
    if (!hq || !at) return null;
    f.extra = hqMoveSvg(ui, hq, at.split(',').map(Number) as Hex);
    return f;
  }
  if (kind === 'cut') {
    // A spot that would cut the enemy's supply (supply-ui.ts): the spot and the enemy units it cuts.
    const [at, ids] = rest.split('|');
    f.units = (ids ?? '').split(',').filter(Boolean);
    f.targets = [at.split(',').map(Number) as Hex, ...f.units.map((id) => game.units.find((u) => u.id === id)?.hex).filter((h): h is Hex => !!h)];
    f.dim = true;
    return f;
  }
  if (kind === 'mv') {
    // A suggested move (tips.ts): the unit glows, an arrow points to the hex.
    const [id, at] = rest.split('@');
    const u = game.units.find((x) => x.id === id && x.onMap);
    if (!u || !at) return null;
    const h = at.split(',').map(Number) as Hex;
    if (sameHex(u.hex, h) || u.movesLeft <= 0) return null;
    f.units = [id];
    f.targets = [h];
    f.steps.push({ n: 0, icon: 'advance', label: '', hexes: [h], units: [id] });
    return f; // no dimming: it stays pinned while you move, so the gold hexes must stay clear
  }
  if (kind === 'units') {
    f.units = rest.split(',').filter(Boolean);
    f.targets = f.units.map((id) => game.units.find((u) => u.id === id)?.hex).filter((h): h is Hex => !!h);
    f.dim = true;
    return f;
  }
  if (kind === 'place') {
    const p = world.scenario.places.find((x) => x.name === rest);
    if (!p?.hex) return null;
    f.targets = [p.hex];
    f.dim = true;
    return f;
  }
  return null;
}

// Where an order would act: its glyph on every hex it can target, gold bridges for a pontoon, the Schwerpunkt
// ring or the fighter-cover circle around the hovered (or suggested) target.
function addOrderPreview(world: World, game: GameState, side: Side, id: string, f: Focus, at?: Hex, unitId?: string, all = false) {
  const ini = world.rules.initiatives.find((i) => i.id === id && i.side === side);
  if (!ini) return;
  const icon = ORDER_ICON[ini.effect] ?? 'star';
  const st = { ...game, side } as GameState;
  const targets = ini.target === 'none' ? [] : initiativeTargets(world, st, ini);
  const unitHex = unitId ? game.units.find((u) => u.id === unitId)?.hex : undefined;
  const focusHex = at ?? unitHex;
  const near = (h: Hex) => !focusHex || distance(h, focusHex) <= 2;
  // A plan or card that makes it free or cheaper in one area: that area, outlined.
  for (const m of game.mods ?? []) if ((m.kind === 'freeOrder' || m.kind === 'orderCost') && m.id === ini.id && m.side === side && m.from <= game.turn && game.turn <= m.to) for (const c of m.at ?? []) f.rings.push({ hex: c, r: m.radius ?? 2, kind: 'focus' });
  if (ini.effect === 'forcedMarch') {
    for (const u of liveUnits(game, side)) if (world.rules.unitTypes[u.type].exploits && u.onMap) f.marks.push({ hex: u.hex, icon });
    return;
  }
  if (ini.effect === 'buildBridge') {
    const pick = focusHex && targets.some((t) => sameHex(t, focusHex)) ? [focusHex] : all ? targets : targets.filter(near).slice(0, 1);
    for (const h of pick) for (const e of pontoonEdges(world, st, h)) if (!f.edges.includes(e)) f.edges.push(e);
    for (const h of (all ? targets : pick)) f.marks.push({ hex: h, icon });
    return;
  }
  if (ini.effect === 'focus') {
    const centre = focusHex ?? (all ? undefined : targets[0]);
    if (centre) f.rings.push({ hex: centre, r: 1, kind: 'focus' });
    if (all) for (const h of targets) f.marks.push({ hex: h, icon: 'pip' });
    return;
  }
  if (ini.effect === 'fighterCover') {
    const centre = focusHex && targets.some((t) => sameHex(t, focusHex)) ? focusHex : targets[0];
    if (centre) f.rings.push({ hex: centre, r: ini.range ?? 3, kind: 'cover' });
    for (const h of targets) f.marks.push({ hex: h, icon });
    return;
  }
  for (const h of (all || !focusHex ? targets : targets.filter(near))) f.marks.push({ hex: h, icon });
}

export const ORDER_ICON: Record<string, string> = {
  airStrike: 'plane', focus: 'star', forcedMarch: 'speed', paratroopers: 'chute', buildBridge: 'bridge', fighterCover: 'shieldPlane',
  digIn: 'dig', rail: 'train', blowBridges: 'boom', evacuate: 'ship', recon: 'eye',
};
// The Allied counterattack is a "focus" order too, but the star means Schwerpunkt only.
export const orderIcon = (ini: Initiative) => (ini.id === 'counter' || (ini.effect === 'focus' && ini.side === 'allied') ? 'counter' : ORDER_ICON[ini.effect] ?? 'star');

// ---------- drawing ----------
export function activeKey(ui: UI): string | null {
  return ui.hlHover ?? ui.hlPin ?? null;
}

export function drawFocus(ui: UI): void {
  const layer = ui.root.querySelector('#hl-layer');
  if (!layer || !ui.world || !ui.game) return;
  const key = activeKey(ui);
  const f = key ? focusFor(ui, key) : null;
  layer.innerHTML = f ? focusSvg(ui, f) : '';
  ui.root.querySelector('.hq-layer')?.classList.toggle('moving', !!key?.startsWith('hqmove:'));
  ui.root.querySelector('svg.map')?.classList.toggle('mv-previewing', !!f && !!key?.startsWith('mvp:'));
  ui.root.querySelectorAll('[data-hl].hl-on').forEach((el) => el.classList.remove('hl-on'));
  if (key) ui.root.querySelectorAll(`[data-hl="${CSS.escape(key)}"]`).forEach((el) => el.classList.add('hl-on'));
  if (ui.hlPin) ui.root.querySelectorAll(`[data-hl="${CSS.escape(ui.hlPin)}"]`).forEach((el) => el.classList.add('hl-pin'));
}

export function focusSvg(ui: UI, f: Focus): string {
  const world = ui.world!, game = ui.game!;
  const g = geo(world);
  const at = (h: Hex) => g.center(h);
  const o: string[] = [];
  const unitHex = (id: string) => game.units.find((u) => u.id === id && u.onMap)?.hex;
  if (f.extra) o.push(f.extra);
  if (f.dim) {
    const holes = [...f.targets, ...f.units.map(unitHex).filter((h): h is Hex => !!h)]
      .map((h) => { const [x, y] = at(h); return `<polygon points="${hexPoints(x, y, g.R * 1.05)}" fill="black"/>`; }).join('');
    o.push(`<defs><mask id="hl-mask"><rect x="-4000" y="-4000" width="20000" height="20000" fill="white"/>${holes}</mask></defs><rect class="hl-dim" x="-4000" y="-4000" width="20000" height="20000" mask="url(#hl-mask)"/>`);
  }
  for (const r of f.rings) {
    const [x, y] = at(r.hex);
    if (r.kind === 'cover') o.push(`<circle class="hl-cover" cx="${x}" cy="${y}" r="${(g.km * (r.r + 0.5)).toFixed(2)}"/>`);
    else {
      // The hex and its neighbours, outlined.
      const hs: Hex[] = [];
      for (let rr = r.hex[1] - r.r; rr <= r.hex[1] + r.r; rr++) for (let cc = r.hex[0] - r.r - 1; cc <= r.hex[0] + r.r + 1; cc++) {
        if (rr >= 0 && cc >= 0 && rr < world.rows && cc < world.cols && distance([cc, rr], r.hex) <= r.r) hs.push([cc, rr]);
      }
      for (const h of hs) { const [hx, hy] = at(h); o.push(`<polygon class="hl-ring" points="${hexPoints(hx, hy, g.R * 0.92)}"/>`); }
    }
  }
  for (const e of f.edges) {
    const [a, b] = e.split('|').map((s) => s.split(',').map(Number) as Hex);
    const [x1, y1] = at(a), [x2, y2] = at(b);
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    o.push(`<g class="hl-edge"><circle cx="${mx}" cy="${my}" r="${(g.R * 0.42).toFixed(2)}"/>${mapGlyph('bridge', mx, my, g.R * 0.55)}</g>`);
  }
  for (const m of f.marks) {
    const [x, y] = at(m.hex);
    o.push(`<g class="hl-mark"><circle cx="${x + g.R * 0.55}" cy="${y - g.R * 0.55}" r="${(g.R * 0.36).toFixed(2)}"/>${mapGlyph(m.icon, x + g.R * 0.55, y - g.R * 0.55, g.R * 0.46)}</g>`);
  }
  for (const h of f.targets) {
    const [x, y] = at(h);
    o.push(`<circle class="hl-target" cx="${x}" cy="${y}" r="${(g.R * 0.95).toFixed(2)}"/><circle class="hl-target-c" cx="${x}" cy="${y}" r="${(g.R * 0.95).toFixed(2)}"/>`);
  }
  for (const id of f.units) {
    const h = unitHex(id);
    if (!h) continue;
    const [x, y] = at(h);
    o.push(`<circle class="hl-glow" cx="${x}" cy="${y}" r="${(g.R * 0.8).toFixed(2)}"/>`);
  }
  // Numbered arrows: from each suggested unit to its step's target, number badge at the target end.
  for (const s of f.steps) {
    const tgt = s.enemy ? unitHex(s.enemy) ?? s.hexes[0] : s.hexes[0];
    if (!tgt) continue;
    const [x2, y2] = at(tgt);
    const from = s.ini && !['buildBridge'].includes(s.ini) ? [] : s.units.map(unitHex).filter((h): h is Hex => !!h && !sameHex(h, tgt));
    for (const h of from) {
      const [x1, y1] = at(h);
      const L = Math.hypot(x2 - x1, y2 - y1) || 1;
      const ex = x2 - ((x2 - x1) / L) * g.R * 0.8, ey = y2 - ((y2 - y1) / L) * g.R * 0.8;
      o.push(`<line class="hl-arrow" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" marker-end="url(#hl-head)"/>`);
    }
    if (!s.n) continue;
    const bx = x2 - g.R * 0.75 + (s.n - 1) * g.R * 0.05, by = y2 + g.R * 0.7 - (s.n - 1) * g.R * 0.62;
    o.push(`<g class="hl-step"><rect x="${(bx - g.R * 0.55).toFixed(2)}" y="${(by - g.R * 0.32).toFixed(2)}" width="${(g.R * 1.1).toFixed(2)}" height="${(g.R * 0.64).toFixed(2)}" rx="${(g.R * 0.32).toFixed(2)}"/><text x="${(bx - g.R * 0.24).toFixed(2)}" y="${(by + g.R * 0.17).toFixed(2)}" style="font-size:${(g.R * 0.46).toFixed(2)}px">${s.n}</text>${mapGlyph(s.icon, bx + g.R * 0.2, by, g.R * 0.4)}</g>`);
  }
  if (f.odds) {
    const [x, y] = at(f.odds.at);
    for (const id of f.odds.joiners) {
      const h = unitHex(id);
      if (!h) continue;
      const [x1, y1] = at(h);
      o.push(`<line class="hl-link" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>`);
    }
    if (f.odds.known) o.push(knownPill(x + g.R * 0.15, y - g.R * 1.0, g.R, f.odds.known));
    else {
      o.push(oddsBadge(x + g.R * 0.15, y - g.R * 1.05, g.R, f.odds.label, f.odds.faces));
      o.push(luckPill(x + g.R * 0.15, y - g.R * 0.32, g.R, f.odds.faces, f.odds.steady));
    }
  }
  if (o.length) o.unshift('<defs><marker id="hl-head" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.4" markerHeight="3.4" orient="auto"><path d="M0 0L10 5L0 10z" fill="#e0a526"/></marker></defs>');
  return o.join('');
}

// Under the odds badge: the likely result and the worst case, in two or three words each.
function luckPill(cx: number, cy: number, R: number, faces: string[], steady = false): string {
  // Steady luck covering this attack: no roll fails, so the worst case is the worst good result.
  const l = luckOf(steady ? faces.filter((x) => x !== 'AL' && x !== 'NE') : faces);
  const text = `${steady ? "can't fail · " : ''}likely ${FACE_WORD[l.likely]}${l.worst !== l.likely ? ` · worst ${FACE_WORD[l.worst]}` : ''}`;
  const w = R * (0.6 + text.length * 0.23), h = R * 0.56;
  return `<g class="luck-pill ${l.worst === 'AL' ? 'risk' : ''}${steady ? ' steady' : ''}"><rect x="${(cx - w / 2).toFixed(2)}" y="${(cy - h / 2).toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="${(h / 2).toFixed(2)}"/><text x="${cx.toFixed(2)}" y="${(cy + R * 0.12).toFixed(2)}" style="font-size:${(R * 0.36).toFixed(2)}px">${text}</text></g>`;
}

// Known results: the one result over the target, with a "?" when a hidden reserve could change it.
function knownPill(cx: number, cy: number, R: number, k: { word: string; tone: string; maybe: boolean }): string {
  const text = `${k.word}${k.maybe ? ' ?' : ''}`;
  const w = R * (0.7 + text.length * 0.27), h = R * 0.74;
  return `<g class="known-pill ${k.tone}"><rect x="${(cx - w / 2).toFixed(2)}" y="${(cy - h / 2).toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="${(h / 2).toFixed(2)}"/><text x="${cx.toFixed(2)}" y="${(cy + R * 0.15).toFixed(2)}" style="font-size:${(R * 0.42).toFixed(2)}px">${text}</text>${k.maybe ? '<title>A hidden reserve could make it worse</title>' : ''}</g>`;
}

// A dark pill with a six-slice die ring (filled = a good roll, empty = nothing, thin red = you lose strength).
export function oddsBadge(cx: number, cy: number, R: number, label: string, faces: string[]): string {
  const r = R * 0.34, w = R * (0.9 + label.length * 0.26), h = R * 0.84;
  const ringX = cx - w / 2 + h / 2;
  const slices = faces.map((res, i) => {
    const a0 = (-90 + i * 60 + 3) * Math.PI / 180, a1 = (-90 + (i + 1) * 60 - 3) * Math.PI / 180;
    const good = res !== 'AL' && res !== 'NE', loss = res === 'AL';
    const rr = loss ? r * 0.72 : r;
    const p = (a: number, rad: number) => `${(ringX + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`;
    return `<path class="slice ${good ? 'good' : loss ? 'loss' : 'none'}" d="M${p(a0, rr)} A${rr.toFixed(2)},${rr.toFixed(2)} 0 0 1 ${p(a1, rr)}"/>`;
  }).join('');
  return `<g class="odds-badge"><rect x="${(cx - w / 2).toFixed(2)}" y="${(cy - h / 2).toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="${(h / 2).toFixed(2)}"/>${slices}<text x="${(ringX + h * 0.55).toFixed(2)}" y="${(cy + R * 0.16).toFixed(2)}" style="font-size:${(R * 0.46).toFixed(2)}px">${label}</text></g>`;
}
