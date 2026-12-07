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
| `movement.ts` | Where a unit may move: marches, rail moves away from the front, sea lift between friendly ports, air hops, fleet moves. Shared by the season loop and the AI. |
| `combat.ts` | Placeholder auto-resolve into the four result bands (to be replaced by the battle bridge), weather, band chances. |
| `season.ts` | `runSeason(world, state, orders)`: events, mobilisation, income, builds, spending, moves and attacks (initiative side first), supply attrition, will, surrender, victory. An optional `world.battle` resolver (the battle bridge) can fight any Major offensive as a zoom-in battle instead of the dice. |
| `ai.ts` | Baseline AI for headless runs: picks Major offensives by expected payoff and war aims, gathers troops for them, garrisons, stages on borders before planned invasions, ships troops, moves fleets; neutral great powers arm at home. |
| `headless.ts` | `playCampaign(world, { seed })` runs a whole campaign with no UI. |
| `bridge/theatres.ts` | Battle bridge: which Major offensives open a zoom-in battle (`data/theatres.json`) and which army groups take part. Design: https://claude.ai/artifact/F9nW9hVD3u6QqL1NSzqSe9 |
| `bridge/setup.ts` | From the map into the battle: a copy of the battle's scenario with armies scaled to campaign strength, conquered nations removed, city owners, orders per turn from air power, the armistice line from French will, oil, season dates, seed. |
| `bridge/result.ts` | From the battle back to the map: verdict to result band, regions by key cities or hexes, strength kept per nation, pockets, armistice, Dunkirk. |
| `bridge/battles.ts` | Battle templates (France 1940) and the headless path: `startBattle` / `finishBattle` around a played battle, `playBattle` (computer vs computer), `computerBattles()` as a `world.battle` resolver. Uses only the battle engine's `makeWorld`, `newGame`, `playOut`, `score`. |
| `data/theatres.json` | Theatre data: regions, staging regions, window, baselines, key cities, will and pocket rules. |
| `data/v2-rules.json` | Every balance number. Tune here, not in code. |
| `data/v2-start-1939.json` | The standard September 1939 start: forces, Poland divided, events, will hits, French armistice terms, AI war aims. |
| `BALANCE.md` | How AI-vs-AI campaigns play out now, what was tuned and why. |

Tests: `npx vitest run tests/v2`. `tests/v2/balance.test.ts` guards the campaign's balance in wide bands; `tests/v2/bridge.test.ts`
covers the battle bridge, including one real computer-played France battle (about 15 seconds).

Balance sims: `npx vite-node tools/v2/sims.ts -- --n 400` prints winners, when France falls, how far Barbarossa gets
and more; `-- --trace <seed> --armies` shows one campaign season by season. See `BALANCE.md`.

Bridged campaigns: `npx vite-node tools/v2/battle.ts -- --seed 3` plays a campaign where the France offensive is a full
computer-played France battle (about 15 seconds each); `--n 8` for several, `--setup` to only print the battle's setup.
