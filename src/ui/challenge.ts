// Challenge a friend (fan feature 5): a link that sets up the same battle, side, plan, difficulty and luck, with the
// same seed. Each side's dice come from their own stream (engine rng.ts), so a player's n-th attack gets the same die
// in both games whatever the computer does: the plan makes the difference, not the luck. The link carries the
// challenger's final score and score by turn, so the end screen can put the two games side by side. No server.
import type { Side } from '../engine/types';
import { SCENARIOS } from './scenarios';
import { type UI, dateOf, humanSide, isPhone } from './core';
import { lastTurnOf } from './verdict';
import { retries } from './turns';
import { score } from '../engine/game';
import { ic } from './glyphs';

type Difficulty = 'easy' | 'normal' | 'hard';
export interface Challenge {
  scn: string;
  side: Side;
  seed: number;
  plan?: string; // the challenger's opening plan (the computer's follows from the seed)
  diff: Difficulty;
  steady: boolean;
  vs?: number; // the challenger's final score (Germany's points, as the game counts them)
  trail?: (number | null)[]; // their score at the end of turns 1, 2, ...
  back?: number; // how many times they went back a turn
  combat?: 'known'; // known results (dice when missing)
  whatIfs?: string[]; // what-ifs in play (ids)
  cmdr?: string; // the computer's commander (id; the scenario's default when missing)
}

const INVITE_KEY = 'ww2-invite';
const fmt = (n: number) => `${n > 0 ? '+' : ''}${n}`;
const sideWord = (s: Side) => (s === 'german' ? 'Germany' : 'the Allies');
const entryOf = (id: string) => SCENARIOS.find((s) => s.id === id && !s.hidden);

// The challenge this finished (or running) game would send: games against the computer that have a seed.
export function challengeOf(ui: UI): Challenge | null {
  const { world, game } = ui;
  if (!world || !game?.ai || game.seed === undefined || !entryOf(world.scenario.id)) return null;
  const me = humanSide(game);
  const c: Challenge = { scn: world.scenario.id, side: me, seed: game.seed, diff: game.ai.difficulty, steady: !!game.options?.steadyLuck };
  if (game.plans?.[me]) c.plan = game.plans[me];
  if (game.options?.combat === 'known') c.combat = 'known';
  if (game.options?.whatIfs?.length) c.whatIfs = [...game.options.whatIfs];
  const cm = game.options?.commanders?.[game.ai.side];
  if (cm) c.cmdr = cm;
  if (game.gameOver) {
    c.vs = score(world, game).total;
    const T = lastTurnOf(world, game), t = ui.trail ?? {};
    c.trail = Array.from({ length: T }, (_, i) => (i + 1 === T ? c.vs! : typeof t[i + 1] === 'number' ? t[i + 1] : null));
    const n = retries();
    if (n) c.back = n;
  }
  return c;
}

export function challengeUrl(c: Challenge, base = `${location.origin}${location.pathname}`): string {
  const q = new URLSearchParams({ battle: c.scn, side: c.side, seed: String(c.seed), diff: c.diff, luck: c.steady ? 'steady' : 'plain' });
  if (c.plan) q.set('plan', c.plan);
  if (c.vs !== undefined) q.set('vs', String(c.vs));
  if (c.trail?.length) q.set('trail', c.trail.map((v) => (v === null ? '' : String(v))).join(','));
  if (c.back) q.set('back', String(c.back));
  if (c.combat) q.set('combat', c.combat);
  if (c.whatIfs?.length) q.set('whatif', c.whatIfs.join(','));
  if (c.cmdr) q.set('cmdr', c.cmdr);
  return `${base}?${q.toString()}`;
}

const int = (s: string | null, lo: number, hi: number): number | undefined => {
  if (s === null || !/^-?\d+$/.test(s)) return undefined;
  const n = Number(s);
  return n >= lo && n <= hi ? n : undefined;
};

// Reads a challenge from a page address's query. Anything odd and it is ignored (null), never half-read.
export function parseChallenge(search: string): Challenge | null {
  const q = new URLSearchParams(search);
  const scn = q.get('battle');
  if (!scn) return null;
  const entry = entryOf(scn);
  const side = q.get('side');
  const seed = int(q.get('seed'), 0, 2147483647);
  const diff = q.get('diff');
  if (!entry || (side !== 'german' && side !== 'allied') || seed === undefined || (diff !== 'easy' && diff !== 'normal' && diff !== 'hard')) return null;
  const plan = q.get('plan') ?? undefined;
  // The plan must be one of this side's plans in this build (or the battle has none).
  const plans = entry.make().scenario.plans?.[side];
  if (plans?.length ? !plan || !plans.some((p) => p.id === plan) : plan) return null;
  const c: Challenge = { scn, side, seed, diff, steady: q.get('luck') === 'steady' };
  if (plan) c.plan = plan;
  const vs = int(q.get('vs'), -999, 999);
  if (vs !== undefined) c.vs = vs;
  const trail = q.get('trail');
  if (trail && trail.split(',').length <= 30) c.trail = trail.split(',').map((x) => int(x, -999, 999) ?? null);
  const back = int(q.get('back'), 1, 999);
  if (back) c.back = back;
  const scnData = entry.make().scenario;
  if (q.get('combat') === 'known') c.combat = 'known';
  // What-ifs and the commander must exist in this build (matched on ids), or the games would differ: then ignore the link.
  const wi = q.get('whatif');
  if (wi) {
    const ids = [...new Set(wi.split(','))]; // a repeated what-if counts once
    if (!ids.every((id) => scnData.whatIfs?.some((w) => w.id === id))) return null;
    c.whatIfs = ids;
  }
  const cmdr = q.get('cmdr');
  if (cmdr) {
    const ai: Side = side === 'german' ? 'allied' : 'german';
    if (!(scnData.commanders?.[ai]?.some((x) => x.id === cmdr) || scnData.sides[ai].commander?.id === cmdr)) return null;
    c.cmdr = cmdr;
  }
  return c;
}

// On start-up: a challenge in the address (then tidied out of it, so a reload doesn't ask again), or one kept from
// earlier in this browser tab that wasn't answered yet.
export function readInvite(): Challenge | null {
  try {
    const fromUrl = parseChallenge(location.search);
    if (location.search && new URLSearchParams(location.search).has('battle')) history.replaceState(null, '', location.pathname + location.hash);
    if (fromUrl) { keepInvite(fromUrl); return fromUrl; }
    const kept = sessionStorage.getItem(INVITE_KEY);
    return kept ? parseChallenge(kept) : null;
  } catch { return null; }
}
export function keepInvite(c: Challenge | null) {
  try {
    if (c) sessionStorage.setItem(INVITE_KEY, challengeUrl(c, '').slice(1));
    else sessionStorage.removeItem(INVITE_KEY);
  } catch { /* blocked: the invite lasts until the tab closes */ }
}

// Whether score a beats score b for this side (Germany wants it high, the Allies low).
export const beats = (side: Side, a: number, b: number) => (side === 'german' ? a > b : a < b);

function resultWord(scn: string, total: number, side: Side, known = false): string {
  const sc = entryOf(scn)?.make().scenario.scoring;
  if (!sc) return '';
  const S = known && sc.known ? { ...sc, ...sc.known } : sc;
  const won = side === 'german' ? total >= S.germanVictoryAt : total <= S.alliedVictoryAt;
  const lost = side === 'german' ? total <= S.alliedVictoryAt : total >= S.germanVictoryAt;
  return won ? 'a win' : lost ? 'a defeat' : 'a draw';
}

// The start screen's card when someone opened a challenge link.
export function renderInvite(ui: UI): string {
  const c = ui.invite;
  if (!c) return '';
  const entry = entryOf(c.scn)!;
  const planName = c.plan ? entry.make().scenario.plans?.[c.side]?.find((p) => p.id === c.plan)?.name : undefined;
  const scn = entry.make().scenario;
  const ai: Side = c.side === 'german' ? 'allied' : 'german';
  const cm = c.cmdr ? (scn.commanders?.[ai]?.find((x) => x.id === c.cmdr)?.name) : undefined;
  const wi = (c.whatIfs ?? []).map((id) => scn.whatIfs?.find((w) => w.id === id)?.name).filter(Boolean);
  const setup = `<b>${entry.title}</b> as ${sideWord(c.side)} against the ${c.diff} computer${cm ? ` (${cm})` : ''}${planName ? `, plan "${planName}"` : ''}, ${c.combat === 'known' ? 'known results' : c.steady ? 'steady luck' : 'plain dice'}${wi.length ? `, what-if${wi.length > 1 ? 's' : ''}: ${wi.join(', ')}` : ''}.`;
  const theirs = c.vs !== undefined ? `<p>Your friend finished on <b>${fmt(c.vs)}</b> (${resultWord(c.scn, c.vs, c.side, c.combat === 'known')})${c.back ? `, going back ${c.back} turn${c.back > 1 ? 's' : ''}` : ''}. Same battle, ${c.combat === 'known' ? 'no dice' : 'same dice'}: can you do better?</p>` : `<p>Same battle, ${c.combat === 'known' ? 'known results' : 'same dice'} as your friend.</p>`;
  return `<div class="invite" data-panel="invite" data-budget="50"><div class="card-h">${ic('sword', 15)} A friend challenges you</div>
    <p>${setup}</p>${theirs}
    <div class="row"><button class="primary" data-action="accept-challenge">Accept the challenge</button><button data-action="decline-challenge">Not now</button></div></div>`;
}

// Copies the link (or opens the phone's share sheet). Returns when done; the caller re-renders.
export async function shareChallenge(ui: UI): Promise<void> {
  const c = challengeOf(ui);
  if (!c) return;
  const url = challengeUrl(c);
  ui.challengeLink = url;
  const title = entryOf(c.scn)?.title ?? 'Battle of France';
  const text = c.vs !== undefined
    ? `I finished ${title} as ${sideWord(c.side)} on ${fmt(c.vs)}. Same battle, ${c.combat === 'known' ? 'no dice' : 'same dice'}: can you beat it?`
    : `Play ${title} as ${sideWord(c.side)} with the same ${c.combat === 'known' ? 'setup' : 'dice'} as me.`;
  if (isPhone() && typeof navigator.share === 'function') {
    try { await navigator.share({ title: 'Battle of France, 1940', text, url }); ui.toast = 'Challenge sent.'; return; } catch { /* cancelled: copy instead */ }
  }
  try { await navigator.clipboard.writeText(`${text} ${url}`); ui.toast = 'Challenge link copied: paste it to a friend.'; }
  catch { ui.toast = 'Copy the link below and send it to a friend.'; }
}

// The end screen's button, and the link once made (so it can be copied by hand if the clipboard was blocked).
export function challengeButton(ui: UI): string {
  if (!challengeOf(ui)) return '';
  return `<button data-action="challenge" title="A link to this battle with your plan and the same ${ui.game?.options?.combat === 'known' ? 'setup' : 'dice'}. Your friend sees your score at the end.">${ic('sword', 14)} ${ui.challenge ? 'Send yours back' : 'Challenge a friend'}</button>`;
}
export function challengeLinkRow(ui: UI): string {
  return ui.challengeLink ? `<div class="ch-link"><input readonly value="${ui.challengeLink.replace(/"/g, '&quot;')}" aria-label="Challenge link" /><span class="small muted">Same battle, plan and ${ui.game?.options?.combat === 'known' ? 'setup' : 'dice'}. They see your score at the end.</span></div>` : '';
}

// The end screen's side-by-side: your score and your friend's, who won the challenge, and both games turn by turn.
export function renderChallengeEnd(ui: UI): string {
  const c = ui.challenge, world = ui.world!, game = ui.game!;
  if (!c || c.vs === undefined || !game.gameOver) return '';
  const me = humanSide(game);
  const mine = score(world, game).total;
  const diff = Math.abs(mine - c.vs);
  const head = mine === c.vs ? 'A dead heat with your friend' : beats(me, mine, c.vs) ? `You beat your friend by ${diff}` : `Your friend wins by ${diff}`;
  const T = lastTurnOf(world, game), t = ui.trail ?? {};
  const you = Array.from({ length: T }, (_, i) => (i + 1 === T ? mine : typeof t[i + 1] === 'number' ? t[i + 1] : null));
  const tone = mine === c.vs ? 'even' : beats(me, mine, c.vs) ? 'won' : 'lost';
  return `<div class="vs-card vs-${tone}" data-panel="challenge" data-budget="40">
    <div class="vs-h">${ic('sword', 16)}<div><div class="vd-kicker">The challenge</div><div class="vs-head">${head}</div></div></div>
    <div class="vs-scores"><div class="vs-s you"><span>You</span><b>${fmt(mine)}</b></div><div class="vs-s friend"><span>Your friend</span><b>${fmt(c.vs)}</b>${c.back ? `<i>went back ${c.back}×</i>` : ''}</div></div>
    ${duelChart(ui, you, c.trail ?? [])}
    <div class="small muted">${me === 'german' ? 'Higher is better for Germany.' : 'Lower is better for the Allies.'} Same battle, plan and ${c.combat === 'known' ? 'setup' : 'dice'}.</div>
  </div>`;
}

// Two lines, turn by turn: you solid, your friend dashed, each labelled at its end (never colour alone).
function duelChart(ui: UI, you: (number | null)[], friend: (number | null)[]): string {
  const world = ui.world!;
  const pts = (arr: (number | null)[]) => arr.map((v, i) => [i + 1, v] as const).filter((p): p is readonly [number, number] => typeof p[1] === 'number');
  const a = pts(you), b = pts(friend);
  if (a.length < 2 || b.length < 2) return '';
  const T = Math.max(a[a.length - 1][0], b[b.length - 1][0]);
  const vals = [...a, ...b].map((p) => p[1]).concat(0);
  const lo = Math.min(...vals) - 1, hi = Math.max(...vals) + 1;
  const W = 640, H = 96, L = 8, R = 96, top = 12, bot = 10;
  const x = (turn: number) => L + ((turn - 1) / Math.max(1, T - 1)) * (W - L - R);
  const y = (s: number) => top + ((hi - s) / (hi - lo)) * (H - top - bot);
  const path = (p: (readonly [number, number])[]) => p.map(([turn, s], i) => `${i ? 'L' : 'M'}${x(turn).toFixed(1)},${y(s).toFixed(1)}`).join(' ');
  const dots = (p: (readonly [number, number])[], who: string, cls: string) => p.map(([turn, s]) => `<g class="vs-pt ${cls}"><circle class="hit" cx="${x(turn).toFixed(1)}" cy="${y(s).toFixed(1)}" r="10"/><circle cx="${x(turn).toFixed(1)}" cy="${y(s).toFixed(1)}" r="3.5"/><title>${who}, turn ${turn} (${dateOf(world, turn)}): ${fmt(s)}</title></g>`).join('');
  const la = a[a.length - 1], lb = b[b.length - 1];
  // End labels: nudge apart when the two ends are close.
  let ya = y(la[1]), yb = y(lb[1]);
  if (Math.abs(ya - yb) < 13) { const mid = (ya + yb) / 2, up = la[1] >= lb[1] ? -1 : 1; ya = mid + up * 7; yb = mid - up * 7; }
  return `<svg class="vs-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Score by turn. You: ${a.map(([t, s]) => `turn ${t} ${fmt(s)}`).join(', ')}. Your friend: ${b.map(([t, s]) => `turn ${t} ${fmt(s)}`).join(', ')}.">
    <line class="vs-zero" x1="${L}" x2="${W - R}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/>
    <path class="vs-line friend" d="${path(b)}"/><path class="vs-line you" d="${path(a)}"/>
    ${dots(b, 'Your friend', 'friend')}${dots(a, 'You', 'you')}
    <text class="vs-end you" x="${(x(la[0]) + 8).toFixed(1)}" y="${(ya + 4).toFixed(1)}">You ${fmt(la[1])}</text>
    <text class="vs-end friend" x="${(x(lb[0]) + 8).toFixed(1)}" y="${(yb + 4).toFixed(1)}">Friend ${fmt(lb[1])}</text>
  </svg>`;
}

// While a challenge is on: the briefing's line and the goal panel's reminder of the score to beat.
export function challengeBrief(ui: UI): string {
  const c = ui.challenge;
  if (!c) return '';
  return `<p class="brief-vs">${ic('sword', 14)} <b>Your friend's challenge.</b> Same plan and ${c.combat === 'known' ? 'setup' : 'dice'} as theirs.${c.vs !== undefined ? ` Score to beat: <b>${fmt(c.vs)}</b>.` : ''}</p>`;
}
export function challengeGoal(ui: UI): string {
  const c = ui.challenge;
  if (!c || c.vs === undefined) return '';
  const T = ui.game?.turn ?? 1;
  const then = c.trail?.[T - 2];
  return `<div class="goal-vs" title="Your friend played this battle with the same plan and ${c.combat === 'known' ? 'setup' : 'dice'}.">${ic('sword', 13)}<span>Friend's final score: <b>${fmt(c.vs)}</b>${typeof then === 'number' && T > 1 ? ` · after turn ${T - 1} they had ${fmt(then)}` : ''}</span></div>`;
}
