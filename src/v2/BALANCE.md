# v2 balance report

How the grand-strategy campaign plays when the computer runs both sides, and what was tuned to get there.
Run it yourself: `npx vite-node tools/v2/sims.ts -- --n 400` (about 20 seconds; `-- --battles dice` for the old dice). Try a value without editing
files: `-- --rules '{"combat":{"noise":0.5}}'`. Watch one campaign season by season: `-- --trace 7 --armies`.

## Where it stands (400 campaigns, December 2026)

| Measure | Before | Now | Target (design doc) |
| --- | --- | --- | --- |
| Winner | Allies 100% | Axis 32%, Allies 36%, draw 32% | Even, narrow draw if both copy history |
| Axis Industry against real Dec 1941 (median) | -21 | 0 (middle half -5 to +3) | about 0 |
| France falls | spring 1941, every time | summer 1940 43%, autumn 28%, winter 12%, 1941 or never 17% | mostly 1940, can hold with good play |
| Italy joins | spring 1941 | summer 1940 68%, autumn 24% | June 1940 |
| Soviet Union at war | never | summer 1941 84%, later 14%, never 2% | June 1941 |
| Soviet regions taken (of 10) | 0 | 4.5 on average; Leningrad falls 15%, Moscow 9% | about 5; Moscow holds |
| Balkans in the Axis (of 5) | 0 | 4.0 | 5 |

Before, every campaign played out the same way. Now each one tells a different story: France can collapse in
June 1940 or hold into 1941, Barbarossa can stall at the border or reach Leningrad, and Libya changes hands in
about a third of games.

## Terms (politics step P4, December 2026)

A power at resolve 0 asks for terms (`surrender` in `v2-start-1939.json`). Italy's armistice: its fleet sails to Malta,
Libya and Albania pass to the enemy power with most troops next door, and Germany takes over the rest of Italy if it
has troops in or next to it (as in September 1943); otherwise Italy is a neutral rump that pays tribute to the power
that beat it. The Soviet Union's peace, like Brest-Litovsk (Beria's feeler of July 1941): the Baltic states and the
Ukraine (Kiev, Odessa) go to Germany and the rest leaves the war, paying tribute. Bessarabia and Karelia have no
region of their own, so they stay as they are. The war goes on in both cases; Britain's peace and Germany's collapse
still end it. `termsAtRisk` warns a season ahead (resolve 2 or less).

Results (400 campaigns, seeds 1-400 / 401-800): winners Axis 38/39, Allies 43/42, draw 19/19 (unchanged); Italy asks
for terms in 7% / 5% of campaigns, and Germany takes it over in about a third of those (9 of 29); the Soviet Union in 1%.

## Crisis cards (politics step P3b, December 2026)

Six crises play as history did unless a side spends its one card of the season on a lever (`data/crisis-cards.json`):
Dowding's fighters (Britain sends them: France +1 resolve, Britain -2 air strength), Mussolini's parallel war (the Axis
reins him in: no war on Greece, Italy -1 resolve), Molotov in Berlin (Germany accepts Stalin's price: trust +2, Soviet
goods 2 IP a season, Bulgaria and Finland stay out of the Axis; left alone, the price goes unanswered and the fuse burns),
Spain's price (Germany pays 2 IP a season for six seasons; Spain joins while it leans fully to the Axis, Britain -1
resolve) against Keep Spain fed (Britain pays 1 IP a season, Spain leans one step back), the Belgrade pact (Germany
courts the generals for 2 IP: coup 20%) against Back the coup (Britain, 1 IP: coup certain; both: 60%), and Warn Stalin
(at trust 1 or 0 the Red Army stands ready; at 2 or 3 Stalin trusts the pact more). Cards play before the season's
events, so a lever pulled in the season of the crisis still counts.

Tuning: Spain's industry was 5, as much as Belgium's, so buying Spain won the Axis 80% of seeds outright; Spain's
output after the Civil War was a fraction of Belgium's, and at 2 (also in `tools/build_regions.py`) the card is a real
choice. Handing French North Africa to the Allies as part of the price was tried and dropped: the Allies could not hold
it, and the lost battles cost Britain its resolve. Dowding's fighters at France +2 won the Allies 8 points; at +1 with
2 air points lost it is even. The Allied lever on Mussolini's war (squadrons to Greece) is gone: Britain sent them in
1940, and the computer already bases air there when Greece fights.

| Card (300 seeds, always change against always leave) | Change wins | Leave wins | Change better seed for seed |
| --- | --- | --- | --- |
| Dowding's fighters (Britain) | 45% | 43% | 49% |
| Rein in Mussolini (Italy) | 31% | 39% | 40% |
| Molotov in Berlin, accept (Germany) | 33% | 38% | 40% |
| Spain's price, pay (Germany) | 41% | 36% | 68% |
| Keep Spain fed (Britain) | 45% | 45% | 53% |
| Court the generals (Germany) | 35% | 39% | 46% |
| Back the coup (Britain) | 43% | 44% | 49% |
| Warn Stalin (Britain) | 45% | 45% | 50% |

The greedy test (`-- --greedy both --n 300`): a side that changes history with every card it can, against the same
side leaving every card to history. Greedy Axis wins 39% against 31% and does better seed for seed in 53%; greedy Allies
win 41% against 42%, better in 54%. Target: no better than history in more than three seeds in four.

| Measure (400 campaigns, seeds 1-400 / 401-800) | P3a | P3b | Target |
| --- | --- | --- | --- |
| Winner | Axis 40/38, Allies 43/42, draw 18/20 | Axis 38/39, Allies 44/42, draw 18/19 | each side 30-45% |
| Greece at war by winter 1940 | 64% / 70% | 53% / 59% | 50-70% |
| Bulgaria in the Axis by spring 1941 | 84% / 88% | 69% / 68% (no Molotov deal: about 80%) | over 70% unless Molotov's deal |
| Spain joins the Axis | 0% | 9% / 7% | under 15% |
| Trust at 0 when Germany attacks | 35% / 39% | 25% / 22% | 20-50% |
| Barbarossa in summer 1941 | 91% / 92% | 91% / 91% | over 85% |
| Britain asks for terms | 7% / 4% | 5% / 9% | |

## One card per side (politics step P3a, December 2026)

Rob's choice: each season a side answers at most one card for all its powers, and history plays out for the rest.
Every card due is on offer (`cardsOnOffer`, highest priority first, then the one whose window closes first). A card
left alone waits while its window is open and plays its `default`, as history went, at its last chance: every season
for a seasonal card, the `to` season for a dated one. Cards are played before the season's events, so a crisis card
can head off the event it is about (measured: no change beyond noise).

Each card's `default` is now what really happened: Germany guarantees Romania, takes Norway in spring 1940, the Royal
Navy mines the Leads in spring 1940 (its window now closes then, as it did), and the Soviet Union moves its factories
east. Britain's gold stays on "Save it": paying gold for American imports is what Britain did, and spending every
season by default emptied the reserve before Lend-Lease in 62-67% of campaigns.

The computer draws the option it wants for each due card from the card's odds (once per campaign for a once-card, each
season for a seasonal one) and answers the first card where that differs from the default. So a card now goes against
history less often than its odds say when another card is due the same season: Plunder is picked in 37-42% of
campaigns against odds of 45%. Britain's gold runs out before Lend-Lease in 47-51%; Swedish ore is cut in 24-25%.

## Stalin's trust (politics step P2, December 2026)

Stalin's trust in the pact is a fuse of three pips (`politics.trust` in `v2-start-1939.json`). It starts full. Each of
these German or Axis moves burns one pip, once, at the end of the season it happens: German troops guarding Romania (the
Guarantee Romania card), Molotov's price unanswered (a history event in autumn 1940 once France is beaten), armies
gathered for the East (the Expand card), Bulgaria in the Axis, Yugoslavia signing the pact. A year of deliveries paid
on time (the Deliveries card's first option, not suspended) lets the first blow of that year pass without losing a pip.
At one pip or none Stalin sends Germany 1 IP more a season, and the USSR defends at 75% strength in the season it is
attacked instead of 50% (100% when worried and warned: the Warn Stalin flag, which the crisis cards will set).

Tuning: with France's defeat as a burn too, or with on-time deliveries cancelling every burn, trust ran out before
Barbarossa in 71% of campaigns or almost never. France's defeat is no longer a burn: it is not a German choice, and
the fuse should be about the German player's trade-offs. Before one card per side, the second year's Deliveries card
was often crowded out by other German cards, so the fuse ran out in about 60% of campaigns. With one card per side
(below), Deliveries plays every winter by default and the same rules give 35-39%, inside the target.

| Measure (400 campaigns, seeds 1-400 / 401-800) | P1 | P2 | P3a (one card per side) | Target |
| --- | --- | --- | --- | --- |
| Winner | Axis 37/37, Allies 44/42, draw 19/21 | Axis 36/35, Allies 44/43, draw 20/23 | Axis 40/38, Allies 43/42, draw 18/20 | each side 30-45% |
| Trust when Germany attacks: 3 / 2 / 1 / 0 pips | | 16 / 7 / 20 / 57% and 15 / 7 / 16 / 62% | 18 / 18 / 30 / 35% and 15 / 17 / 29 / 39% | 0 pips in 20-50% |
| Barbarossa in summer 1941 | 93% / 89% | 93% / 89% | 91% / 92% | over 85% |
| Soviet regions taken (of 10); Moscow falls | 4.3; 13% | 4.2 / 4.3; 9% / 11% | 4.4 / 4.5; 12% / 11% | about 5; Moscow holds |

Card duels with the fuse in (300 seeds): Deliveries 44%, Guarantee Romania 52%, Stand down or expand 45%.

## Neutrals on a lean and the Balkan crises as history (politics step P1, December 2026)

Spain, Turkey, Yugoslavia and Greece now lean between the sides (`politics` in `v2-start-1939.json`, `rules.politics`).
History plays out by default through dated events, which the crisis cards (step P3) will let a side change:

- Mussolini invades Greece from autumn 1940 to spring 1941 once Italy is at war (45% a season), and Greece joins the Allies.
- The Belgrade pact, spring 1941, once Bulgaria is in the Axis: a coup with a 60% chance, rolled once (Yugoslavia joins
  the Allies and Germany may invade), otherwise Yugoslavia signs and joins the Axis.
- With France beaten, Spain moves a step toward the Axis (non-belligerence) and Turkey's treaty with France lapses.

Resolve moves only when a neutral is won over by its lean (+1 for the side it joins, -1 for the other). It does not move
when a neutral is attacked or dragged in by an event: with resolve on those too, Italy asked for terms in 17% of
campaigns and the Allies won 55%.

| Measure (400 campaigns, seeds 1-400 / 401-800) | Before | Now | Target |
| --- | --- | --- | --- |
| Winner | Axis 33/36, Allies 45/43, draw 22/21 | Axis 37/37, Allies 44/42, draw 19/21 | each side 30-45% |
| Greece at war by winter 1940 | 0% | 64% / 67% (84% by the end) | 50-70% |
| Yugoslavia | invaded by Germany 85% | coup and war 61% / 58%, signs the pact 33% / 35% | at war 40-70% |
| Bulgaria joins by spring 1941 | 83% | 83% | over 70% |
| Spain / Turkey join | 0% / 0% | 0% / 7-8% (late, by Turkey's lean) | under 15% / under 10% |
| Asks for terms: Italy, Germany, Britain | 7%, 1%, 5% | 7% / 3%, 2% / 4%, 6% / 5% | rare before 1942 |

Germany keeps Yugoslavia as a possible target from spring 1941: without it, Yugoslavia stayed neutral whenever the pact
never came up (France not beaten), Germany missed its industry and the Allies won 48%. The sims report a new line,
"Neutrals in the war", with each neutral's side and how many were in by winter 1940 and by spring 1941.

## The France offensive from the outcome table (December 2026)

Germany's Major offensives into France and the Low Countries are auto-resolved from a table of real
computer-played Battle of France games, instead of the dice (`src/v2/data/battle-outcomes-france.json`,
4,050 battles: 135 starting situations x 30). Table run 4 was built on main after the engine's Stage 1 batch
(supply through captured ground and linked depots, the Belgian surrender rule, Army Group C held back), in known
results, the battle game's default since round 11.1 (`combat` in `theatres.json`). Runs 1 and 2 used dice. Runs 1-3
were compared on the same 400 campaigns before the economy layer:

| Measure | Dice | Table run 1 | Table run 2 | Table run 3 (now) |
| --- | --- | --- | --- | --- |
| Winner | Axis 32%, Allies 36%, draw 32% | Axis 34%, Allies 41%, draw 25% | 32 / 40 / 28 | 33 / 40 / 27 |
| France falls in spring 1940 (the battle season, as in history) | 1% | 30% | 28% | 25% |
| France falls by the end of 1940 | 84% | 86% | 84% | 82% |
| First German offensive in the west | German win 57%, loss 30% | win 44%, loss 43% | win 39%, loss 49% | win 41%, loss 47% |
| Second try after a failed first one | | German win 62% | German win 69% | German win 60% |

The war can end in France in the first spring, as it did, or bog down into a second try, which Germany usually wins
in summer or autumn 1940.

**Run 4**, on the same 400 campaigns with the full economy (eight cards, resolve for every power, the quartermaster):

| Measure | Table run 3 | Table run 4 (now) |
| --- | --- | --- |
| Winner | Axis 38%, Allies 40%, draw 22% | Axis 34%, Allies 44%, draw 22% |
| France falls in spring 1940 | 27% | 31% |
| France falls by the end of 1940 | 83% | 83% |
| First German offensive in the west | win 43%, loss 48% (decisive loss 8%) | win 43%, loss 48% (decisive loss 2%) |
| Germany asks for terms | 7% | 2% |

**Run 5** (Actions run 47871464815, built after AI PR 97 and history PR 99) barely moves anything, on the same 400
campaigns (main, before the politics layer):

| Measure | Table run 4 | Table run 5 (now) |
| --- | --- | --- |
| Winner | Axis 33%, Allies 45%, draw 22% | Axis 32%, Allies 48%, draw 21% |
| France falls in spring 1940 | 31% | 31% |
| First German offensive in the west | win 43%, loss 48% | win 42%, loss 50% |
| In the table: historical strength, Low Countries neutral | German win 40%, armistice 27% | German win 38%, armistice 27% |
| In the table: even strength, Low Countries already German | German win 25% | German win 23% |

Run 6 (engine PRs 112 and 114) was built but not merged: it was overtaken by the engine's next batch.

**Run 7** (Actions run 47921958289, main 515f4f6) takes in the engine's campaign marks retuned after round 13 (PR 135:
German win +58, decisive +83, Allied win +32, decisive +7, for dice and known results alike; the old known marks were
47/72/5/-20), air supply for cut-off armour (PR 129), Dutch ground passing to Germany for supply at the Dutch surrender
(PR 136), the quick battle's Meuse rule (PR 127) and AI PRs 125 and 130. On 400 campaigns with the politics layer:

| Measure | Table run 5 (main before this PR) | Table run 7 (now; seeds 1-400 / 401-800) |
| --- | --- | --- |
| Winner | Axis 36/37, Allies 45/44, draw 19/19 | Axis 39/42, Allies 42/37, draw 20/22 |
| France falls in spring 1940 | 28% | 34% / 35% |
| First German offensive in the west | win 42%, loss 49% (decisive loss 2%) | win 48% / 52%, loss 43% / 40% (decisive loss 2-3%) |
| In the table: historical strength, Low Countries neutral | German win 38%, armistice 27% | German win 48%, armistice 37% |
| In the table: even strength, Low Countries already German | German win 23%, decisive loss 3% | German win 7%, decisive loss 16% |
| In the table: Germany at 0.7 of history's strength | German win 7%, decisive loss 6% | German win 4%, decisive loss 46% |

The Allied marks rose much more than the German ones (+27 against +11), so a German offensive that stalls now counts
as a decisive Allied win far more often. That bites in the weak and second-try cells, which campaigns rarely reach;
at history's strength Germany wins more often than before, so France falls a little sooner and the Allies come back
inside the 30-45% band (they were at its top). Crisis duels stay within 25-75% (Spain's price 71% seed for seed, the
nearest the bound; the rest 36-50%); greedy Axis better than history in 55% of seeds, greedy Allies in 45%.

In the table itself, Germany at historical strength against neutral Low Countries now wins 39% of battles (run 3:
34%) and almost never loses decisively (3%, was 12%), so the 1940 disasters that let France march into Germany are
rarer. A second battle with the Low Countries already German got much harder: Germany wins 24% at even strength (was
50%), and French armistices fall from 44% to 30% of all battles. Allies slightly ahead overall.

What the table says about the battle itself (computer Germany on normal against computer Allies on easy, the
levels that came closest to history after engine PR 45):

Run 3's notes, kept for the comparison:

- At historical strength with the Low Countries still neutral, Germany wins 35% and France asks for terms in 33%
  (run 1: 46% and 43%; the engine's newer campaign AI is a little slower). At 1.45x Germany wins 74%; at 0.7x, 9%.
  Known results give the same odds as dice did in run 2, with fewer decisive Allied wins.
- With only the Netherlands gone Germany does best (61% at 1.0): the computer spends fewer turns in the north.
- French will matters: low will (3) gives an armistice in 52% of battles, high will (7) in 38%.
- Air power, which adds one order a turn to a side, makes little difference (Germany wins 45% / 49% / 50% at
  -1 / 0 / +1). The battle's computer gains little from extra orders.
- Banked cities (`bankedShare` 0.25 in `theatres.json`): the battle's score only counts places taken during it,
  so a quarter of the points of cities Germany already holds now count, lowering every score line (the known-results
  marks too). In run 1, with nothing banked, a battle with the Low Countries already German could never be won
  decisively. Now it can, and Germany wins 51% at 1.0: easier than the first battle, as it should be with Belgium's
  army gone.

Rebuilding the table: change `tools/v2/battle-table.json` (bump `run` to rebuild with no other change) and push on a
branch named `claude/v2-table-...` (other branches never start it), or run the "v2 battle outcome table" workflow by hand. It takes about 45 minutes on 12 GitHub machines. Then
`node tools/v2/fetch-table.mjs <run id> src/v2/data/battle-outcomes-france.json`. The sims print a warning when the
battle rules or France scenario changed since the table was built. Rebuild after any engine AI or rules change.

## Norway's ore, total war as a bet, and resolve for every power (economy step E3, December 2026)

**Norway.** Two new cards, both in 1940:

- *The Narvik ore route* (Germany, spring 1940): secure Norway (Germany takes both Norway regions, loses a third of
  its fleet and sends 2 infantry points north) or trust neutral Norway. The first draft spent the season's Major
  offensive on Norway; France then fell in spring 1940 only 10% of the time, so the cost became the 2 infantry points.
- *Mine the Leads* (Britain, spring to autumn 1940): mine Norway's coastal waters, which cuts the winter ore while
  Norway stays neutral, but Germany answers by taking Norway the next season 75% of the time; or respect Norway's
  neutrality.
- The Swedish ore is now cut only in **winter**, when it ships from Narvik (summer ore crosses the Baltic, which the
  Allies cannot reach), and costs Germany a tenth of its industry that season. The old summer check let the Soviet
  Baltic Fleet cut the ore in 83% of campaigns after Barbarossa. Now 25% of campaigns lose the ore at least one
  winter (0.3 seasons on average).

**Total war as a ramped bet** (`rules.mobilisation.total`): the switch costs 1 resolve at once; the first season pays
half the gain over war, full after that; each Major offensive lost at total war costs 1 extra resolve; total war
steps down only after a victory, and peace is gone once a power is at war. Total war no longer costs resolve every
season, only when a power loses ground without a victory (like war).

**Resolve for every power** (Rob's choice): Germany starts at 9, Italy at 6, the Soviet Union at 10 (Britain 7, France
5). Losing the capital costs Germany and Italy 3. Germany and the Soviet Union take half of each loss
(`willLossShare` 0.5 in the scenario): with full losses the Soviet Union broke in 47% of campaigns and Germany in 22%.
At 0 a power asks for terms; Germany collapsing ends the campaign as an Allied win.

**The computer goes to total war** (`rules.ai.totalWar`): Britain from spring 1940 (35% a season), France from spring
1940 (15%), Germany from summer 1940 (12%), Italy from spring 1941 (10%), never with resolve at or below a floor
(Germany 6). The Soviet Union goes to total war when invaded, as before.

400 campaigns with all eight cards and the new rules:

| Measure | Result | Target |
| --- | --- | --- |
| Winner | Axis 38%, Allies 41%, draw 22% | even |
| Germany at total war before 1942 | 55% | 40-70% |
| Britain at total war by autumn 1940 | 77% | over 60% |
| Germany asks for terms before 1942 | 7% | rare |
| Soviet Union asks for terms | 1% | rare |
| Italy asks for terms | 6% | |
| France falls in spring 1940 | 27% | |

Germany breaks only in campaigns it had already lost: in all 26 of 400, its 1940 offensive failed, France
counter-attacked into Germany, and without German resolve 24 of them still end as Allied wins by 30 to 115 Industry
(the other two: one Allied collapse win, one British peace). The winner shares are the same with or without it.

| Card | Always option a wins | Always option b wins | a does better seed for seed |
| --- | --- | --- | --- |
| Deliveries to Stalin | Deliver 35% | Hold back 37% | 51% |
| Guarantee Romania | Guarantee 37% | Stay out 37% | 49% |
| The Narvik ore route | Secure Norway 39% | Trust Norway 37% | 54% |
| Mine the Leads | Mine 43% | Respect 43% | 44% |
| Plunder or harness France | Plunder 38% | Harness 37% | 53% |
| Stand down or expand for the East | Stand down 36% | Expand 39% | 48% |
| Britain's gold | Spend 44% | Save 43% | 51% |
| Evacuate the factories | Evacuate 43% | Hold 44% | 49% |

## The quartermaster and new armies at the front (economy step E4, December 2026)

`src/v2/quartermaster.ts` spends a power's IP to a priority: balanced (the computer's usual mix), panzers (armour for
three points in four with oil, an air point in four) or defence (infantry, and a fort where the enemy presses
hardest). Refits come first. Each purchase comes with a ghost, where and when it arrives, and `placementOptions` lists
where the player may move it. The computer now spends through the quartermaster at the balanced priority: 200
campaigns came out identical seed for seed to the old spending code.

New army groups and air fleets now form in any region the power holds in supply, not only at home
(`rules.newUnitsAt` 'held'); the quartermaster puts them at the front region where the enemy next door most outweighs
what is there. Most new strength goes onto existing units, so this barely moves the war: 400 campaigns give Axis 38%,
Allies 41%, draw 22% (38 / 40 / 22 before). It also lets Britain form air fleets in Egypt and Malta, the first half of
the route to bombing Ploiesti from Greece.

## Bombers on Ploiesti (economy step E3, December 2026)

Romania's oil is the second lifeline the enemy can cut: British air strength of 2 or more within 2 regions of Romania,
in Allied ground, stops it for the season while Romania is in the Axis (`resources.oil.bombing` in the scenario).
Germany then has oil only from Stalin; Italy has none. The oil line shows the threat a season ahead (bombers that can
fly to a base in range) and the cut from the base. The computer sends a bomber fleet to a base in range and values
taking a base the enemy bombs its oil from, as Germany took Greece in April 1941.

In 400 computer campaigns the oil is bombed in 5%, all from Allied armies that have broken into Austria or northern
Italy. The historical case, bombers from Greece, does not happen yet, for two reasons outside the economy:

- Greece never enters the war before Germany takes it in one season (late 1941, 14% of campaigns). Italy's invasion
  of October 1940, which brought Greece in and British squadrons with it, belongs to the politics step.
- British air cannot reach the Mediterranean once France has fallen: air hops only between friendly coasts, and new
  air appeared in Britain. Step E4 lets new air form in Egypt or Malta, a hop from Greece.

Winner shares do not move (Axis 38%, Allies 40%, draw 22%).

## Economic cards and a fix to the computer's dice (economy step E2, part 1, December 2026)

**The computer's dice were lopsided.** `hashRandom`, the small dice the computer uses for its mood and its target
jitter, returned numbers from -0.5 to 0.5 instead of 0 to 1 (a signed number read as unsigned). Its mood each season
was always on the bold side and every target's value was shaded down. Fixed in `src/v2/random.ts`. On its own, the
fix made the computer cautious (Axis 22%, Allies 32%, draw 46%; France fell in spring 1940 only 10% of the time), so
the two mood baselines in `v2-rules.json` moved down by one mood swing to keep the average temper they had been tuned
at: `holdRatio` 0.65 to 0.45, `majorMinWin` 0.45 to 0.40. That gives Axis 37%, Allies 36%, draw 28% with no cards,
and France falls in spring 1940 in 22%.

**Two cards so far.** Each card's two options are worth about the same in IP over the seasons they last, so a card
changes the shape of a war, not who is favoured:

- *Plunder or harness France*: the share of occupied France's industry Germany draws, normally a half. Plunder starts
  at 0.7 and falls 0.1 a season to 0.2; harness starts at 0.3 and grows 0.1 a season to 0.7. They cross after five
  seasons, so plunder pays for a war in 1941, harness for a long one.
- *Stand down or expand for the East*: four infantry points go home for +2 IP a season over four seasons, or Germany
  pays 3 IP a season for four seasons for two infantry points next season and two armour points the season after,
  in Poland and East Prussia.

400 campaigns with the cards: Axis 39%, Allies 37%, draw 24%; Axis industry against history median 0 (middle half -9
to +4). Plunder or harness is dealt in 96% of campaigns (the computer plunders 43%), the East card in 74% (stands down
25%; history expanded).

**Always one option against always the other**, 300 campaigns each on the same seeds (`-- --duel all --n 300`):

| Card | Always option a wins | Always option b wins | a does better seed for seed |
| --- | --- | --- | --- |
| Plunder or harness France | Plunder 37% | Harness 35% | 52% |
| Stand down or expand for the East | Stand down 34% | Expand 38% | 45% |

Both inside the design's bar (no option better in more than about three seeds in four).

## Britain's gold and the Soviet factories (economy step E2, part 3, December 2026)

- *Britain's gold* (every season until Lend-Lease, while gold is left): Britain starts with 12 IP of gold, and until
  Lend-Lease its imports cost 1 gold a season. With no gold left, the 3 IP of imports stop until Lend-Lease begins.
  Lend-Lease begins in winter 1940, spring 1941 or summer 1941, drawn from the campaign seed and not shown. Spending
  gives +3 IP now from the reserve.
- *Evacuate the factories* (every season the Soviet Union is at war with industry the enemy can reach): the two richest
  threatened regions pay nothing this season. From the next season, three quarters of their industry pays the Soviet
  Union from the east wherever the front goes, and whoever holds the regions gets a quarter. The design asked for two
  seasons out and slower Soviet rail. Here it is one season out and no rail cost, because the campaign ends in winter
  1941: with two seasons out, the evacuated factories would barely restart before the end.

400 campaigns with all six cards: Axis 33%, Allies 41%, draw 26%; median Axis industry against history 0. Britain's
gold runs out before Lend-Lease, stopping its imports for at least a season, in 43% of campaigns (65% are out of gold
by the season Lend-Lease begins; history target 55-80%). The Soviet Union evacuates in 76% of the games where it is
offered (target over 70%). Neither the computer nor Britain ever goes to total war yet (targets 40-70% and over 60%):
total war as a bet is step E3.

| Card | Always option a wins | Always option b wins | a does better seed for seed |
| --- | --- | --- | --- |
| Deliveries to Stalin | Deliver 33% | Hold back 35% | 47% |
| Guarantee Romania | Guarantee 31% | Stay out 32% | 53% |
| Plunder or harness France | Plunder 33% | Harness 31% | 52% |
| Stand down or expand for the East | Stand down 33% | Expand 30% | 52% |
| Britain's gold | Spend 40% | Save 44% | 48% |
| Evacuate the factories | Evacuate 42% | Hold 42% | 50% |

Evacuation rarely changes who wins within the campaign's last three seasons; it will matter more once the war runs
past 1941.

## Stalin's trade and Romania's oil (economy step E2, part 2, December 2026)

- *Deliveries to Stalin* (each winter of the pact): a year's trade agreement. Soviet grain and oil bring Germany 3 IP
  a season. Delivering on time costs 2 IP a season and gives the Soviet Union 1. Holding back pays nothing, but from
  the second season Stalin may suspend deliveries (35% a season). After that Germany loses 3 IP a season and Soviet
  oil until the year is out. The agreement ends at war.
- *Guarantee Romania* (summer or autumn 1940, before France's fall brings Romania in): guaranteeing makes Romania
  Axis at once, moves 2 German infantry points into Romania's army, and Stalin's price rises by 1 IP a season for a
  year. Staying out costs nothing, but the next season the Soviet Union takes Romania and its oilfields 35% of the time.
  The Danube event now needs only Hungary to be neutral, so a guaranteed Romania does not keep Hungary out.

400 campaigns with all four cards: Axis 32%, Allies 43%, draw 25%; median Axis industry against history -1. The
computer delivers on time in 71% of games (history target 60-85%) and guarantees Romania in 63% (target 50-80%).

| Card | Always option a wins | Always option b wins | a does better seed for seed |
| --- | --- | --- | --- |
| Deliveries to Stalin | Deliver 32% | Hold back 35% | 52% |
| Guarantee Romania | Guarantee 32% | Stay out 32% | 51% |
| Plunder or harness France | Plunder 33% | Harness 31% | 54% |
| Stand down or expand for the East | Stand down 33% | Expand 32% | 49% |

With Soviet imports at 2 IP instead of 3, delivering on time was the weaker choice (Germany won 30% against 38%) and
the war leaned to the Allies, so the trade is worth 3.

## Lifelines in AI campaigns (economy step E1, December 2026)

The new lifelines view, on 60 AI-vs-AI campaigns (`tools/v2/sims.ts` now prints a line for it):

| Lifeline | Campaigns cut at least once | Seasons cut, average |
| --- | --- | --- |
| Swedish ore | 83% | 0.8 |
| Romanian oil | 5% | 0.1 |
| Soviet trade | 92% | 1.3 |
| Atlantic convoys | 0% | 0 (the shipping track is fixed until the sea war) |

Germany runs out of oil in 5% of campaigns. Soviet trade ends with Barbarossa, as in 1941. The ore cut is a rules quirk to fix in step E3: in autumn 1941 the Soviet Baltic Fleet "dominates" the Baltic in most campaigns (26 of 30 traced), so the summer route closes. In 1941 that fleet was bottled up at Kronstadt and Leningrad by German and Finnish minefields from late August, and the ore kept coming. The Royal Navy shows up as a threat to the winter route (North Sea) every winter, which is right: that was the point of the Allied plans for Narvik.

## What was wrong

1. The computer spent Germany's one Major offensive a season on Luxembourg, because it ranked attacks by odds
   alone. It never massed on the Soviet border, so Barbarossa never happened.
2. Britain could not ship troops anywhere, so its money sat in England as idle armies.
3. Italy and the Soviet Union banked their income while neutral and spent it all at once on entering the war.
4. With no randomness until battles, all 20 campaigns followed one path, and any small change to a setting
   flipped every campaign at once.
5. Nothing made Barbarossa a summer job, and the Balkans, Finland and the Baltic states could only change
   sides by conquest, so the Axis could never match its real December 1941 position.

## What changed

Rules (all values in `src/v2/data/v2-rules.json`):

- **Rail moves**: away from the fighting, land units travel up to 3 regions (`movement.rail`).
- **Sea lift**: each side ships 2 land units a season between friendly ports, through seas the enemy fleet
  does not dominate (`movement.seaLift`).
- **Weather**: attacks into the Soviet Union and the north lose punch in autumn mud (x0.85), winter (x0.5)
  and spring thaw (x0.75); everywhere else winter is x0.85. The Red Army and the Finns are used to it.
- **Surprise**: a neutral invaded this season defends at half strength (Belgium 1940, the USSR 1941).
- **Barbarossa**: from summer 1941 Germany, like the Soviet Union, launches two Major offensives a season.
  This is a design change worth a look: the design doc gave the second one to the USSR only.
- **Combat noise** 0.5 to 0.65, so a 2:1 attack is likely but not certain to be decisive.
- **Draw margin** 4 to 2 Industry points either side of history.

Scenario (`src/v2/data/v2-start-1939.json`):

- Phoney War: the German computer waits for spring 1940, like the Allies.
- The Meuse crossings and Belgium cost France 1 will each when they fall (from the design doc's will table).
- Scripted politics until phase 2's neutral lean tracks: the Soviet Union takes the Baltic states in
  summer 1940 under the pact; Hungary and Romania join the Axis once France is beaten, Bulgaria in 1941;
  Finland joins when the Soviet Union is at war; the USSR goes to total war when invaded.
- Alsace-Lorraine (`france_east`) added to the real December 1941 Axis position, since the armistice terms
  hand it to Germany, as happened.
- War aims for the computer: Germany values France and the Low Countries three times over in 1940, the
  Soviet Union two and a half times from summer 1941.

Computer opponent (`src/v2/ai.ts`, knobs under `ai` in the rules file):

- Ranks attacks by expected payoff: the region's worth times the chance of taking it, plus the likely trade
  in losses, minus the will a failed Major costs. A target a minor attack would take anyway does not get the
  Major.
- Gathers troops and air for its Majors from regions that can spare them, leaves a garrison behind, keeps
  threatened capitals held, stages armies on a border three seasons before a planned invasion, ships troops
  by sea and moves fleets to contest seas next to its coasts.
- Neutral great powers arm at home while they wait.
- A season-to-season mood swing on how bold each side is (`ai.moodSwing`) keeps campaigns apart. Without
  it the results jump around with tiny setting changes; with it they move smoothly, so tuning works.

## Known gaps

- Combat outside France 1940 is still the placeholder auto-resolve; other theatres get their own battle and
  table later. A repeat France battle still starts the Germans at the 1940 border.
- No invasions across the sea, so Britain cannot fall to Sea Lion and Norway cannot be reached; Britain makes
  peace in about 1% of campaigns, through lost battles.
- The Soviet computer piles new armies into Moscow and sometimes leaves Kiev thin.
- `tests/v2/balance.test.ts` guards wide bands (France falls in 1940 in at least half of 60 campaigns, each
  side wins 15% to 60%) so a change that breaks the war fails CI.
