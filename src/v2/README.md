# v2 grand-strategy layer (Europe 1939-41)

Headless foundations for the strategic map. Design: https://claude.ai/artifact/87ZuPBP2PZ42e3tuYQt6x9
Nothing here is wired into the v1 Battle of France game yet.

| File | What it does |
| --- | --- |
| `types.ts` | Plain-data model: nations/powers, regions, units (army groups, air, fleets, U-boats), builds, orders, reports. Saves as JSON. |
| `calendar.ts` | Season turns: 1 = autumn 1939 ... 10 = winter 1941; `"1940-summer"` keys for data files. |
| `map.ts` | Loads `src/data/europe-regions.json` (PR 7) into lookup tables. |
| `setup.ts` | Builds a new campaign from map + scenario + rules. |
| `economy.ts` | Industry points: industry held x mobilisation share, half pay from occupied regions, oil and Swedish ore switches, UK imports, tribute; purchases, build queue, repairs. |
| `supply.ts` | Supply traced overland or by sea zones the enemy fleet does not dominate. |
| `combat.ts` | Placeholder auto-resolve into the four result bands (to be replaced by the battle bridge). |
| `season.ts` | `runSeason(world, state, orders)`: events, mobilisation, income, builds, spending, moves and attacks (initiative side first), supply attrition, will, surrender, victory. |
| `ai.ts` | Baseline AI for headless runs (repairs, reinforces, marches to threatened fronts, one Major offensive). |
| `headless.ts` | `playCampaign(world, { seed })` runs a whole campaign with no UI. |
| `data/v2-rules.json` | Every balance number. Tune here, not in code. |
| `data/v2-start-1939.json` | The standard September 1939 start: forces, Poland divided, events, French armistice terms. |

Tests: `npx vitest run tests/v2`. The whole-campaign tests run once `src/data/europe-regions.json` is on the branch.
