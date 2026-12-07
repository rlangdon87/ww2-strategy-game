# v2 grand-strategy layer (Europe 1939-41)

Headless foundations for the strategic map. Design: https://claude.ai/artifact/87ZuPBP2PZ42e3tuYQt6x9
Nothing here is wired into the v1 Battle of France game yet.

| File | What it does |
| --- | --- |
| `types.ts` | Plain-data model: nations/powers, regions, units (army groups, air, fleets, U-boats), builds, orders, reports. Saves as JSON. |
| `calendar.ts` | Season turns: 1 = autumn 1939 ... 10 = winter 1941; `"1940-summer"` keys for data files. |
| `map.ts` | Loads `src/data/europe-regions.json` (PR 7) into lookup tables. |
| `setup.ts` | Builds a new campaign from map + scenario + rules. |
| `economy.ts` | Industry points: industry held x mobilisation share, half pay from occupied regions, oil and Swedish ore switches, UK imports, tribute; purchases, build queue, repairs. New army groups and air fleets form in any region the power holds in supply (`rules.newUnitsAt` 'held'; 'home' for home regions only). Mobilisation (E3): total war is a ramped bet (half its gain in the first season, `mobilisationShare`; resolve paid on the switch, an extra point for each lost Major), it steps down only after a victory, and peace is gone once a power is at war (`canChangeMobilisation`). The Swedish ore is cut only in winter, when it ships from Narvik: by an enemy in northern Norway or by British mines while Norway is neutral (flag `leads-mined`). Bombers over an oilfield (`oilBombing`, set per field in the scenario's `resources.oil.bombing`): Romania's oil sends nothing in a season when 2 or more British air strength sits within 2 regions of it in Allied ground and Romania is in the Axis. |
| `lifelines.ts` | Economy layer view (E1): Swedish ore, Romanian oil, Soviet trade and the Atlantic convoys, each flowing, threatened or cut, with the place that cuts it, the enemy near it and one line for the hover; and the blockade. Romanian oil turns amber when British bombers could fly to a base in range next season, and red from the base while they are there. Data in `data/lifelines.json`. Changes no rule: a line is cut exactly when `economy.ts` says the resource no longer arrives. Design: https://claude.ai/artifact/YNwHyP5mKXDM4AyCuuZ4pL |
| `cards.ts` | Economic cards (E2): dated two-way choices dealt at most one per power a season (`cardsOnOffer`), answered in `SideOrders.cards` (a card left out takes its default), played after mobilisation and before income. Effects: income for a number of seasons, reinforcements sent to named regions, strength points sent home, the occupation share an occupier draws (moving each season), trade agreements (imports, payments, and a seller who may suspend deliveries if the buyer stalls, cutting the trade and its oil), events (now, or a season later with a chance), gold spent from a reserve, and factories evacuated east. `economySeasonStart` (delayed events, suspensions, Lend-Lease) and `economySeasonEnd` (occupation shares move, gold pays for imports) run each season. Britain's gold: `rules.gold` sets the reserve and the seasons Lend-Lease can begin; one is drawn at the start (`economy.lendLeaseTurn`, hidden from the player), and until then imports cost gold. The computer answers with each card's own odds (`planCards`). Data in `data/economy-cards.json`; state in `CampaignState.economy`. |
| `quartermaster.ts` | Economy step E4: spends a major power's IP to a priority (`quartermaster`: balanced, panzers, defence), refits first (can be turned off), then strength points on the front's smallest units, new army groups at the capital once they are full, a fort where the enemy presses hardest for defence. Each purchase comes with a ghost (where and when it arrives); `placementOptions` lists where a ghost may be moved. The computer spends through it at the balanced priority (same purchases as before, seed for seed). |
| `politics.ts` | Politics step P1: neutrals on a lean (Spain, Turkey, Yugoslavia, Greece) from -3 Allied to +3 Axis, moved one step a season at most by a Major offensive won nearby, a neighbour falling, or armies three to one on the border (once a year); favours while a neutral leans (Spanish trade, Turkish chrome); joining at the end of the track (`neutralJoins` moves resolve); `politicsView` for the lean dials (label, why, favours, what the next step gives). Design: https://claude.ai/artifact/AdYnih6rGqXZXc3ABHMAFL |
| `events.ts` | Campaign events: conditions on the state (will, status, who holds a region, alignment, flags) and what an event does (join a side, mobilise, will, flags, regions change hands), shared by the scenario's dated events and the economic cards. `changeWill` keeps resolve 0-10 for every major power; a power with `willLossShare` (Germany and the Soviet Union, 0.5) takes only that share of each loss. At 0 a power asks for terms. |
| `random.ts` | `hashRandom(seed, label)`: deterministic randomness that does not touch the state, for the AI and the cards. |
| `forecast.ts` | Economy layer view (E1): next season's income line by line (`forecastIncome`, also in armies), the three mobilisation levels side by side with this season's and next season's income and their resolve costs (`mobilisationOptions`), the race bar against the Axis of December 1941 (`historyRace`: gap, verdict, seasons left, regions still missing), and what each option of a card does to this season's income for every power (`previewCard`). Same functions as the season loop, so the forecast matches the income paid unless an event changes the map first. |
| `supply.ts` | Supply traced overland or by sea zones the enemy fleet does not dominate. |
| `movement.ts` | Where a unit may move: marches, rail moves away from the front, sea lift between friendly ports, air hops, fleet moves. Shared by the season loop and the AI. |
| `combat.ts` | Placeholder auto-resolve into the four result bands (to be replaced by the battle bridge), weather, band chances. |
| `season.ts` | `runSeason(world, state, orders)`: events, mobilisation, income, builds, spending, moves and attacks (initiative side first), supply attrition, will, surrender, victory. An optional `world.battle` resolver (the battle bridge) can fight any Major offensive as a zoom-in battle instead of the dice. |
| `ai.ts` | Baseline AI for headless runs: picks Major offensives by expected payoff and war aims, gathers troops for them, garrisons, stages on borders before planned invasions, ships troops, moves fleets; neutral great powers arm at home. Answers economic cards with each card's odds and goes to total war from a set season with a chance each season, never below a floor of resolve (`planMobilisation`, `rules.ai.totalWar`). Sends a bomber fleet to a base in range of an enemy oilfield it can bomb, and values taking a base enemy bombers fly from over its own oil. |
| `headless.ts` | `playCampaign(world, { seed })` runs a whole campaign with no UI. |
| `bridge/theatres.ts` | Battle bridge: which Major offensives open a zoom-in battle (`data/theatres.json`) and which army groups take part. Design: https://claude.ai/artifact/F9nW9hVD3u6QqL1NSzqSe9 |
| `bridge/setup.ts` | From the map into the battle: a copy of the battle's scenario with armies scaled to campaign strength, conquered nations removed, city owners, orders per turn from air power, the armistice line from French will, oil, season dates, seed. |
| `bridge/result.ts` | From the battle back to the map: verdict to result band, regions by key cities or hexes, strength kept per nation, pockets, armistice, Dunkirk. |
| `bridge/battles.ts` | Battle templates (France 1940) and the headless path: `startBattle` / `finishBattle` around a played battle, `playBattle` (computer vs computer), `computerBattles()` as a `world.battle` resolver. Uses only the battle engine's `makeWorld`, `newGame`, `playOut`, `score`. |
| `bridge/tables.ts` | Auto-resolve from outcome tables: a grid of starting situations (army ratio, Low Countries in or out, French will, air), each with 30 computer-played battles. Finds the nearest cell for a campaign, gives its odds for the Play-or-auto card, draws one of its battles, and narrows the draw to the matching third after a played Sedan battle. |
| `bridge/outcomes.ts` | The generated tables (`data/battle-outcomes-france.json`) and `autoResolve()`, a ready `world.battle` resolver. Campaigns and the sims use it by default. |
| `data/battle-outcomes-france.json` | Generated by `tools/v2/battle-table.ts` on GitHub Actions; do not edit. Rebuild when the battle engine, `rules.json` or the France scenario change (see `BALANCE.md`). |
| `data/theatres.json` | Theatre data: regions, staging regions, window, baselines, key cities, will and pocket rules. |
| `data/lifelines.json` | The four lifelines: source, partner, route per season (the ore goes by Narvik in winter), the place that cuts each route, what a cut costs; the blockade. |
| `data/economy-cards.json` | The economic cards: who decides, window, condition, question, two options with effects, the computer's odds, what really happened and the source. |
| `data/v2-rules.json` | Every balance number. Tune here, not in code. |
| `data/v2-start-1939.json` | The standard September 1939 start: forces, Poland divided, events, will hits, French armistice terms, AI war aims. |
| `BALANCE.md` | How AI-vs-AI campaigns play out now, what was tuned and why. |

Tests: `npx vitest run tests/v2`. `tests/v2/balance.test.ts` guards the campaign's balance in wide bands; `tests/v2/bridge.test.ts`
covers the battle bridge, including one real computer-played France battle (about 15 seconds); `tests/v2/bridge-tables.test.ts`
covers auto-resolve with a small hand-made table.

Balance sims: `npx vite-node tools/v2/sims.ts -- --n 400` prints winners, when France falls, how far Barbarossa gets
and more; `-- --trace <seed> --armies` shows one campaign season by season; `-- --battles dice` uses the old dice for
the France offensive instead of the outcome table. See `BALANCE.md`.

Bridged campaigns: `npx vite-node tools/v2/battle.ts -- --seed 3` plays a campaign where the France offensive is a full
computer-played France battle (about 15 seconds each); `--n 8` for several, `--setup` to only print the battle's setup.

Outcome tables: `tools/v2/battle-table.json` sets the grid and battles per cell. Pushing a change to it (or running the
"v2 battle outcome table" workflow by hand) plays every battle on 12 GitHub machines (about 40 minutes) and prints the
table, packed, into the merge job's log. Then `node tools/v2/fetch-table.mjs <run id> src/v2/data/battle-outcomes-france.json`
writes it here. `npx vite-node tools/v2/battle-table.ts -- --list` shows the size; `-- --part 0/48 --out p.json` plays one share.
