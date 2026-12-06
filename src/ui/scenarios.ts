import mapJson from '../data/france-1940-map.json';
import rulesJson from '../data/rules.json';
import campaignJson from '../data/france-1940.json';
import quickJson from '../data/sedan-1940.json';
import type { MapData, Rules, Scenario } from '../engine/types';
import { type World, makeWorld } from '../engine/world';

export interface ScenarioEntry {
  id: string;
  title: string;
  blurb: string;
  length: string;
  zoom: number;
  make: () => World;
}

const rules = rulesJson as unknown as Rules;
const map = mapJson as unknown as MapData;

export const SCENARIOS: ScenarioEntry[] = [
  {
    id: 'sedan-1940',
    title: 'Quick battle: Sedan',
    blurb: 'The panzers reach the Meuse. Cross it, or stop them. A good first game.',
    length: '5 turns · about 20 minutes',
    zoom: 5,
    make: () => makeWorld(rules, quickJson as unknown as Scenario, map),
  },
  {
    id: 'france-1940',
    title: 'The Battle of France',
    blurb: 'The whole campaign from Holland to the Maginot Line, 10 May to 21 June 1940.',
    length: '15 turns · about 1 to 2 hours',
    zoom: 3.4,
    make: () => makeWorld(rules, campaignJson as unknown as Scenario, map),
  },
];
