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
export {
  computeSignature,
  behaviorDistance,
  raoDiversity,
  diversityScore,
  BETA_KILL_TIMING,
  BETA_KILL_DISTANCE,
  BETA_BURSTINESS,
  BETA_MOVEMENT_ENTROPY,
  BETA_SUM,
} from './diversity.js';
export type {
  BuildSignature,
  RaoDiversityResult,
  DiversityScoreInput,
  DiversityScoreResult,
} from './diversity.js';
export {
  difficultyFit,
  difficultyFitSurvival,
  GDIFF_M_VERSION,
  CORRIDOR_HALF_WIDTH,
  BETA_BAND,
  BETA_CLIFF,
  BETA_ROUGH,
  A_OVER,
  A_UNDER,
} from './difficulty.js';
export type { BossWindow, DifficultyFitOptions, DifficultyFitResult } from './difficulty.js';
export { highWaterRegression } from './score-guard.js';
export type { ScoreHistoryEntry, HighWaterRegressionResult } from './score-guard.js';
