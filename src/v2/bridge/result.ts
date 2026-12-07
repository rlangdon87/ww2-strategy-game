// From the battle back to the Europe map: reads a finished zoom-in battle and says what it means for the campaign.
// Design: https://claude.ai/artifact/F9nW9hVD3u6QqL1NSzqSe9 ("From the battle back to the map").
import { controlAt, score } from '../../engine/game';
import { hexKey } from '../../engine/hex';
import type { GameState as BattleState, Scenario as BattleScenario } from '../../engine/types';
import type { World as BattleWorld } from '../../engine/world';
import { regionSide } from '../state';
import type { World } from '../season';
import type { BattleOutcome, BattleRequest, CampaignState, ResultBand, Side } from '../types';
import type { BattleSetup } from './setup';
import type { BattleSide, Theatre } from './theatres';

/** The campaign region of every battle hex: `hexes[row][col]` is a letter, `key` maps it to a region id. */
export interface HexRegions {
  key: Record<string, string>;
  hexes: string[];
}

/** The battle's verdict as a campaign result band, for the side that attacked. */
const BAND_FOR_GERMAN: Record<string, ResultBand> = {
  'Decisive German victory': 'decisiveWin',
  'German victory': 'win',
  Draw: 'loss',
  'Allied victory': 'loss',
  'Decisive Allied victory': 'decisiveLoss',
};
const MIRROR: Record<ResultBand, ResultBand> = { decisiveWin: 'decisiveLoss', win: 'loss', loss: 'win', decisiveLoss: 'decisiveWin' };

export function bandFor(grade: string, attacker: BattleSide): ResultBand {
  const band = BAND_FOR_GERMAN[grade] ?? 'loss';
  // A draw is a failed offensive whoever attacked.
  if (attacker === 'german' || grade === 'Draw') return band;
  return MIRROR[band];
}

/** Who holds each theatre region at the end: most of its key cities, or (on a tie or with none) most of its hexes. */
export function regionHolders(th: Theatre, bw: BattleWorld, bs: BattleState, hexRegions: HexRegions): Record<string, BattleSide | null> {
  const out: Record<string, BattleSide | null> = {};
  const hexCount: Record<string, { german: number; allied: number }> = {};
  for (let row = 0; row < hexRegions.hexes.length; row++) {
    const line = hexRegions.hexes[row];
    for (let col = 0; col < line.length; col++) {
      const region = hexRegions.key[line[col]];
      if (!region) continue;
      const side = controlAt(bw, bs, [col, row]);
      if (!side) continue;
      (hexCount[region] ??= { german: 0, allied: 0 })[side] += 1;
    }
  }
  for (const r of th.regions) {
    let g = 0;
    let a = 0;
    for (const name of th.keyPlaces[r] ?? []) {
      const p = bw.scenario.places.find((x) => x.name === name);
      if (!p?.hex) continue;
      if (bs.owners[hexKey(p.hex)] === 'german') g += 1;
      else a += 1;
    }
    if (g === a) {
      g = hexCount[r]?.german ?? 0;
      a = hexCount[r]?.allied ?? 0;
    }
    out[r] = g > a ? 'german' : a > g ? 'allied' : null;
  }
  return out;
}

export function readBattle(
  world: World, state: CampaignState, th: Theatre, req: BattleRequest, setup: BattleSetup,
  bw: BattleWorld, bs: BattleState, hexRegions: HexRegions, source: BattleOutcome['source'],
): BattleOutcome {
  const attacker: BattleSide = setup.sides.german === req.side ? 'german' : 'allied';
  const defender: BattleSide = attacker === 'german' ? 'allied' : 'german';
  const verdict = score(bw, bs);
  const band = bandFor(verdict.grade, attacker);
  const notes = [`${setup.scenario.name}: ${verdict.gradeText}`];

  // Neutrals whose home is in the theatre are invaded on the first turn.
  const invaded = [...new Set(th.regions.map((r) => world.map.regions[r].nation))]
    .filter((n) => state.nations[n]?.status === 'active' && state.nations[n].alignment === 'neutral');

  // Regions.
  const holders = regionHolders(th, bw, bs, hexRegions);
  const captured: { region: string; by: Side }[] = [];
  const order = [req.target, ...th.regions.filter((r) => r !== req.target)];
  for (const r of order) {
    const holder = holders[r];
    if (!holder) continue;
    const by = setup.sides[holder];
    const before = regionSide(state, r);
    if (before === by || (before === 'neutral' && holder === defender)) continue;
    captured.push({ region: r, by });
  }

  // Strength: the share of steps each nation kept.
  const { remaining, evacuated } = keptShares(th, setup.scenario, bw, bs);
  for (const [n, steps] of Object.entries(evacuated)) if (steps) notes.push(`${state.nations[n]?.name ?? n}: ${steps} steps evacuated by sea`);

  // Pockets.
  const { pocketWill, pocketUnits } = pocketsFor(th, setup.scenario, bs);
  for (const [n, count] of Object.entries(pocketUnits)) notes.push(`${state.nations[n]?.name ?? n}: ${count} units surrendered in pockets`);

  const surrendered = bs.armistice ? [th.defender] : [];
  if (bs.armistice) notes.push(`${state.nations[th.defender]?.name ?? th.defender} asks for an armistice`);
  for (const code of bs.surrendered ?? []) {
    const n = th.nations[code];
    if (n) notes.push(`${state.nations[n]?.name ?? n} surrenders`);
  }

  return {
    band,
    invaded,
    captured,
    units: setup.units,
    remaining,
    pocketWill,
    shipHome: bs.armistice && th.shipHome ? [th.shipHome] : [],
    surrendered,
    attack: setup.steps[attacker],
    defence: setup.steps[defender],
    notes,
    source,
  };
}

/** Share of strength steps each campaign nation kept (0-1), and steps evacuated by sea. With an armistice, the
 *  `shipHome` nation keeps only the troops that get away: those already evacuated, and a share of those still
 *  fighting in supply (the June evacuations from the western ports). */
export function keptShares(th: Theatre, scenario: BattleScenario, bw: BattleWorld, bs: BattleState): { remaining: Record<string, number>; evacuated: Record<string, number> } {
  const start = new Map(scenario.units.map((u) => [u.id, u]));
  const fielded: Record<string, number> = {};
  const lost: Record<string, number> = {};
  const evacuated: Record<string, number> = {};
  const fighting: Record<string, number> = {};
  for (const u of bs.units) {
    const s0 = start.get(u.id);
    const nation = th.nations[u.nation ?? ''];
    if (!s0 || !nation || u.arrivesTurn > bs.turn) continue;
    const initial = s0.steps ?? bw.rules.unitTypes[u.type].maxSteps;
    fielded[nation] = (fielded[nation] ?? 0) + initial;
    lost[nation] = (lost[nation] ?? 0) + Math.max(0, initial - u.steps);
    if (u.evacuated) evacuated[nation] = (evacuated[nation] ?? 0) + u.steps;
    else if (u.onMap && u.inSupply && u.steps > 0) fighting[nation] = (fighting[nation] ?? 0) + u.steps;
  }
  const remaining: Record<string, number> = {};
  for (const [n, f] of Object.entries(fielded)) {
    const keep = (f - (lost[n] ?? 0)) / f;
    const shipped = bs.armistice && th.shipHome?.nation === n;
    const away = (evacuated[n] ?? 0) + (th.shipHome?.survivorsShare ?? 0) * (fighting[n] ?? 0);
    remaining[n] = Math.round((shipped ? Math.min(keep, away / f) : keep) * 100) / 100;
  }
  return { remaining, evacuated };
}

/** Units each campaign nation lost in pockets, and the extra will that costs. */
export function pocketsFor(th: Theatre, scenario: BattleScenario, bs: BattleState): { pocketWill: Record<string, number>; pocketUnits: Record<string, number> } {
  const start = new Map(scenario.units.map((u) => [u.id, u]));
  const pocketUnits: Record<string, number> = {};
  for (const id of bs.pocketedIds ?? []) {
    const nation = th.nations[start.get(id)?.nation ?? ''];
    if (nation) pocketUnits[nation] = (pocketUnits[nation] ?? 0) + 1;
  }
  const pocketWill: Record<string, number> = {};
  for (const [n, count] of Object.entries(pocketUnits)) {
    const w = Math.min(th.pockets.maxWill, Math.floor(count / th.pockets.unitsPerWill));
    if (w) pocketWill[n] = w;
  }
  return { pocketWill, pocketUnits };
}
