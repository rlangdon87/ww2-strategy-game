// v2 grand-strategy layer: public entry points.
export * from './types';
export { seasonOf, turnOf } from './calendar';
export { loadMap, landNeighbours, type RegionDataFile } from './map';
export { defaultRules, type Rules } from './rules';
export { start1939, type Scenario } from './scenario';
export { newCampaign, initialState, type Campaign } from './setup';
export { incomeFor, resourceAccess, applyPurchase, canReach } from './economy';
export { lifelines, blockade, lifelineDefs, type LifelineStatus, type LifelineState, type BlockadeStatus } from './lifelines';
export { forecastIncome, mobilisationOptions, historyRace, type IncomeForecast, type MobilisationOption, type HistoryRace } from './forecast';
export { suppliedRegions } from './supply';
export { politicsView, leanLabel, trustView, termsAtRisk, type LeanView, type TrustView, type TermsRisk } from './politics';
export { cardsOnOffer, allCards, crisisCards, economicCards, type CardOffer, type EconomicCard } from './cards';
export { battleOdds, resultBand } from './combat';
export { runSeason, industryOfSide, type World, type Orders } from './season';
export { planOrders } from './ai';
export { playCampaign, type Controller } from './headless';
