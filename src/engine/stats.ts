import type { GameState, UnitStats } from './types';

// A unit's service record (state.unitStats), created empty on first use.
export function unitStat(state: GameState, id: string): UnitStats {
  const all = (state.unitStats ??= {});
  return (all[id] ??= { attacks: 0, wins: 0, stepsDealt: 0, stepsLost: 0, cities: [], crossings: 0 });
}
