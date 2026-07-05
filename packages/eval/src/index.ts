export { survivalStats, powerRace, crashRate } from './metrics.js';
export type { SurvivalStats, PowerRaceBin } from './metrics.js';
export { scoreRubric, RUBRIC_VERSION } from './rubric.js';
export type { RubricComponents, RubricScore, BatteryPair } from './rubric.js';
export { median, percentile, mean, sortedAsc, mad, robustZ } from './stats.js';
export {
  detectDominance,
  detectAdoptionDominance,
  normalizeBuild,
  DOMINANCE_C,
  ADOPTION_P_STAR,
  T_MIN_FACTOR,
  FLOOR_Q,
} from './dominance.js';
export type {
  BuildPerformance,
  DominanceReport,
  DominanceConfig,
  AdoptionReport,
} from './dominance.js';
