// Medals and challenges (fan features, batch 2). Judged when a battle against the computer ends, from what the
// game already records (the log, owners, losses, pockets, how you fought); kept on this device. Each battle has a
// few general medals and a handful of what-if challenges for each side, shown with their conditions so the
// player can aim for them.
import { score } from '../engine/game';
import { hexKey } from '../engine/hex';
import type { GameState, Side } from '../engine/types';
import type { World } from '../engine/world';
import { type UI, dateOf, viewer } from './core';
import { ic } from './glyphs';
import { retries } from './turns';
import { firstTaken } from './verdict';

export const MEDALS_KEY = 'ww2-medals-v1';
export type Tier = 'bronze' | 'silver' | 'gold';

export interface Ctx {
  world: World; game: GameState; side: Side; won: boolean; decisive: boolean;
  first: Map<string, number>; // turn Germany first took each place
  held: (place: string) => boolean; // in the player's hands at the end
  wentBack: number;
}
export interface Medal {
  id: string; name: string; text: string; icon: string; tier: Tier;
  side: Side; scenario?: string; // no scenario: every battle
  test: (c: Ctx) => boolean;
  // A dated challenge on the map (clock.ts): take the places by the end of turn `by`, or (keep) don't lose them by then.
  clock?: { places: string[]; by: number; keep?: boolean };
}

const owner = (c: Ctx, place: string): Side | undefined => {
  const p = c.world.scenario.places.find((x) => x.name === place);
  return p?.hex ? c.game.owners[hexKey(p.hex)] : undefined;
};
const tookBy = (c: Ctx, place: string, turn: number) => (c.first.get(place) ?? 99) <= turn;
const date = (c: Ctx | null, w: World | null, t: number) => dateOf((c?.world ?? w)!, t);

// Conditions are written with the turn's date where it matters, so the text reads like the battle's own calendar.
export function medalsFor(world: World): Medal[] {
  const id = world.scenario.id, d = (t: number) => date(null, world, t);
  const general: Medal[] = (['german', 'allied'] as Side[]).flatMap((s): Medal[] => [
    { id: `win-${s}`, name: 'Victory', text: 'Win the battle.', icon: 'flag', tier: 'bronze', side: s, test: (c) => c.won },
    { id: `decisive-${s}`, name: 'Decisive victory', text: 'Win it decisively.', icon: 'star', tier: 'silver', side: s, test: (c) => c.decisive },
    { id: `hard-${s}`, name: 'Against the odds', text: 'Win on Hard.', icon: 'shield', tier: 'gold', side: s, test: (c) => c.won && c.game.ai?.difficulty === 'hard' },
    { id: `nob-${s}`, name: 'No second chances', text: 'Win without going back a turn.', icon: 'check', tier: 'silver', side: s, test: (c) => c.won && c.wentBack === 0 },
  ]);
  const ger: Medal[] = [
    { id: 'pocket', name: 'Encircled', text: 'Make an Allied unit surrender in a pocket.', icon: 'cut', tier: 'silver', side: 'german', test: (c) => (c.game.pocketed?.allied ?? 0) >= 1 },
    { id: 'light-g', name: 'Light losses', text: 'Win having lost less than half as many steps as the Allies.', icon: 'tank', tier: 'silver', side: 'german', test: (c) => c.won && c.game.stepsLost.german * 2 < c.game.stepsLost.allied },
  ];
  const all: Medal[] = [
    { id: 'light-a', name: 'Fighting retreat', text: 'Lose fewer steps than Germany.', icon: 'infantry', tier: 'silver', side: 'allied', test: (c) => c.game.stepsLost.allied < c.game.stepsLost.german },
    { id: 'retake', name: 'Counterblow', text: 'Take back a city Germany had taken.', icon: 'sword', tier: 'bronze', side: 'allied', test: (c) => c.game.log.some((l) => l.text.startsWith(`${c.world.scenario.sides.allied.name} retake`)) },
  ];
  const quick: Medal[] = id !== 'sedan-1940' ? [] : [
    { id: 'q-meuse', name: 'Over the Meuse', text: `Take Sedan on the first turn (${d(1)}).`, icon: 'bridge', tier: 'bronze', side: 'german', scenario: id, test: (c) => tookBy(c, 'Sedan', 1), clock: { places: ['Sedan'], by: 1 } },
    { id: 'q-race', name: 'Race to Montcornet', text: `Take Montcornet by ${d(2)}.`, icon: 'speed', tier: 'silver', side: 'german', scenario: id, test: (c) => tookBy(c, 'Montcornet', 2), clock: { places: ['Montcornet'], by: 2 } },
    { id: 'q-reims', name: 'Beyond 1940', text: 'Take Reims, which held out in 1940.', icon: 'advance', tier: 'gold', side: 'german', scenario: id, test: (c) => owner(c, 'Reims') === 'german' },
    { id: 'q-stonne', name: 'Stonne holds', text: 'Hold Stonne to the end.', icon: 'fort', tier: 'silver', side: 'allied', scenario: id, test: (c) => c.held('Stonne') },
    { id: 'q-line', name: 'The Meuse line', text: `Keep Sedan until ${d(3)}.`, icon: 'wall', tier: 'silver', side: 'allied', scenario: id, test: (c) => !tookBy(c, 'Sedan', 2), clock: { places: ['Sedan'], by: 2, keep: true } },
    { id: 'q-laon', name: 'Laon stands', text: 'Hold Laon to the end.', icon: 'shield', tier: 'bronze', side: 'allied', scenario: id, test: (c) => c.held('Laon') },
  ];
  const camp: Medal[] = id !== 'france-1940' ? [] : [
    { id: 'c-low', name: 'Low Countries', text: `Take Rotterdam, The Hague and Amsterdam by ${d(2)}.`, icon: 'chute', tier: 'bronze', side: 'german', scenario: id, test: (c) => ['Rotterdam', 'The Hague', 'Amsterdam'].every((p) => tookBy(c, p, 2)), clock: { places: ['Rotterdam', 'The Hague', 'Amsterdam'], by: 2 } },
    { id: 'c-sickle', name: 'Sickle cut', text: `Reach the sea at Abbeville by ${d(3)}, sooner than in 1940.`, icon: 'speed', tier: 'silver', side: 'german', scenario: id, test: (c) => tookBy(c, 'Abbeville', 3), clock: { places: ['Abbeville'], by: 3 } },
    { id: 'c-dunkirk', name: 'No escape', text: 'Take Dunkirk.', icon: 'ship', tier: 'silver', side: 'german', scenario: id, test: (c) => c.first.has('Dunkirk') },
    { id: 'c-paris', name: 'Paris in May', text: `Take Paris by ${d(8)}.`, icon: 'star', tier: 'gold', side: 'german', scenario: id, test: (c) => tookBy(c, 'Paris', 8), clock: { places: ['Paris'], by: 8 } },
    { id: 'c-dyle', name: 'Hold the Dyle', text: `Keep Brussels until ${d(5)}.`, icon: 'wall', tier: 'bronze', side: 'allied', scenario: id, test: (c) => !tookBy(c, 'Brussels', 4), clock: { places: ['Brussels'], by: 4, keep: true } },
    { id: 'c-belgium', name: 'Belgium fights on', text: 'Keep Belgium in the war to the end.', icon: 'shield', tier: 'silver', side: 'allied', scenario: id, test: (c) => !(c.game.surrendered ?? []).includes('be') },
    { id: 'c-dhold', name: 'Dunkirk holds', text: 'Hold Dunkirk to the end.', icon: 'ship', tier: 'silver', side: 'allied', scenario: id, test: (c) => c.held('Dunkirk') },
    { id: 'c-pstand', name: 'Paris stands', text: 'Hold Paris to the end.', icon: 'fort', tier: 'gold', side: 'allied', scenario: id, test: (c) => c.held('Paris') },
  ];
  return [...general, ...ger, ...all, ...quick, ...camp];
}

export function ctxOf(world: World, game: GameState): Ctx | null {
  if (!game.ai || !game.gameOver) return null; // medals are for battles against the computer
  const side = viewer(game);
  const S = world.scenario.scoring as World['scenario']['scoring'] & { germanDecisiveAt?: number; alliedDecisiveAt?: number };
  const total = score(world, game).total;
  const gWon = !!game.armistice || total >= S.germanVictoryAt, aWon = !game.armistice && total <= S.alliedVictoryAt;
  const won = side === 'german' ? gWon : aWon;
  const decisive = side === 'german' ? !!game.armistice || total >= (S.germanDecisiveAt ?? Infinity) : aWon && total <= (S.alliedDecisiveAt ?? -Infinity);
  const first = firstTaken(world, game);
  const held = (place: string) => owner({ world, game } as Ctx, place) === side;
  return { world, game, side, won, decisive, first, held, wentBack: retries() };
}

// ---------- the cabinet on this device ----------

type Store = Record<string, { at: string; scenario: string; difficulty?: string }>;
export function loadMedals(): Store {
  try { const s = JSON.parse(localStorage.getItem(MEDALS_KEY) ?? '{}'); return s && typeof s === 'object' ? s : {}; } catch { return {}; }
}
// Keyed by battle: general medals count once per battle and side, so "Victory" at Sedan and in France are two.
export const storeKey = (m: Medal, scenario: string) => (m.scenario ? m.id : `${scenario}:${m.id}`);

let judged: { key: string; earned: string[]; fresh: string[] } | null = null;
// The medals this battle earned, and which of them are new. Saved the first time the end screen asks.
export function judge(world: World, game: GameState): { earned: Medal[]; fresh: Set<string>; open: Medal[] } | null {
  const c = ctxOf(world, game);
  if (!c) return null;
  const mine = medalsFor(world).filter((m) => m.side === c.side);
  const key = `${world.scenario.id}|${game.rngSeed}|${game.turn}|${c.side}|${score(world, game).total}`;
  if (judged?.key !== key) {
    const earned = mine.filter((m) => { try { return m.test(c); } catch { return false; } }).map((m) => m.id);
    const store = loadMedals();
    const fresh = earned.filter((id) => !store[storeKey(mine.find((m) => m.id === id)!, world.scenario.id)]);
    const at = new Date().toISOString().slice(0, 10);
    for (const id of fresh) store[storeKey(mine.find((m) => m.id === id)!, world.scenario.id)] = { at, scenario: world.scenario.id, difficulty: game.ai?.difficulty };
    try { localStorage.setItem(MEDALS_KEY, JSON.stringify(store)); } catch { /* blocked */ }
    judged = { key, earned, fresh };
  }
  const store = loadMedals();
  const earned = mine.filter((m) => judged!.earned.includes(m.id));
  const open = mine.filter((m) => !judged!.earned.includes(m.id) && !store[storeKey(m, world.scenario.id)]);
  return { earned, fresh: new Set(judged.fresh), open };
}

// ---------- drawing ----------

const RIBBON: Record<Side, [string, string, string]> = { german: ['#2b2f2a', '#8a9688', '#2b2f2a'], allied: ['#1f3d8a', '#f2efe6', '#b5332e'] };

export function medalSvg(m: Medal, on: boolean, size = 44): string {
  const [a, b, c2] = RIBBON[m.side];
  const ribbon = on ? `<path d="M10 2h7l3 16h-7z" fill="${a}"/><path d="M17 2h10l-2 16h-6z" fill="${b}"/><path d="M27 2h7l-3 16h-7z" fill="${c2}"/>` : '<path d="M10 2h24l-3 16H13z" fill="#3a4553"/>';
  return `<svg class="medal-svg ${on ? m.tier : 'off'}" viewBox="0 0 44 50" width="${size}" height="${Math.round(size * 50 / 44)}" aria-hidden="true">${ribbon}
    <circle class="md-disc" cx="22" cy="31" r="15"/><circle class="md-rim" cx="22" cy="31" r="12"/></svg><span class="md-ic">${ic(m.icon, Math.round(size * 0.36))}</span>`;
}

function medalChip(m: Medal, on: boolean, fresh = false): string {
  return `<div class="medal${on ? '' : ' off'}${fresh ? ' fresh' : ''}" title="${m.name}: ${m.text}"><div class="md-art">${medalSvg(m, on)}</div>
    <div class="md-txt"><div class="md-name"><b>${m.name}</b>${fresh ? '<span class="md-new">New</span>' : ''}</div><span>${m.text}</span></div></div>`;
}

// End screen: what this battle earned, and what is still open for this side here.
export function renderMedalsEnd(ui: UI): string {
  const j = judge(ui.world!, ui.game!);
  if (!j) return '';
  const { earned, fresh, open } = j;
  if (!earned.length && !open.length) return '';
  return `<div class="medals-end" data-panel="medals" data-budget="120">
    <div class="card-h">${ic('star', 14)} Medals${earned.length ? ` · ${earned.length} this battle` : ''}<button class="link" data-action="cabinet">All medals ▸</button></div>
    ${earned.length ? `<div class="medal-row">${earned.map((m) => medalChip(m, true, fresh.has(m.id))).join('')}</div>` : '<p class="small muted">None this time.</p>'}
    ${open.length ? `<details class="md-open"><summary>Still to earn here: ${open.length}</summary><div class="medal-row">${open.map((m) => medalChip(m, false)).join('')}</div></details>` : ''}
  </div>`;
}

// The cabinet: every medal of every battle, earned or not, from the Menu.
export function renderCabinet(battles: { id: string; name: string; make: () => World }[]): string {
  const store = loadMedals();
  let got = 0, all = 0;
  const parts = battles.map((b) => {
    const w = b.make();
    const sides = (['german', 'allied'] as Side[]).map((s) => {
      const list = medalsFor(w).filter((m) => m.side === s);
      const rows = list.map((m) => { const on = !!store[storeKey(m, w.scenario.id)]; got += on ? 1 : 0; all++; return medalChip(m, on); }).join('');
      return `<div class="cab-side"><div class="cab-h ${s}">${w.scenario.sides[s].name}</div><div class="medal-row">${rows}</div></div>`;
    }).join('');
    return `<section class="cab-battle"><h3>${b.name}</h3>${sides}</section>`;
  }).join('');
  return `<div class="overlay cab-ov"><div class="dialog wide cabinet">
    <div class="cab-top"><h2>${ic('star', 18)} Medals <span class="muted">${got} of ${all}</span></h2><button class="ghost" data-action="close-cabinet" aria-label="Close">✕</button></div>
    <p class="small muted">Won in battles against the computer, and kept on this device. Each one shows what earns it.</p>
    ${parts}
  </div></div>`;
}

export function medalCount(battles: { make: () => World }[]): { got: number; all: number } {
  const store = loadMedals();
  let got = 0, all = 0;
  for (const b of battles) { const w = b.make(); for (const m of medalsFor(w)) { all++; if (store[storeKey(m, w.scenario.id)]) got++; } }
  return { got, all };
}
