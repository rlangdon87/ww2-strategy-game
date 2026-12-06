# WW2 Strategy Game

A turn-based WW2 strategy game that runs in the browser. Version 1 is a replayable Battle of France (1940) played against the computer. This first build is a small **test battle** that proves the rules engine: movement, combat with odds shown up front, supply, fog of war and victory points. For now both sides are played by people taking turns on one device; the computer opponent comes next.

## Changing the balance

Most of the game is set by two data files. Edit them and reload; no code changes needed.

- `src/data/rules.json`: terrain costs and defence bonuses, unit strengths and speeds, quality ratings, supply range and penalties, and the combat results table.
- `src/data/test-scenario.json`: the map (one character per hex), places worth victory points, the units and where they start, reinforcements, and the scoring thresholds.

## Running it

```
npm install
npm run dev     # play locally at the address it prints
npm test        # rules tests
npm run build   # build the site into dist/
```

## How the code is organised

- `src/engine/`: the rules, with no screen code (hex grid, movement, supply, combat, turn flow, scoring).
- `src/ui/`: the map and side panel drawn in the browser.
- `tests/`: automated tests for the rules.
