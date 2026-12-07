// The battles the winning-move finder can study, built the same way the screens build them (src/ui/scenarios.ts).
// Guided battles are left out: their enemy turns are written, not played.
import mapJson from '../data/france-1940-map.json';
import rulesJson from '../data/rules.json';
import campaignJson from '../data/france-1940.json';
import quickJson from '../data/sedan-1940.json';
import type { MapData, Rules, Scenario } from '../engine/types';
import { type World, makeWorld } from '../engine/world';

const SCENARIOS: Record<string, unknown> = { 'sedan-1940': quickJson, 'france-1940': campaignJson };

export function studyWorld(scenarioId: string): World | undefined {
  const scn = SCENARIOS[scenarioId];
  return scn ? makeWorld(rulesJson as unknown as Rules, scn as Scenario, mapJson as unknown as MapData) : undefined;
}
