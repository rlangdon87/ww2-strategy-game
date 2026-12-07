// The auto-resolve tables built by computer-played battles (tools/v2/battle-table.ts on GitHub Actions) and a
// ready resolver for them. Instant, so campaigns and their sims can use it. Rebuild a table when the battle engine,
// its rules or the theatre's battle scenario change: the v2 sims warn when a table's built-from hashes no longer match.
import franceOutcomes from '../data/battle-outcomes-france.json';
import type { BattleResolver } from '../season';
import { battleTemplates } from './battles';
import { tableBattles, type OutcomeTable, type TableResolverOptions, type TemplateLookup } from './tables';

export const outcomeTables: Record<string, OutcomeTable> = {
  'france-1940': franceOutcomes as unknown as OutcomeTable,
};

export const templatesFor: TemplateLookup = (th) => {
  const t = battleTemplates[th.battle];
  if (!t) throw new Error(`No battle template "${th.battle}" for theatre ${th.id}`);
  return t;
};

/** A `world.battle` resolver that auto-resolves every theatre Major from the outcome tables. */
export function autoResolve(opts: TableResolverOptions = {}): BattleResolver {
  return tableBattles(outcomeTables, templatesFor, opts);
}
