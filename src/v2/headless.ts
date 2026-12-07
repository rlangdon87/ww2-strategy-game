// Runs whole campaigns with no UI: for tests, balance sims and auto-play.
import { planNeutralOrders, planOrders } from './ai';
import { initialState } from './setup';
import { runSeason, type World } from './season';
import type { CampaignState, Side, SideOrders } from './types';

/** Writes one side's orders for a season. The baseline AI is the default. */
export type Controller = (world: World, state: CampaignState, side: Side) => SideOrders;

export interface HeadlessOptions {
  seed?: number;
  axis?: Controller;
  allies?: Controller;
  /** Stop early after this many seasons (default: the full campaign). */
  maxSeasons?: number;
}

export function playCampaign(world: World, opts: HeadlessOptions = {}): CampaignState {
  let state = initialState(world.map, world.scenario, world.rules, opts.seed ?? 1);
  const axis = opts.axis ?? planOrders;
  const allies = opts.allies ?? planOrders;
  const limit = opts.maxSeasons ?? world.rules.campaign.turns;
  for (let i = 0; i < limit && !state.over; i++) {
    state = runSeason(world, state, { axis: axis(world, state, 'axis'), allies: allies(world, state, 'allies'), neutral: planNeutralOrders(world, state) });
  }
  return state;
}
