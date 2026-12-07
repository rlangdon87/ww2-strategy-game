/// <reference types="vite/client" />
import mapJson from '../data/france-1940-map.json';
import rulesJson from '../data/rules.json';
import campaignJson from '../data/france-1940.json';
import quickJson from '../data/sedan-1940.json';
import type { MapData, Rules, Scenario } from '../engine/types';
import { type World, makeWorld } from '../engine/world';
import { newGame } from '../engine/game';

export interface ScenarioEntry {
  id: string;
  title: string;
  blurb: string;
  length: string;
  zoom: number;
  hidden?: boolean; // not in the battle picker (the guided first battle starts from "New here?")
  make: () => World;
}

// The guided first battle's data comes from the tutorial thread. It is loaded only if the file is there,
// so this list works before and after that data lands.
const guidedFiles = import.meta.glob('../data/first-battle-1940.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const firstJson = Object.values(guidedFiles)[0];
export const GUIDED_ID = 'first-battle-1940';
// The second guided battle, played as the Allies (history thread's data, 2026-12-07).
const alliedFiles = import.meta.glob('../data/guided-gembloux-1940.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const alliedJson = Object.values(alliedFiles)[0];
export const GUIDED_ALLIES_ID = 'guided-gembloux-1940';
export const hasGuidedAllies = (): boolean => !!alliedJson;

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
    blurb: 'The whole campaign from Holland to the Maginot Line, 10 May to 23 June 1940.',
    length: '15 turns · about 1 to 2 hours',
    zoom: 3.4,
    make: () => makeWorld(rules, campaignJson as unknown as Scenario, map),
  },
  ...(firstJson ? [{
    id: GUIDED_ID,
    title: 'Guided first battle',
    blurb: 'A coach walks you through two days at Sedan.',
    length: '2 turns · about 5 minutes',
    zoom: 7,
    hidden: true,
    make: () => makeWorld(rules, firstJson as Scenario, map),
  }] : []),
  ...(alliedJson ? [{
    id: GUIDED_ALLIES_ID,
    title: 'Guided battle: the Allies',
    blurb: 'Hold Gembloux and the Dyle, 14-15 May 1940.',
    length: '2 turns · about 5 minutes',
    zoom: 7,
    hidden: true,
    make: () => makeWorld(rules, alliedJson as Scenario, map),
  }] : []),
];

// The guided first battle can be played: its data is in this build, and the engine sets it up as written
// (bridges that start blown, the scripted French turn). Until the engine reads those fields, "New here?"
// keeps the older coach on the quick battle, so a newcomer never meets a beat that can't be done.
let guidedReady: boolean | null = null;
export function hasGuided(): boolean {
  if (guidedReady !== null) return guidedReady;
  const entry = SCENARIOS.find((s) => s.id === GUIDED_ID);
  guidedReady = false;
  if (entry) {
    try {
      const w = entry.make();
      const blown = (w.scenario as { bridgesBlown?: string[] }).bridgesBlown ?? [];
      guidedReady = newGame(w, 1, { side: 'allied', difficulty: 'easy' }).bridgesBlown.length >= blown.length;
    } catch { guidedReady = false; }
  }
  return guidedReady;
}

// A battle's scenario data without building its world (start-screen options: commanders, what-ifs).
const DATA: Record<string, Scenario> = { 'sedan-1940': quickJson as unknown as Scenario, 'france-1940': campaignJson as unknown as Scenario, ...(firstJson ? { [GUIDED_ID]: firstJson as Scenario } : {}), ...(alliedJson ? { [GUIDED_ALLIES_ID]: alliedJson as Scenario } : {}) };
export const scenarioData = (id: string): Scenario | undefined => DATA[id];
