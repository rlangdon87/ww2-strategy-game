# AI lab report (2026-12-06)

A prototype of a smarter computer opponent, in new files only, behind a switch. Nothing in the game changes until the build thread wires it in.

## What is here

- `src/ai-lab/ai2.ts`: a copy of `src/engine/ai.ts` with the changes marked `LAB:`. Tuning knobs are in the `LAB` object.
- `src/ai-lab/index.ts`: the switch. `runAiTurnFor('old' | 'new', world, state, difficulty)`. `DEFAULT_AI` is `'old'` for now.
- `tests/ai-lab.test.ts` and `tools/ai-lab-sims.mjs`: AI-vs-AI sims on all cores, with the AI picked for each side separately.
  - `node tools/ai-lab-sims.mjs 40 quick` runs all four pairings (old-old, new-old, old-new, new-new).
  - `node tools/ai-lab-sims.mjs 4 campaign hard new-new` runs one pairing.
  - `LAB_SET='{"alliedHandMoves":6}'` tries other knob values without editing code.
- `tests/ai-lab-smoke.test.ts`: the lab AI plays whole quick battles, mixed with the old AI (runs in `npm test`).

## Changes (from round 9 review notes)

1. **Advance after combat checks exposure** (AI specialist). The AI weighs what the empty hex is worth (a city, a river crossing, ground toward the objective) against the counterattack the unit would face there, then picks the best unit to advance, or none.
2. **Allied counter-plan** (AI specialist). Once the German plan is revealed and GQG's doubt is over (after turn 3), the plan's target cities pull the Allied reserves 2.5 times harder. Allied tanks take blocking positions ahead of the panzers.
3. **Allied command friction** (staff officer). Each turn the Allies get a budget of deliberate counterattacks: 1 on turns 1 to 3, then 2 (one more on Hard). Attacking a solid enemy needs one more good result in six. Units far from the fighting redeploy 1 at a time on turns 1 to 3, then 3 a turn. Hitting a cut-off, lone or disrupted unit is always allowed, because that needs no orders.
4. **German Schwerpunkt**. Attacks near the plan's objective come first, and the objective itself may be attacked at one notch worse odds.
5. **Two knobs left off by default** (sims showed they cost strength):
   - `saveOrders` saves Stuka and Schwerpunkt for the Sedan assault.
   - `setPieceBonus` puts pontoons, Stuka and Schwerpunkt on the objective.

## Results (normal difficulty; quick 160 games per pairing, campaign 36)

Score = German points minus Allied points. Quick: Germany wins at +6, the Allies at +2 or less. Campaign: Germany wins at +32, the Allies at 0 or less.

| Pairing (German v Allied) | Quick avg | Quick G / D / A wins | Campaign avg | Campaign G / D / A wins | Allied attacks per campaign |
| --- | --- | --- | --- | --- | --- |
| old v old (today) | 3.8 | 38 / 29 / 33% | 17.7 | 47 / 22 / 31% | 33 |
| new v old | 3.6 | ~34 / 31 / 35% | 19.6 | 47 / 22 / 31% | 34 |
| old v new | 4.4 | 41 / 33 / 26% | 28.3 | 56 / 22 / 22% | 27 |
| new v new | 3.8 | 39 / 26 / 35% | 29.1 | 64 / 19 / 17% | 28 |

Hard, campaign, old v old: avg 21.2, with Sedan at median turn 4.

**What this means**
- **The new German AI is about as strong as the old one.** It is a little better in the campaign (+1.9) and level in the quick battle. All of that is within noise. The exposure check and the Schwerpunkt focus didn't add measurable strength.
- **The new Allied AI is more historical and easier to beat.** It makes about 20% fewer counterattacks and doesn't throw units away. It also inflicts fewer German losses: in the campaign, Germany loses 35 steps against today's 44.
  - The counter-plan doesn't make up the difference. In the campaign, German wins rise from 47% to 56-64%. In the quick battle, Allied wins fall from 33% to 26%.
  - If the new AI is switched on, the campaign win thresholds need a retune. The new v new average is +29, against +18 today.
- **Historical pace hardly moves.**
  - Sedan: the median capture turn stays at turn 4 (target 2 to 3). Turning on `saveOrders` and `setPieceBonus` brings Sichelschnitt's Sedan to turn 3, but costs about 2 points in German strength.
  - The sea: Abbeville is taken in only about 25% of campaigns, and late (median turn 9 to 12). The tempo bonus (Abbeville by turn 5) is never won.

## Why pace is a rules problem, not an AI problem

Traces of Sichelschnitt games show the cause:
- **Sedan.** Even with Blitz on turn 1, XIX Panzer can get no closer than 2 hexes from Sedan. Orders are played before movement, so on turn 2 the pontoon can't be laid on the Sedan river edge, and the Stuka can only hit a defender already in sight. A turn-2 Sedan is out of reach for the AI under the current rules.
- **After Sedan.** Allied units surround the bridgehead, and zones of control leave XIX able to reach only 2 or 3 hexes for several turns. No movement scoring gets it out. Only combat does.
- **Allied hand moves tested.** I tried the round 11 design's limit of 6 Allied hand moves a turn, as AI behaviour (`alliedHandMoves: 6`). German wins jumped to 78%, but the drive to the sea was no faster.

So the pace fix needs rules from the build thread. For example:
- let the pontoon target a river hex within 2 of the unit, or allow it after movement;
- give panzers a breakout from zones of control in the exploit phase;
- land the round 11 Allied command delay.

## Suggested next steps for the build thread

1. Wire `runAiTurnFor` in where the game calls `runAiTurn`, with a setting (for example "Computer: classic / experimental").
2. Keep `'old'` as the default until the thresholds are retuned against new v new, or until the Allied friction knobs are eased. `alliedSolidOddsExtra: 0` and an Allied budget of 3 are the first things to try.
3. When round 11's Allied command delay lands as a rule, set the lab's own friction knobs to off (budget 99, redeploy 99) so the friction isn't counted twice.
