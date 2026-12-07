// Round 11.0: the start screen's combat setting, what-ifs and commander pick; the known-results planner, result
// card and reserves on screen; win marks that follow the setting; challenge links that carry the options.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import { knownForecast } from '../src/engine/combat';
import { type Hex, neighbors } from '../src/engine/hex';
import type { GameState, Unit } from '../src/engine/types';
import { type UI, goalOf, isKnownGame, marks } from '../src/ui/core';
import { commanderCard, optionsLine, pickOptions, renderSetupExtras, signatureMoment } from '../src/ui/options';
import { ZONES, knownBody, meaning, reserveButton, reservePill, revealHtml, zoneOf, zoneTrack } from '../src/ui/known-ui';
import { challengeUrl, parseChallenge } from '../src/ui/challenge';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
};

const quick = SCENARIOS.find((s) => s.id === 'sedan-1940')!;
const campaign = SCENARIOS.find((s) => s.id === 'france-1940')!;
const world = quick.make();
const gPlan = world.scenario.plans!.german[1].id;
const vsAllies = { side: 'allied' as const, difficulty: 'normal' as const };
const known = (seed = 11) => newGame(world, seed, vsAllies, { german: gPlan, allied: 'auto' }, { combat: 'known' });
const dice = (seed = 11) => newGame(world, seed, vsAllies, { german: gPlan, allied: 'auto' }, { steadyLuck: false });
const uiFor = (game: GameState | null, extra: Partial<UI> = {}) => ({ world, game, trail: {}, attackers: new Set(), ...extra }) as unknown as UI;
const pick = (p: Partial<UI['pick']>): UI['pick'] => ({ scn: 'sedan-1940', side: 'german', difficulty: 'normal', ...p });

// Three German units next to an Allied one, German combat phase (as the shot scripts do).
function setUp(g: GameState): { atk: Unit[]; foe: Unit } {
  const at = (h: Hex) => g.units.find((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1]);
  const ids = ['g-xix', 'g-xli', 'g-xiv'];
  for (const foe of g.units.filter((u) => u.side === 'allied' && u.onMap && !world.rules.unitTypes[u.type].hq)) {
    const free = neighbors(foe.hex, world.cols, world.rows).filter((h) => !at(h) && world.terrain[h[1]][h[0]] !== '~');
    if (free.length < 3) continue;
    ids.forEach((id, i) => { g.units.find((u) => u.id === id)!.hex = free[i]; });
    g.side = 'german'; g.phase = 'combat';
    return { atk: ids.map((id) => g.units.find((u) => u.id === id)!), foe };
  }
  throw new Error('no target');
}

describe('start screen options', () => {
  it('dice is the default; steady luck goes only with dice', () => {
    expect(pickOptions(pick({}))).toEqual({ combat: 'dice', steadyLuck: false });
    expect(pickOptions(pick({ difficulty: 'easy' }))).toEqual({ combat: 'dice', steadyLuck: true });
    expect(pickOptions(pick({ combat: 'known', steady: true }))).toEqual({ combat: 'known', steadyLuck: false });
  });

  it('what-ifs and the commander go to newGame by id, the commander on the computer side', () => {
    const o = pickOptions(pick({ whatIfs: ['grounded'], cmdr: 'georges' }));
    expect(o.whatIfs).toEqual(['grounded']);
    expect(o.commanders).toEqual({ allied: 'georges' });
    expect(pickOptions(pick({ side: 'allied', cmdr: 'guderian' })).commanders).toEqual({ german: 'guderian' });
    expect(pickOptions(pick({ side: 'both', cmdr: 'georges' })).commanders).toBeUndefined();
    const g = newGame(world, 3, vsAllies, { german: gPlan, allied: 'auto' }, o);
    expect(g.options?.whatIfs).toEqual(['grounded']);
  });

  it('known results hides the luck row and shows the commanders and what-ifs', () => {
    const d = renderSetupExtras(uiFor(null, { pick: pick({}) }));
    expect(d).toContain('data-luck="steady"');
    const k = renderSetupExtras(uiFor(null, { pick: pick({ combat: 'known', whatIfs: ['grounded'] }) }));
    expect(k).not.toContain('data-luck=');
    expect(k).toContain('data-combat="known"');
    for (const c of world.scenario.commanders!.allied!) expect(k).toContain(`data-cmdr="${c.id}"`);
    for (const w of world.scenario.whatIfs!) expect(k).toContain(`data-whatif="${w.id}"`);
    expect(k).toMatch(/What-ifs · 1 on/);
    expect(k).toContain('<details class="setup-row whatifs" open');
  });
});

describe('win marks follow the setting', () => {
  it('known games use scenario.scoring.known, dice games the usual marks', () => {
    expect(isKnownGame(known())).toBe(true);
    expect(isKnownGame(dice())).toBe(false);
    expect(marks(world, dice()).germanVictoryAt).toBe(world.scenario.scoring.germanVictoryAt);
    expect(marks(world, known()).germanVictoryAt).toBe((world.scenario.scoring as any).known.germanVictoryAt);
  });

  it('the goal text says the marks of this game', () => {
    const S = world.scenario.scoring as any;
    expect(goalOf(world, dice(), 'german')).toBe(world.scenario.sides.german.goal);
    expect(goalOf(world, known(), 'german')).toContain(`+${S.known.germanVictoryAt}`);
    expect(goalOf(world, known(), 'german')).not.toContain(`+${S.germanVictoryAt} `);
    const cw = campaign.make();
    const cg = newGame(cw, 5, vsAllies, undefined, { combat: 'known' });
    const want = (cw.scenario.scoring as any).known.alliedVictoryAt;
    expect(goalOf(cw, cg, 'allied')).toContain(`${want < 0 ? '−' : '+'}${Math.abs(want)} points or less`);
  });
});

describe('known-results planner', () => {
  it('shows one result on the track, with the strength and what the enemy may hide', () => {
    const g = known();
    const { atk, foe } = setUp(g);
    const kf = knownForecast(world, atk, foe, g, { viewer: 'german' })!;
    expect(kf).toBeDefined();
    const track = zoneTrack(kf, 'german');
    expect(track.match(/class="kz /g)).toHaveLength(ZONES.length);
    expect(track).toContain('kz cur');
    expect(track.split('class="kz ')[zoneOf(kf.result) + 1].startsWith('cur')).toBe(true);
    expect(zoneTrack(kf, 'allied')).toContain('atk-allied');
    const body = knownBody(uiFor(g), kf, atk, foe, { styles: '', arms: '', foot: '', why: '' });
    expect(body).toContain(kf.word);
    expect(body).toContain('kn-str');
    expect(meaning(world, g, kf, atk, foe).length).toBeGreaterThan(10);
  });

  it('dice games have no known forecast', () => {
    const g = dice();
    const { atk, foe } = setUp(g);
    expect(knownForecast(world, atk, foe, g, { viewer: 'german' })).toBeUndefined();
  });

  it('every result has a zone and a sentence', () => {
    const g = known();
    const { atk, foe } = setUp(g);
    for (const r of ['AL', 'NE', 'DR', 'DL', 'DLR', 'DL2', 'DB'] as const) {
      expect(zoneOf(r)).toBeGreaterThanOrEqual(0);
      expect(meaning(world, g, { result: r, outcome: 'hurt', pursuit: 1 }, atk, foe)).toMatch(/\.$/);
    }
  });
});

describe('result card', () => {
  const base = { known: true, roll: 0, result: 'DB', attackerIds: [], text: '', headline: '' } as any;
  it('turns the ? over when a hidden reserve joined', () => {
    const g = known();
    const h = revealHtml(world, g, { ...base, reserve: { hadRisk: true, joined: true, hidden: true, name: '3e DCR', from: [24, 38] }, at: [23, 36] });
    expect(h).toContain('kn-q');
    expect(h).toContain('3e DCR');
    expect(h).toMatch(/hidden reserve was waiting/);
    expect(h).toMatch(/from the (north|south|east|west)/);
  });
  it('says when nothing came, and when something hidden changed the result', () => {
    const g = known();
    expect(revealHtml(world, g, { ...base, reserve: { hadRisk: true, joined: false, hidden: false } })).toMatch(/No reserve came/);
    expect(revealHtml(world, g, { ...base, reserve: { hadRisk: false, joined: false, hidden: false } })).toBe('');
    const changed = revealHtml(world, g, { ...base, result: 'DR', said: 'DB', reserve: { hadRisk: true, joined: false, hidden: false } });
    expect(changed).toMatch(/The planner showed <b>Broken<\/b>/);
    expect(changed).not.toMatch(/exactly what the planner showed/);
    expect(revealHtml(world, dice(), { ...base, known: false })).toBe('');
  });
});

describe('reserves on screen', () => {
  it('the plate offers a reserve in known games only, never for headquarters', () => {
    const g = known();
    g.side = 'german'; g.phase = 'command';
    const pz = g.units.find((u) => u.id === 'g-xix')!;
    const hq = g.units.find((u) => u.side === 'german' && u.onMap && world.rules.unitTypes[u.type].hq)!;
    expect(reserveButton(world, g, pz)).toContain('data-action="reserve"');
    expect(reserveButton(world, g, hq)).toBe('');
    const d = dice(); d.side = 'german'; d.phase = 'command';
    expect(reserveButton(world, d, d.units.find((u) => u.id === 'g-xix')!)).toBe('');
  });
  it('the pill counts the enemy reserves and yours', () => {
    const g = known();
    expect(reservePill(uiFor(g))).toMatch(/yours \d+ of \d+/);
    expect(reservePill(uiFor(dice()))).toBe('');
  });
});

describe('the enemy commander', () => {
  it('the card names him, his style and his signature move; the options line names the setting', () => {
    const g = newGame(world, 9, vsAllies, { german: gPlan, allied: 'auto' }, { combat: 'known', commanders: { allied: 'georges' }, whatIfs: ['grounded'] });
    const c = world.scenario.commanders!.allied!.find((x) => x.id === 'georges')!;
    const card = commanderCard(world, g);
    expect(card).toContain(c.name);
    expect(card).toContain(c.signature.name);
    const line = optionsLine(world, g);
    expect(line).toContain('Known results');
    expect(line).toContain(world.scenario.whatIfs!.find((w) => w.id === 'grounded')!.name);
    expect(commanderCard(world, newGame(world, 9, undefined, undefined, { combat: 'dice' }))).toBe('');
  });
  it('the Since card shows a signature move from the log, matched on the id', () => {
    const g = newGame(world, 9, vsAllies, { german: gPlan, allied: 'auto' }, { commanders: { allied: 'georges' } });
    const c = world.scenario.commanders!.allied!.find((x) => x.id === 'georges')!;
    const from = g.log.length;
    expect(signatureMoment(world, g, from)).toBe('');
    g.log.push({ turn: 1, side: 'allied', text: 'renamed in data', tag: 'signature', commander: 'georges' } as any);
    const m = signatureMoment(world, g, from);
    expect(m).toContain(c.signature.name);
    expect(m).toContain(c.name);
  });
});

describe('challenge links carry the options', () => {
  it('known results, what-ifs and the commander survive the link', () => {
    const c = { scn: 'sedan-1940', side: 'german' as const, seed: 99, plan: gPlan, diff: 'normal' as const, steady: false, combat: 'known' as const, whatIfs: ['grounded', 'b1-fuelled'], cmdr: 'georges' };
    const url = challengeUrl(c, 'https://example.test/');
    expect(parseChallenge(new URL(url).search)).toEqual(c);
  });
  it('unknown what-if or commander ids make the link invalid', () => {
    const ok = `battle=sedan-1940&side=german&seed=5&diff=easy&luck=plain&plan=${gPlan}`;
    expect(parseChallenge(`?${ok}&whatif=grounded`)).not.toBeNull();
    expect(parseChallenge(`?${ok}&whatif=martians`)).toBeNull();
    expect(parseChallenge(`?${ok}&cmdr=napoleon`)).toBeNull();
    expect(parseChallenge(`?${ok}&cmdr=georges`)?.cmdr).toBe('georges');
  });
});
