// The second guided battle (round 11.3): Gembloux as the Allies. The screens side of it: the beat data only uses
// words the coach runner knows, and the moment the hidden reserve pays off shows in the replay and on the Since card.
import { describe, expect, it } from 'vitest';
import { GUIDED_ALLIES_ID, SCENARIOS, hasGuidedAllies } from '../src/ui/scenarios';
import { runAiTurn } from '../src/engine/ai';
import { newGame, nextPhase, playInitiative, score } from '../src/engine/game';
import type { GameState, Unit } from '../src/engine/types';
import { SPOT_WORDS, WAIT_WORDS, type GuideBeat } from '../src/ui/guide';
import { buildReplay, buildSince, snapSince } from '../src/ui/clarity';
import { scoreRows } from '../src/ui/panels';

const entry = SCENARIOS.find((s) => s.id === GUIDED_ALLIES_ID);
const U = (g: GameState, id: string): Unit => g.units.find((u) => u.id === id)!;

describe.skipIf(!hasGuidedAllies())('guided Allied battle on screen', () => {
  const world = entry!.make();
  const scn = world.scenario as typeof world.scenario & { combat?: 'known'; guide: GuideBeat[]; units: { id: string; reserve?: boolean }[] };

  // Turn 1 as the coach walks it (blow the Leuven bridge), then the scripted German turn, as the UI runs it.
  function germanTurn() {
    const g = newGame(world, 1940, { side: 'german', difficulty: 'easy' }, { allied: scn.plans!.allied[0].id }, { combat: scn.combat ?? 'known' });
    for (const d of scn.units) if (d.reserve && U(g, d.id).reserveSet === undefined) U(g, d.id).reserveSet = 0; // the UI's shim
    playInitiative(world, g, 'blow', U(g, 'a-l-3div').hex);
    while (g.side === 'allied') nextPhase(world, g);
    const before = scoreRows(world, g);
    const snap = snapSince(world, g, 'allied', before, score(world, g).total);
    const rep = runAiTurn(world, g, 'easy');
    return { g, snap, rep };
  }

  it('is hidden from the picker and uses only spot and wait words the coach knows', () => {
    expect(entry!.hidden).toBe(true);
    for (const b of scn.guide) {
      if (b.spot?.ui) expect(SPOT_WORDS, `${b.id} spot`).toContain(b.spot.ui);
      expect(WAIT_WORDS, `${b.id} wait`).toContain(b.wait.split(':')[0]);
    }
  });

  it('the Since card gives the reserve its own line, and no line about the reserve itself or warnings', () => {
    const { g, snap, rep } = germanTurn();
    const since = buildSince(world, g, snap, scoreRows(world, g), score(world, g).total, rep.logFrom, rep.moves, (t) => `T${t}`);
    const res = since.lines.find((l) => l.kind === 'reserve');
    expect(res?.title).toBe('Your hidden reserve joined');
    expect(res?.text).toMatch(/^3e DLM.* backed up .+: the attack on Gembloux was beaten off$/);
    expect(since.lines.some((l) => /3e DLM/.test(l.title))).toBe(false);
    expect(since.lines.some((l) => l.kind === 'watch')).toBe(false);
    // The attack over the blown Dyle was beaten off too (known results say "Known result", not a roll).
    expect(since.lines.some((l) => l.kind === 'held' && /beaten off/.test(l.text))).toBe(true);
  });

  it('the replay shows the reserve coming out of hiding, from where it waited', () => {
    const { g, snap, rep } = germanTurn();
    const seen = new Set(g.units.filter((u) => u.side === 'german').map((u) => u.id));
    const steps = buildReplay(world, g, 'allied', rep.logFrom, rep.moves, seen, snap);
    const step = steps.find((s) => s.title === 'Hidden reserve revealed');
    expect(step?.caption).toMatch(/^3e DLM.* joins the defence of .+ at Gembloux\. The enemy did not know it was there\.$/);
    expect(step?.from).toEqual(snap.units.find((u) => u.id === 'a-l-3dlm')!.hex);
  });
});
