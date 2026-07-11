/**
 * 凍結定数 — M6a-kickoff-prompt.md §2・厳守事項。
 * ブロック/バッチ構成・δ_min・ε_g・ガードレールレンジは実装中は凍結（本書の値を変えない）。
 */

/** ラン設定（現行開発シナリオ。M5-report と同じ）。 */
export const MAX_DURATION_SEC = 60;
export const DT_SEC = 1 / 60;
export const MAX_TICKS = Math.floor(MAX_DURATION_SEC / DT_SEC);
/** G_diff（difficultyFitSurvival）のビン幅。 */
export const BIN_SEC = 5;

/** CRN ブロック = 5 シード（凍結・§2.1）。 */
export const BLOCK_SIZE = 5;
/** 1 バッチ = 10 ブロック = 50 シード（凍結・§2.2）。 */
export const BLOCKS_PER_BATCH = 10;
/** バッチ上限 = 10 バッチ = 100 ブロック = 500 シード（凍結・§2.2）。 */
export const MAX_BATCHES = 10;

/** 信頼水準 95%（z=1.96、design.md §12）。 */
export const Z95 = 1.96;

/** 最小有意効果 δ_min（凍結・§2.2）。 */
export const DELTA_MIN_DDIV = 0.05;
export const DELTA_MIN_GDIFF = 0.02;

/** ターゲット相互の非劣性許容 ε（凍結・§2.2）。 */
export const EPS_DDIV = 0.05;
export const EPS_GDIFF = 0.02;

/** ガードレール G2/G3: 絶対レンジ（凍結・§2.3、ticks）。 */
export const GUARDRAIL_TIER1_SURVIVAL_MIN_TICKS = 1800;
export const GUARDRAIL_TIER1_SURVIVAL_MAX_TICKS = 3600;
export const GUARDRAIL_TIER0_SURVIVAL_MIN_TICKS = 180;
export const GUARDRAIL_TIER0_SURVIVAL_MAX_TICKS = 1800;

/** ガードレール G4/G5: 相対非劣化の許容幅（凍結・§2.3）。 */
export const GUARDRAIL_ADOPTION_SHARE_TOLERANCE = 0.05;
export const GUARDRAIL_DOMINANCE_Z_TOLERANCE = 0.5;

/** クールダウン（凍結・design.md §12・§10.7）。直近何件の accept 実験を見るか。 */
export const COOLDOWN_CYCLES = 5;

/** ホールドアウト検証の合格条件（凍結・§2.4）。 */
export const HOLDOUT_SEED_COUNT = 50;
export const HOLDOUT_MIN_SURVIVAL_DELTA_TICKS = -180;
export const HOLDOUT_MIN_GDIFF_DELTA = -0.02;
