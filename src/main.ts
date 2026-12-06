import './ui/style.css';
import rulesJson from './data/rules.json';
import scenarioJson from './data/test-scenario.json';
import type { Rules, Scenario } from './engine/types';
import { makeWorld } from './engine/world';
import { startApp } from './ui/app';

const world = makeWorld(rulesJson as unknown as Rules, scenarioJson as unknown as Scenario);
startApp(document.getElementById('app')!, world);
