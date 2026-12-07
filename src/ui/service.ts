// Unit service records (fan feature S4): one line on the unit plate, and the battle's best unit on the end screen.
// The engine keeps the numbers in state.unitStats (attacks, wins, enemy steps dealt, steps lost, places taken,
// rivers crossed); older saves have none, so everything here is hidden until there is something to say.
import type { GameState, Side, Unit, UnitStats } from '../engine/types';
import { typeIcon } from './combat-ui';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function statsOf(game: GameState, id: string): UnitStats | null {
  const s = game.unitStats?.[id];
  return s && (s.attacks || s.cities.length || s.crossings) ? s : null;
}

// "3 attacks, 2 won · took Sedan · crossed 2 rivers". Empty when the unit has done none of it yet.
export function serviceText(s: UnitStats | null): string {
  if (!s) return '';
  const parts: string[] = [];
  if (s.attacks) parts.push(`${plural(s.attacks, 'attack')}, ${s.wins} won`);
  if (s.cities.length) parts.push(`took ${s.cities.length > 2 ? `${s.cities.slice(0, 2).join(', ')} +${s.cities.length - 2}` : s.cities.join(' and ')}`);
  if (s.crossings) parts.push(`crossed ${plural(s.crossings, 'river')}`);
  return parts.join(' · ');
}

// The plate's line, only for the viewer's own units (an enemy's record would give away what fog hides).
export function serviceLine(game: GameState, u: Unit, viewer: Side): string {
  if (u.side !== viewer) return '';
  const t = serviceText(statsOf(game, u.id));
  return t ? `<div class="uc-service" title="This unit's service record in this battle">Service: ${t}</div>` : '';
}

// The battle's best unit on a side: most enemy steps its attacks cost, plus 2 for each place it took; ties go to
// the one that lost fewer steps. Null when no unit of that side scored at all.
export function bestUnit(game: GameState, side: Side): { unit: Unit; stats: UnitStats; merit: number } | null {
  let best: { unit: Unit; stats: UnitStats; merit: number } | null = null;
  for (const unit of game.units) {
    if (unit.side !== side) continue;
    const stats = game.unitStats?.[unit.id];
    if (!stats) continue;
    const merit = stats.stepsDealt + 2 * stats.cities.length;
    if (merit <= 0) continue;
    if (!best || merit > best.merit || (merit === best.merit && stats.stepsLost < best.stats.stepsLost)) best = { unit, stats, merit };
  }
  return best;
}

export function renderBestUnit(game: GameState, side: Side, label = 'Best unit'): string {
  const b = bestUnit(game, side);
  if (!b) return '';
  const { unit, stats } = b;
  const bits = [
    stats.stepsDealt ? `cost the enemy ${plural(stats.stepsDealt, 'step')}` : '',
    stats.attacks ? `${plural(stats.attacks, 'attack')}, ${stats.wins} won` : '',
    stats.cities.length ? `took ${stats.cities.join(', ')}` : '',
    stats.crossings ? `crossed ${plural(stats.crossings, 'river')}` : '',
  ].filter(Boolean).join(' · ');
  const fate = !unit.onMap ? ' <span class="chip down">lost</span>' : '';
  return `<div class="best-unit" data-panel="best-unit" data-budget="24"><span class="bu-medal" aria-hidden="true">★</span>${typeIcon(unit.type, 18)}<div><div class="bu-h">${label}: <b>${unit.name}</b>${fate}</div><div class="small muted">${bits}${stats.stepsLost ? ` · lost ${plural(stats.stepsLost, 'step')}` : ''}</div></div></div>`;
}
