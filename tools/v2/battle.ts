// Plays v2 campaigns with the battle bridge on: every theatre Major offensive (France 1940) is fought as a full
// computer-vs-computer France battle instead of the quick dice roll. About 14 seconds per battle.
//
//   npx vite-node tools/v2/battle.ts -- --seed 3            one campaign, printing each battle
//   npx vite-node tools/v2/battle.ts -- --n 8 --seed 1      eight campaigns (seeds 1-8) and a summary
//   npx vite-node tools/v2/battle.ts -- --setup --seed 3    only show the first battle's setup (no play)
import { readFileSync } from 'node:fs';
import { computerBattles, startBattle } from '../../src/v2/bridge/battles';
import { theatreFor } from '../../src/v2/bridge/theatres';
import { seasonOf } from '../../src/v2/calendar';
import { playCampaign } from '../../src/v2/headless';
import { loadMap, type RegionDataFile } from '../../src/v2/map';
import { defaultRules } from '../../src/v2/rules';
import { start1939 } from '../../src/v2/scenario';
import type { BattleResolver, World } from '../../src/v2/season';

const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const flag = (name: string) => argv.includes(`--${name}`);
const n = Number(arg('n') ?? 1);
const seed0 = Number(arg('seed') ?? 1);

const mapData = JSON.parse(readFileSync(new URL('../../src/data/europe-regions.json', import.meta.url), 'utf8')) as RegionDataFile;
const base: World = { map: loadMap(mapData), rules: defaultRules, scenario: start1939 };

if (flag('setup')) {
  let shown = false;
  const peek: BattleResolver = (world, state, req) => {
    const th = theatreFor(state, req);
    if (!th || shown) return null;
    shown = true;
    const { setup, state: bs } = startBattle(world, state, th, req);
    console.log(`${seasonOf(state.turn).label}: ${req.nation} Major into ${req.target}`);
    console.log('scale', setup.scale, 'steps', setup.steps, 'orders/turn', setup.scenario.commandPoints, 'armistice at', setup.scenario.scoring.germanVictoryAt);
    console.log('dates', setup.scenario.dates?.[0], '->', setup.scenario.dates?.at(-1), 'plans', bs.plans);
    for (const note of setup.notes) console.log(' -', note);
    return null;
  };
  playCampaign({ ...base, battle: peek }, { seed: seed0 });
  if (!shown) console.log('No theatre Major in this campaign.');
  process.exit(0);
}

const tally: Record<string, number> = {};
const franceFalls: Record<string, number> = {};
let battles = 0;
const t0 = Date.now();
for (let seed = seed0; seed < seed0 + n; seed++) {
  const resolver = computerBattles({
    onBattle: ({ outcome, setup }, state, req) => {
      battles += 1;
      const when = seasonOf(state.turn).label;
      tally[outcome.band] = (tally[outcome.band] ?? 0) + 1;
      console.log(`seed ${seed} ${when}: Major into ${req.target} -> ${outcome.band}; scale ${JSON.stringify(setup.scale)}`);
      console.log(`   taken ${outcome.captured.map((c) => c.region).join(', ') || 'nothing'}; kept ${JSON.stringify(outcome.remaining)}`);
      for (const note of outcome.notes) console.log(`   - ${note}`);
    },
  });
  const end = playCampaign({ ...base, battle: resolver }, { seed });
  const fall = end.reports.find((r) => r.events.some((e) => /France signs an armistice/.test(e)) || r.battles.some((b) => b.notes.some((x) => /France asks/.test(x))));
  const key = fall ? fall.label : 'never';
  franceFalls[key] = (franceFalls[key] ?? 0) + 1;
  console.log(`seed ${seed}: ${end.result?.winner} (${end.result?.reason}); France falls: ${key}\n`);
}
console.log(`${n} campaigns, ${battles} battles in ${Math.round((Date.now() - t0) / 1000)} s`);
console.log('battle results', tally);
console.log('France falls', franceFalls);
