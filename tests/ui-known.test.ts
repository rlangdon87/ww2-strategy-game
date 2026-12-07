// Round 11.0: the start screen's combat setting, what-ifs and commander pick; the known-results planner, result
// card and reserves on screen; win marks that follow the setting; challenge links that carry the options.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import { knownForecast } from '../src/engine/combat';
import { type Hex, neighbors } from '../src/engine/hex';
import type { GameState, Unit } from '../src/engine/types';
import { type UI, feedbackUrl, goalOf, isKnownGame, marks, marksNote, resetSelection, stopPursuit } from '../src/ui/core';
import { commanderCard, optionsLine, pickOptions, playLine, renderSetupExtras, signatureMoment } from '../src/ui/options';
import { FLIP_HOLD, FLIP_TURN, ZONES, chunkName, flipAttrs, knownBody, meaning, pursuitTargets, renderKnownTop, reserveButton, reserveLine, reservePill, restartFlip, revealHtml, revealMark, zoneOf, zoneTrack } from '../src/ui/known-ui';
import { effectLine, orderLine } from '../src/ui/orders';
import { challengeUrl, parseChallenge } from '../src/ui/challenge';
import { modTitle, oddsInWords } from '../src/ui/panels';
import { previewCombat } from '../src/engine/combat';
import { readFileSync } from 'node:fs';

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
  it('known results is the default (round 11.1); steady luck goes only with dice', () => {
    expect(pickOptions(pick({}))).toEqual({ combat: 'known', steadyLuck: false });
    expect(pickOptions(pick({ combat: 'dice' }))).toEqual({ combat: 'dice', steadyLuck: false });
    expect(pickOptions(pick({ combat: 'dice', difficulty: 'easy' }))).toEqual({ combat: 'dice', steadyLuck: true });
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
    expect(renderSetupExtras(uiFor(null, { pick: pick({}) }))).not.toContain('data-luck=');
    const d = renderSetupExtras(uiFor(null, { pick: pick({ combat: 'dice' }) }));
    expect(d).toContain('data-luck="steady"');
    const k = renderSetupExtras(uiFor(null, { pick: pick({ combat: 'known', whatIfs: ['grounded'] }) }));
    expect(k).not.toContain('data-luck=');
    expect(k).toContain('data-combat="known"');
    for (const c of world.scenario.commanders!.allied!) expect(k).toContain(`data-cmdr="${c.id}"`);
    for (const w of world.scenario.whatIfs!) expect(k).toContain(`data-whatif="${w.id}"`);
    expect(k).toMatch(/What-ifs · 1 on/);
    expect(k).toContain('<details class="setup-row whatifs" open');
    expect(k).toMatch(/Win targets differ \(Germany needs \+9 here, \+8 with dice\)/);
  });

  it('says how the picked commander plays, under the choice (round 11 AI review)', () => {
    const [first, second] = world.scenario.commanders!.allied!;
    const a = renderSetupExtras(uiFor(null, { pick: pick({}) }));
    expect(a).toContain(`data-cmdr-how="${first.id}"`);
    expect(a).toContain(playLine(first));
    expect(a).toContain(`Signature move: ${first.signature.name}.`);
    const b = renderSetupExtras(uiFor(null, { pick: pick({ cmdr: second.id }) }));
    expect(b).toContain(`data-cmdr-how="${second.id}"`);
    expect(playLine(second).length).toBeGreaterThan(10);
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
    expect(h).toMatch(/kn-front">\?</);
    expect(h).toMatch(/kn-back">3e DCR</);
    expect(h).toMatch(/Hidden reserve:<\/b> 3e DCR came in/);
    expect(h).toMatch(/from the (north|south|east|west)/);
  });
  it('flips once: the turn carries on across redraws, then the card simply shows the unit', () => {
    const key = {};
    expect(flipAttrs(key, 1000)).toEqual({ cls: ' anim', style: ` style="--flip-at:${FLIP_HOLD}ms"` });
    expect(flipAttrs(key, 1000 + FLIP_HOLD + 100).style).toBe(' style="--flip-at:-100ms"'); // a redraw mid-turn
    expect(flipAttrs(key, 1000 + FLIP_HOLD + FLIP_TURN)).toEqual({ cls: '', style: '' });
    restartFlip(key);
    expect(flipAttrs(key, 9000).cls).toBe(' anim');
  });
  it('draws the joined reserve on the map: its "?" turning into a shield, and an arrow to the unit it backed up', () => {
    const svg = revealMark(world, {}, [24, 38], [23, 36]);
    expect(svg).toContain('kn-reveal-map anim');
    expect(svg).toContain('kr-front');
    expect(svg).toContain('kr-back');
    expect(svg).toContain('marker-end="url(#kr-head)"');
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

describe('round 11.1: review fixes', () => {
  it('the result sentence counts the real losses: a rout or too few steps', () => {
    const g = known();
    const { atk, foe } = setUp(g);
    expect(meaning(world, g, { result: 'DR', outcome: 'take', pursuit: 0, loss: 1, wipedOut: false }, atk, foe)).toBe('It loses a step and falls back.');
    expect(meaning(world, g, { result: 'DR', outcome: 'take', pursuit: 0, loss: 0, wipedOut: false }, atk, foe)).toBe('It falls back a hex.');
    expect(meaning(world, g, { result: 'DLR', outcome: 'take', pursuit: 0, loss: 2, wipedOut: true }, atk, foe)).toBe('It is wiped out.');
    expect(meaning(world, g, { result: 'DB', outcome: 'take', pursuit: 1, loss: 2, wipedOut: false }, atk, foe)).toBe('It breaks: two steps lost, and it falls back. Then pursue 1 hex.');
  });

  it('the hatched stretch of the track has a legend that says what is hidden', () => {
    const g = known();
    const { atk, foe } = setUp(g);
    const kf = knownForecast(world, atk, foe, g, { viewer: 'german' })!;
    const worse = { ...kf, range: { ...kf.range, worst: 'AL' as const }, result: 'DB' as const };
    const t = zoneTrack(worse, 'german');
    expect(t).toContain('kz risk');
    expect(t).toContain('kn-legend');
    expect(t).not.toContain('kz mine');
    expect(zoneTrack({ ...worse, range: { ...worse.range, worst: 'DB' } }, 'german')).not.toContain('kn-legend');
  });

  it('modifier chips are never cut mid-word', () => {
    expect(chunkName('Lafontaine group (213e RI, 205e RI) held its ground last turn: odds 1 step worse')).toBe('Lafontaine group held its…');
    expect(chunkName('Defender in hills: odds 1 step worse')).toBe('Hills');
    for (const t of ['3e DCR held its ground last turn and dug in hard: odds 1 step worse', 'Tanks alone in the city: odds 1 step worse']) {
      const c = chunkName(t);
      expect(c.length).toBeLessThanOrEqual(31);
      expect(t.replace(/:.*$/, '').startsWith(c.replace('…', '').trim())).toBe(true);
    }
  });

  it('a probe says what it found, not "no reserve came"', () => {
    const g = known();
    const base = { known: true, roll: 0, result: 'NE', style: 'probe', attackerIds: [], headline: '', defId: 'a-9-xli' } as any;
    const none = revealHtml(world, g, { ...base, text: "Probe: x find out without losses. Known result: no dice. Found: 61e DI has no special traits, is on normal orders, and has no reserve beside it.", reserve: { hadRisk: true, joined: false, hidden: false } });
    expect(none).toMatch(/No reserve can back up 61e DI: a full attack goes in clean/);
    expect(none).not.toMatch(/No reserve came/);
    const found = revealHtml(world, g, { ...base, text: 'Probe. Found: 61e DI has no special traits, is on normal orders, and 3e DCR waits in reserve beside it.' });
    expect(found).toMatch(/Found: <b>3e DCR<\/b> waits in reserve beside 61e DI/);
  });

  it('a reserve that joined "took the first loss" only when it lost a step', () => {
    const g = known();
    const base = { known: true, roll: 0, result: 'DR', attackerIds: [], text: '', headline: '' } as any;
    const r = { hadRisk: true, joined: true, hidden: true, name: 'X Corps', unitId: 'a-2-x' };
    expect(revealHtml(world, g, { ...base, reserve: r, reserveLost: 0 })).toMatch(/joined the defence/);
    expect(revealHtml(world, g, { ...base, reserve: r, reserveLost: 1 })).toMatch(/took the first loss/);
  });

  it('the unit plate offers the reserve and says what it does and from when', () => {
    const g = known();
    g.side = 'german'; g.phase = 'move';
    const pz = g.units.find((u) => u.id === 'g-xix')!;
    const line = reserveLine(world, g, pz);
    expect(line).toContain('data-action="reserve"');
    expect(line).toMatch(/within 2 hexes from the next enemy turn|already moved|touching the enemy|Out of supply/);
    pz.reserveSet = g.turn;
    const set = reserveLine(world, g, pz);
    expect(set).toMatch(/In reserve/);
    expect(set).toContain('release');
    expect(reserveLine(world, dice(), pz)).toBe('');
  });

  it('pursuit never goes back to the hex the unit came from, and only in the attack phase', () => {
    const g = known();
    const u = g.units.find((x) => x.id === 'g-xix')!;
    const free = neighbors(u.hex, world.cols, world.rows).filter((h) => !g.units.some((x) => x.onMap && x.hex[0] === h[0] && x.hex[1] === h[1]) && world.terrain[h[1]][h[0]] !== '~');
    g.side = 'german'; g.phase = 'combat'; u.advanced = true;
    g.pursuit = { hex: [...u.hex] as Hex, left: 1, side: 'german', turn: g.turn };
    const ui = uiFor(g, { pursuer: u.id, pursueFrom: free[0] } as Partial<UI>);
    const t = pursuitTargets(ui);
    expect(t.some((h) => h[0] === free[0][0] && h[1] === free[0][1])).toBe(false);
    g.phase = 'exploit';
    expect(pursuitTargets(ui)).toEqual([]);
  });

  it('order tiles in known games speak in steps, never odds or chances', () => {
    const stuka = world.rules.initiatives.find((i) => i.effect === 'airStrike' && i.side === 'german')!;
    const plain = (h: string) => h.replace(/<[^>]+>/g, '');
    expect(plain(effectLine(stuka))).toMatch(/odds \+1/);
    const k = plain(effectLine(stuka, { known: true, lossNext: false }));
    expect(k).not.toMatch(/odds|in \d|%/);
    expect(plain(effectLine(stuka, { known: true, lossNext: true }))).toMatch(/loses a step/);
    expect(orderLine(stuka, { known: true, lossNext: false })).not.toMatch(/\d in \d/);
    const focus = world.rules.initiatives.find((i) => i.effect === 'focus' && i.side === 'german')!;
    expect(plain(effectLine(focus, { known: true }))).not.toMatch(/odds/);
  });

  it('known games explain their own win targets; dice games say nothing', () => {
    expect(marksNote(world, known())).toMatch(/own win targets \(with dice: Germany \+8, the Allies \+4\)/);
    expect(marksNote(world, dice())).toBe('');
  });

  it('challenge links count a repeated what-if once', () => {
    const ok = `battle=sedan-1940&side=german&seed=5&diff=easy&luck=plain&plan=${gPlan}`;
    expect(parseChallenge(`?${ok}&whatif=grounded,grounded,grounded`)?.whatIfs).toEqual(['grounded']);
  });
});

describe('round 12: bug tester fixes', () => {
  it('a stopped pursuit is gone from the saved game too, so a reload cannot bring it back', () => {
    const g = known();
    const u = g.units.find((x) => x.id === 'g-xix')!;
    g.side = 'german'; g.phase = 'combat';
    g.pursuit = { hex: [...u.hex] as Hex, left: 1, side: 'german', turn: g.turn };
    const ui = uiFor(g, { pursuer: u.id, group: new Set() } as Partial<UI>);
    stopPursuit(ui);
    expect(ui.pursuer).toBeNull();
    expect(g.pursuit).toBeUndefined();
    // Clearing the selection (Escape, a click elsewhere) ends it the same way.
    g.pursuit = { hex: [...u.hex] as Hex, left: 1, side: 'german', turn: g.turn };
    ui.pursuer = u.id;
    resetSelection(ui);
    expect(g.pursuit).toBeUndefined();
  });

  it('a Broken result that wipes the defender out still says it can be pursued', () => {
    const g = known();
    const { atk, foe } = setUp(g);
    expect(meaning(world, g, { result: 'DB', outcome: 'take', pursuit: 1, loss: 2, wipedOut: true }, atk, foe)).toBe('It is wiped out. Then pursue 1 hex.');
  });

  it('the "why, in words" line speaks of odds only with dice', () => {
    const g = known();
    const { atk, foe } = setUp(g);
    const p = previewCombat(world, atk, foe, g);
    expect(oddsInWords(world, p, true)).not.toMatch(/odds/);
  });

  it('buttons on the unit plate take clicks (the plate itself lets them through to the map)', () => {
    const css = readFileSync('src/ui/style.css', 'utf8');
    expect(css).toMatch(/\.ucard button[^{]*\{[^}]*pointer-events:\s*auto/);
  });
});

describe('path to 10, screens stage 1', () => {
  it('reserve rings are drawn again over the labels, so a city name never hides one', () => {
    const g = known();
    const foe = g.units.find((u) => u.side === 'allied' && u.onMap && !world.rules.unitTypes[u.type].hq)!;
    const top = renderKnownTop(uiFor(g), [foe.id]);
    expect(top).toContain('kn-ring maybe');
    expect(top).toContain('kn-q-tag');
  });

  it('the feedback link asks the playtest questions and names the combat setting', () => {
    const g = known();
    const url = decodeURIComponent(feedbackUrl(uiFor(g)));
    expect(url).toContain('Combat: known results');
    expect(url).toContain('Ease (1-10)');
    expect(decodeURIComponent(feedbackUrl(uiFor(dice())))).toContain('Combat: dice');
  });

  it('every planner factor explains itself on hover, without odds', () => {
    const river = modTitle({ text: 'Attacking across the Meuse: odds 2 steps worse', shift: -2, kind: 'river', chosen: false });
    expect(river).toMatch(/^Attacking across the Meuse\. Rivers favour the defender\..*bridge/);
    expect(river).not.toMatch(/odds/);
    const own = modTitle({ text: 'Tanks alone in the city: odds 1 step worse (add infantry to remove this)', shift: -1, kind: 'arms', chosen: false });
    expect(own).toBe('Tanks alone in the city (add infantry to remove this). Each + or − is one step on the result.');
  });
});
