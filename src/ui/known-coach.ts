// Round 11.9 (Stage 3, "a coach step for a first Known game"): the first time a player meets each new thing in a
// Known-results game outside the guided battles, the coach says it in one line, inside the card that shows it, so
// it never covers the map or a button: the result track, a possible hidden reserve, a pursuit. One at a time, each
// once; "Got it" or doing the thing (attack, pursue, stop) puts it away. Menu has "Show the coach's tips again".
import { type UI, isKnownGame } from './core';
import { coachOf, isGuided } from './guide';

export type CoachStep = 'track' | 'reserve' | 'pursue';
export const COACH_STEPS: CoachStep[] = ['track', 'reserve', 'pursue'];
export const COACH_SAYS: Record<CoachStep, string> = {
  track: 'No dice here: this track shows what the attack will do. More strength moves the marker right.',
  reserve: 'A reserve may be hiding near it. If one joins, the result drops into the striped zones. Probe first, or attack anyway.',
  pursue: 'Broken! A pursuit chases them one hex further before they can dig in. It costs nothing.',
};
const KEY = 'ww2-known-coach';

function load(): Partial<Record<CoachStep, boolean>> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; }
}
function store(s: Partial<Record<CoachStep, boolean>>): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: tips show again next time */ }
}
export const coachSeen = (step: CoachStep): boolean => !!load()[step];
export const anyCoachSeen = (): boolean => COACH_STEPS.some(coachSeen);
export function markCoachSeen(...steps: CoachStep[]): void {
  const s = load();
  for (const k of steps) s[k] = true;
  store(s);
}
export function resetCoach(): void { store({}); shownNow.clear(); }

// The steps on screen in this render, so doing the thing (attack, pursue, stop) can put them away.
const shownNow = new Set<CoachStep>();
export function coachActed(): void {
  if (shownNow.size) markCoachSeen(...shownNow);
  shownNow.clear();
}

// The line for `step`, or '' when it is not for now: not a Known game, a guided battle, already seen, or an earlier
// step on this card still waiting (one at a time: `before` lists the steps this card shows first).
export function coachLine(ui: UI, step: CoachStep, before: CoachStep[] = []): string {
  const game = ui.game;
  if (!game || !isKnownGame(game) || isGuided(ui) || coachSeen(step) || before.some((b) => !coachSeen(b) && shownNow.has(b))) return '';
  shownNow.add(step);
  const c = coachOf(ui);
  return `<div class="kc-line" data-coach="${step}"><span class="kc-face" title="${c.name}">${c.face}</span><span class="kc-say"><b>${c.name}:</b> ${COACH_SAYS[step]} <button class="kc-ok" data-action="coach-ok" data-step="${step}">Got it</button></span></div>`;
}
// Called at the start of each render: the lines are drawn again from scratch.
export function coachFrame(): void { shownNow.clear(); }
