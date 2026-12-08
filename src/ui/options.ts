// Round 11.0 start-screen options and the computer's commander on screen.
//  - Battles: Dice (a d6 per attack, optional steady luck) or Known results (no dice; hidden reserves).
//  - Opponent: which commander the computer plays (scenario.commanders, default first). Each has a style and a
//    signature move; when the signature fires (a log entry tagged 'signature'), the Since card shows the moment.
//  - What-ifs: changes to the opening situation, off by default (scenario.whatIfs), matched on ids.
import type { Commander, CommanderStyleId, GameOptions, GameState, Scenario, Side } from '../engine/types';
import * as commanderLib from '../engine/commanders';
const { commanderOf } = commanderLib;
import type { World } from '../engine/world';
import { scenarioData } from './scenarios';
import { commanderAvailable, commanderPlans } from './commander';
import { type UI, steadyPick } from './core';
import { ic } from './glyphs';

export type CombatMode = 'dice' | 'known';
// Round 11 review: all seven reviewers preferred known results; it is the default from Round 11.1. Dice stays a choice.
export const DEFAULT_COMBAT: CombatMode = 'known';
const aiSideOf = (p: UI['pick']): Side => (p.side === 'german' ? 'allied' : 'german');

export const STYLE_WORD: Record<CommanderStyleId, { word: string; icon: string; line: string }> = {
  methodical: { word: 'Methodical', icon: 'aim', line: 'Masses at one point before he strikes.' },
  rigid: { word: 'Rigid', icon: 'wall', line: 'Slow to react, then holds every line.' },
  bold: { word: 'Bold', icon: 'speed', line: 'Fast and risky; outruns his supply.' },
  counterpuncher: { word: 'Counterpuncher', icon: 'sword', line: 'Hits any panzer that runs ahead of its support.' },
};

// How a commander plays, in one line: the AI lane's COMMANDER_PLAY (AI round 12, designs/engine-api/ai-round12.md)
// once it is on main, the style's own line until then.
const PLAY = (commanderLib as unknown as { COMMANDER_PLAY?: Partial<Record<CommanderStyleId, string>> }).COMMANDER_PLAY;
export const playLine = (c: Commander): string => PLAY?.[c.style] ?? STYLE_WORD[c.style].line;

export function commandersFor(scn: Scenario | undefined, side: Side): Commander[] {
  if (!scn) return [];
  const list = scn.commanders?.[side] ?? [];
  const def = scn.sides[side].commander;
  return list.length ? list : def ? [def] : [];
}

// The options newGame gets from the start screen (and a challenge link).
export function pickOptions(p: UI['pick']): GameOptions {
  const combat: CombatMode = p.combat ?? DEFAULT_COMBAT;
  const o: GameOptions = { combat, steadyLuck: combat === 'dice' && steadyPick(p) };
  if (p.whatIfs?.length) o.whatIfs = [...p.whatIfs];
  if (p.side !== 'both' && p.cmdr) o.commanders = { [aiSideOf(p)]: p.cmdr };
  return o;
}

// The start screen's extra setup rows for the picked battle.
export function renderSetupExtras(ui: UI): string {
  const p = ui.pick;
  const scn = p.scn ? scenarioData(p.scn) : undefined;
  if (!scn) return '';
  const combat = p.combat ?? DEFAULT_COMBAT;
  const mode = `<div><div class="card-h">Battles</div><div class="seg">
      ${([['known', 'Known results'], ['dice', 'Dice']] as const).map(([v, l]) => `<button class="${combat === v ? 'on' : ''}" data-action="pick-combat" data-combat="${v}" title="${v === 'dice' ? 'Each attack rolls a die on its odds: the planner shows the chances.' : 'No dice: the planner shows the result before you attack. Only what the enemy hides, like a reserve, can change it.'}">${l}</button>`).join('')}
    </div></div>`;
  const luck = combat === 'dice' ? `<div><div class="card-h">Luck</div><div class="seg">
        ${([[true, 'Steady'], [false, 'Plain dice']] as const).map(([v, l]) => `<button class="${steadyPick(p) === v ? 'on' : ''}" data-action="pick-luck" data-luck="${v ? 'steady' : 'plain'}" title="${v ? 'A good-odds attack (4 or more good rolls in 6) never fails twice in a row.' : 'Every roll stands, as in a board game.'}">${l}</button>`).join('')}
      </div></div>` : '';
  const kn = (scn.scoring as { known?: { germanVictoryAt: number } }).known;
  const sign = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
  const targets = kn && kn.germanVictoryAt !== scn.scoring.germanVictoryAt ? ` Win targets differ (Germany needs ${sign(kn.germanVictoryAt)} here, ${sign(scn.scoring.germanVictoryAt)} with dice), so each side wins about as often.` : '';
  const modeLine = `<div class="setup-note small muted">${combat === 'known' ? `Known results: you see what an attack will do before you commit. Each headquarters can hide one reserve; you know how many the enemy has, not where.${targets}` : 'Dice: each attack rolls on its odds. The planner shows the likely and the worst result.'}</div>`;
  let opp = '';
  if (p.side !== 'both') {
    const list = commandersFor(scn, aiSideOf(p));
    const cur = p.cmdr && list.some((c) => c.id === p.cmdr) ? p.cmdr : list[0]?.id;
    // Under the choice, how the picked commander plays (round 11 AI review: "the start screen says how").
    const c = list.find((x) => x.id === cur);
    const how = c ? `<div class="cmdr-how small" data-cmdr-how="${c.id}"><b>${c.name}</b> · ${STYLE_WORD[c.style].word}: ${playLine(c)} <span class="muted">Signature move: ${c.signature.name}.</span></div>` : '';
    if (list.length > 1) {
      opp = `<div class="setup-row"><div class="card-h">The computer's commander</div><div class="cmdr-pick">${list.map((x) => `<button class="cmdr-opt ${x.id === cur ? 'on' : ''}" data-action="pick-cmdr" data-cmdr="${x.id}" title="${(x.blurb ?? '').replace(/"/g, '&quot;')}">${badge(x, 26)}<span><b>${x.name}</b><i>${STYLE_WORD[x.style].word}</i></span></button>`).join('')}</div>${how}</div>`;
    } else if (c) opp = `<div class="setup-row"><div class="card-h">The computer's commander</div><div class="cmdr-one">${badge(c, 26)}${how}</div></div>`;
  }
  const wi = scn.whatIfs ?? [];
  const on = new Set(p.whatIfs ?? []);
  const helps = (s?: Side) => !s ? '' : p.side === 'both' ? (s === 'german' ? 'helps Germany' : 'helps the Allies') : s === p.side ? 'helps you' : 'helps the enemy';
  const whatIfs = wi.length ? `<details class="setup-row whatifs" ${on.size ? 'open' : ''}><summary class="card-h">What-ifs${on.size ? ` · ${on.size} on` : ' · history as it was'}</summary>
      <div class="wi-grid">${wi.map((w) => `<button class="wi ${on.has(w.id) ? 'on' : ''}" data-action="pick-whatif" data-whatif="${w.id}" aria-pressed="${on.has(w.id)}"><span class="wi-sw" aria-hidden="true"></span><span><b>${w.name}</b>${w.side ? `<i class="${w.side === p.side ? 'me' : 'them'}">${helps(w.side)}</i>` : ''}<span class="small">${w.text}</span></span></button>`).join('')}</div></details>` : '';
  // Commander play (Round 11.25): offered where the battle has armies and a 1940 plan drawn as operations.
  const cmd = commanderAvailable(scn, p.side) ? `<div class="setup-row cmd-pick"><div class="card-h">How you command</div><div class="seg">
      ${([[true, 'Command the front (new)', 'You set a few operations (an army, a place, how hard to push); your staff moves the units. A turn is Plan, Watch, Debrief.'], [false, 'Unit by unit', 'You move and attack with every corps yourself.']] as const).map(([v, l, tip]) => `<button class="${!!p.command === v ? 'on' : ''}" data-action="pick-command" data-command="${v ? 'on' : 'off'}" title="${tip}">${l}</button>`).join('')}
    </div>${p.command ? cmdPlanPick(scn, p) : ''}</div>` : '';
  return `${cmd}${mode}${luck}${modeLine}${opp}${whatIfs}`;
}

// Commander play: which plan the staff starts on (the 1940 plan first; only plans it plays about as well as the computer).
function cmdPlanPick(scn: Scenario, p: UI['pick']): string {
  const plans = commanderPlans(scn, p.side);
  const cur = plans.find((x) => x.id === p.cmdPlan) ?? plans[0];
  if (!cur) return '';
  const seg = plans.length > 1 ? `<div class="card-h">Your plan</div><div class="seg">${plans.map((x) => `<button class="${x.id === cur.id ? 'on' : ''}" data-action="pick-cmdplan" data-plan="${x.id}" title="${(x.plainName ?? x.blurb ?? '').replace(/"/g, '&quot;')}">${x.name}${x.historical ? ' (1940)' : ''}</button>`).join('')}</div>` : '';
  return `${seg}<div class="setup-note small muted">${cur.plainName ? `${cur.plainName}. ` : ''}Your staff starts on this plan, already drawn as arrows. Press Go to watch it run, or change an arrow first.</div>`;
}

// A commander's badge: initials in a ring, with the style's glyph (no portraits: the game has no pictures of them).
export function badge(c: Commander, size = 34): string {
  const initials = c.name.split(/\s+/).filter((w) => /^[A-Z]/.test(w)).map((w) => w[0]).slice(-2).join('');
  return `<span class="cmdr-badge st-${c.style}" style="--s:${size}px" aria-hidden="true"><b>${initials}</b><i>${ic(STYLE_WORD[c.style].icon, Math.round(size * 0.34))}</i></span>`;
}

// The card on the plan screen and the briefing: who you face, how he plays, and his signature move.
export function commanderCard(world: World, game: GameState): string {
  if (!game.ai) return '';
  const c = commanderOf(world, game, game.ai.side);
  if (!c) return '';
  return `<div class="cmdr-card" data-panel="commander" data-budget="45" title="${(c.blurb ?? '').replace(/"/g, '&quot;')}">${badge(c, 40)}<div><div class="cmdr-h">You face <b>${c.name}</b> · ${STYLE_WORD[c.style].word}</div>
    <div class="small">${STYLE_WORD[c.style].line}</div>
    <div class="small muted">Signature move: <b>${c.signature.name}</b>. ${c.signature.text}</div></div></div>`;
}

// The options in play, in one line for the plan screen and the briefing ("Known results · What-ifs: Fog over the Meuse").
export function optionsLine(world: World, game: GameState): string {
  const bits: string[] = [];
  if (game.options?.combat === 'known') bits.push(`${ic('eye', 13)} <b>Known results</b>: no dice, hidden reserves`);
  const wi = (game.options?.whatIfs ?? []).map((id) => world.scenario.whatIfs?.find((w) => w.id === id)?.name).filter(Boolean);
  if (wi.length) bits.push(`<b>What-if${wi.length > 1 ? 's' : ''}</b>: ${wi.join(', ')}`);
  return bits.length ? `<p class="opts-line small">${bits.join(' · ')}</p>` : '';
}

// The enemy commander's signature moment in the enemy turn just shown (log entries tagged 'signature').
export function signatureMoment(world: World, game: GameState, logFrom: number): string {
  // Signatures fire only on the computer's turns, so any in this stretch of the log is the enemy commander's.
  const e = game.log.slice(logFrom).find((l) => l.tag === 'signature');
  if (!e) return '';
  const c = e.commander ? (world.scenario.commanders?.[e.side]?.find((x) => x.id === e.commander) ?? (world.scenario.sides[e.side].commander?.id === e.commander ? world.scenario.sides[e.side].commander : undefined)) : undefined;
  if (!c) return '';
  return `<div class="cmdr-moment">${badge(c, 38)}<div><div class="vd-kicker">${c.name}'s signature move</div><div class="cmdr-sig">${c.signature.name}</div><div class="small">${c.signature.text}</div></div></div>`;
}
