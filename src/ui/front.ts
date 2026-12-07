// Front view (commander play groundwork, round 11.20): the map shows armies instead of corps. Each army of the
// scenario's formations (history lane: scenario.formations, unit.army) becomes one chunky token at the middle of its
// units, with a strength bar for yours; the corps stay on the map, faded, under it. Enemy armies show only when you
// can see one of their units, and without strength (you don't know it). A token is one tap from its corps: clicking
// it goes back to the corps view, centred on that army. Off by default until commander play is the way to play
// (the flag button by the zoom buttons turns it on); only battles with formations have it.
import type { GameState, Side, Unit } from '../engine/types';
import { type World, liveUnits } from '../engine/world';
import { type UI, geo, viewer, visibleIds } from './core';

export const FRONT_KEY = 'ww2-front';
export const frontPref = (): boolean => { try { return localStorage.getItem(FRONT_KEY) === 'on'; } catch { return false; } };
export const setFrontPref = (on: boolean): void => { try { localStorage.setItem(FRONT_KEY, on ? 'on' : 'off'); } catch { /* private mode */ } };
export const frontAvailable = (world: World | null | undefined): boolean => !!world?.scenario.formations?.length;
export const frontOn = (ui: UI): boolean => frontAvailable(ui.world) && !!ui.game && (ui.front ??= frontPref());

export interface ArmyToken {
  id: string;
  side: Side;
  mine: boolean;
  name: string;
  title: string;
  tanks: boolean; // mostly tanks and motorised: drawn with a tank glyph, else infantry
  strength: number; // 0..1, own armies only
  units: string[];
  x: number; y: number; w: number; h: number; // centre, size (map units)
}

// The name on the token: short, the way a staff map writes it ("Kleist's tanks", "French 9th", "BEF").
export function tokenName(name: string, side: Side, mine: boolean): string {
  const pz = name.match(/^Panzergruppe (\w+)/);
  if (pz) return `${pz[1]}'s tanks`;
  if (/British Expeditionary Force/.test(name)) return 'BEF';
  if (/^Dutch Field Army/.test(name)) return 'Dutch Army';
  const num = name.match(/^(\d+(?:st|nd|rd|th)) Army$/);
  if (num && !mine) return `${side === 'german' ? 'German' : 'French'} ${num[1]}`;
  return name;
}

const armyOf = (world: World) => {
  const m = new Map<string, string>();
  for (const su of world.scenario.units) if (su.army) m.set(su.id, su.army);
  return m;
};

export function armyTokens(world: World, game: GameState, me: Side, seen: Set<string>, zoom: number): ArmyToken[] {
  const forms = world.scenario.formations ?? [];
  if (!forms.length) return [];
  const g = geo(world);
  const of = armyOf(world);
  const byArmy = new Map<string, Unit[]>();
  for (const u of liveUnits(game)) {
    const a = of.get(u.id);
    if (!a || world.rules.unitTypes[u.type]?.hq) continue; // headquarters keep their own marker
    if (u.side !== me && !seen.has(u.id)) continue;
    byArmy.set(a, [...(byArmy.get(a) ?? []), u]);
  }
  const fs = Math.max(2.6, 12 / zoom);
  const out: ArmyToken[] = [];
  for (const f of forms) {
    const us = byArmy.get(f.id);
    if (!us?.length) continue;
    const mine = f.side === me;
    const pts = us.map((u) => g.center(u.hex));
    const x = pts.reduce((s, p) => s + p[0], 0) / pts.length, y = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const types = us.map((u) => world.rules.unitTypes[u.type]);
    const tanks = types.filter((t) => t.exploits).length * 2 >= types.length;
    const steps = us.reduce((s, u) => s + u.steps, 0), max = types.reduce((s, t) => s + t.maxSteps, 0);
    const name = tokenName(f.name, f.side, mine);
    const w = fs * (2.4 + name.length * 0.6) + fs * 0.6, h = mine ? fs * 2.3 : fs * 1.75;
    const title = `${f.plainName || f.name}${f.commander ? ` · ${f.commander}` : ''}${f.trait && mine ? ` · ${f.trait}` : ''}\n${us.length} corps${mine ? `, strength ${steps} of ${max}` : ' seen'}: ${us.map((u) => u.name).join(', ')}\nClick to see its corps.`;
    out.push({ id: f.id, side: f.side, mine, name, title, tanks, strength: max ? steps / max : 0, units: us.map((u) => u.id), x, y, w, h });
  }
  // Keep tokens apart: the later one steps down (or up) until it overlaps nothing.
  const placed: ArmyToken[] = [];
  const hit = (a: ArmyToken, b: ArmyToken) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + fs * 0.3 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + fs * 0.3;
  for (const t of out.sort((a, b) => a.y - b.y)) {
    const y0 = t.y;
    for (let k = 1; k < 12 && placed.some((p) => hit(p, t)); k++) t.y = y0 + Math.ceil(k / 2) * (t.h + fs * 0.4) * (k % 2 ? 1 : -1);
    placed.push(t);
  }
  return placed;
}

const f2 = (n: number) => n.toFixed(2);

// Glyphs: two dots for infantry, a hull for tanks, as on the commander mockups.
function glyph(t: ArmyToken, x: number, y: number, s: number): string {
  if (t.tanks) return `<path class="at-ico" d="M${f2(x - s * 0.52)} ${f2(y - s * 0.28)}h${f2(s * 1.2)}l${f2(-s * 0.16)} ${f2(s * 0.56)}h${f2(-s * 1.2)}z"/>`;
  return `<circle class="at-ico" cx="${f2(x - s * 0.32)}" cy="${f2(y)}" r="${f2(s * 0.27)}"/><circle class="at-ico" cx="${f2(x + s * 0.32)}" cy="${f2(y)}" r="${f2(s * 0.27)}"/>`;
}

export function renderFrontLayer(ui: UI): string {
  if (!frontOn(ui) || ui.film) return ''; // the enemy-turn film plays corps by corps
  const world = ui.world!, game = ui.game!;
  const toks = armyTokens(world, game, viewer(game), visibleIds(ui), ui.zoom);
  const fs = Math.max(2.6, 12 / ui.zoom);
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<g class="front-layer">${toks.map((t) => {
    const x0 = t.x - t.w / 2, y0 = t.y - t.h / 2, r = fs * 0.45;
    const ty = t.mine ? y0 + fs * 1.3 : y0 + fs * 1.22;
    const tone = t.strength >= 0.6 ? 'ok' : t.strength >= 0.3 ? 'low' : 'weak';
    const bar = t.mine ? `<rect class="at-bar" x="${f2(x0 + fs * 0.5)}" y="${f2(y0 + t.h - fs * 0.62)}" width="${f2(t.w - fs)}" height="${f2(fs * 0.26)}" rx="${f2(fs * 0.13)}"/><rect class="at-fill ${tone}" x="${f2(x0 + fs * 0.5)}" y="${f2(y0 + t.h - fs * 0.62)}" width="${f2((t.w - fs) * Math.max(0.04, t.strength))}" height="${f2(fs * 0.26)}" rx="${f2(fs * 0.13)}"/>` : '';
    return `<g class="army-token ${t.mine ? 'mine' : 'foe'} ${t.side}" data-action="front-army" data-army="${t.id}"><rect class="at-body" x="${f2(x0)}" y="${f2(y0)}" width="${f2(t.w)}" height="${f2(t.h)}" rx="${f2(r)}" style="stroke-width:${f2(fs * 0.14)}px"/>${glyph(t, x0 + fs * 1.15, ty - fs * 0.34, fs)}<text class="at-name" x="${f2(x0 + fs * 2.1)}" y="${f2(ty)}" style="font-size:${f2(fs)}px">${esc(t.name)}</text>${bar}<title>${esc(t.title)}</title></g>`;
  }).join('')}</g>`;
}

// Clicking a token: back to the corps, centred on the army (its unit nearest the token).
export function openArmy(ui: UI, id: string): void {
  const world = ui.world, game = ui.game;
  if (!world || !game) return;
  const t = armyTokens(world, game, viewer(game), visibleIds(ui), ui.zoom).find((x) => x.id === id);
  ui.front = false;
  setFrontPref(false);
  if (!t) return;
  const g = geo(world);
  const us = t.units.map((uid) => game.units.find((u) => u.id === uid)!).filter(Boolean);
  const near = us.reduce((b, u) => { const [x, y] = g.center(u.hex); const d = Math.hypot(x - t.x, y - t.y); return d < b.d ? { u, d } : b; }, { u: us[0], d: Infinity }).u;
  if (near) ui.centerOn = [...near.hex] as [number, number];
}
