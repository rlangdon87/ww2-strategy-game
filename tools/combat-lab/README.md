# Combat lab (design prototype)

AI-vs-AI sims for the combat rethink design ("battles decided by decisions, not dice"). Nothing here changes the
game: `run.mjs` bundles the engine with esbuild and edits `src/engine/combat.ts` and `game.ts` in memory only.

Modes (per config in a spec):
- `dice`: today's game (odds band, shifts, one d6 after you commit). The baseline.
- `known`: no die. The final odds band gives one result, its lower or upper half by the exact strength ratio
  (ladder in `harness.ts`, KNOWN_LADDER).
- `fortune`: each side's dice are rolled into a tray at the start of its turn; each attack spends the lowest die
  that takes the hex (the AI sees its tray when it plans).
- `fog: true`: the defender's reserve is hidden from the attacker's forecast until probed.
- `flags`: `resCap` one reserve per HQ in supply (nearest the front), `resOnlyIfGive` a reserve only joins an
  attack that would succeed without it, `softCap` attack bonuses past the third count half.

Run: `node tools/combat-lab/run.mjs tools/combat-lab/specs/quick.json` then
`node tools/combat-lab/report.mjs combat-lab-out/quick.jsonl`. Big batches: list spec files in `specs/ci.txt`
and push; the "Combat lab" workflow plays them on 12 machines; `node tools/combat-lab/fetch.mjs <run id>` pulls
the results from the logs. Design doc: /mnt/project-files/designs/combat-rethink/ (project files).
