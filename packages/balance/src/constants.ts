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

// ---------------------------------------------------------------------------
// M6b: 仮説生成・感度解析・ループドライバ（M6b-kickoff-prompt.md §3、design.md §10.6・§10.7・§12）
// ---------------------------------------------------------------------------

/** ヘルス測定（proposeHypotheses の入力）に使うシード数 = m6-balance-v1 の先頭 N（凍結・§3.3）。 */
export const HEALTH_BATCH_SIZE = 50;

/** 感度プローブ用シード集合 ID（凍結・§3.2。m6-balance-v1・m6-holdout-v1 とは混ぜない）。 */
export const SENSITIVITY_SEED_SET_ID = 'm6-sensitivity-v1';

/** estimateSensitivity の既定相対摂動幅 ±h（初期値・凍結ではない・§3.2）。 */
export const SENSITIVITY_H_REL_DEFAULT = 0.1;

/** proposeStep の減衰係数 γ（凍結・design.md §12・§3.2）。 */
export const SENSITIVITY_GAMMA = 0.5;

/** proposeStep の 1 ステップあたり最大変化率（凍結・design.md §12・§3.2）。 */
export const MAX_STEP_FRACTION = 0.15;

/** proposeStep: 勾配がこれ未満なら「ステップ不能」として null を返す（凍結・§3.2）。 */
export const SENSITIVITY_GRADIENT_EPS = 1e-9;

/** proposeStep: gDiff 系仮説の既定 deficit = 1 − 現状 gDiff（§3.2）。dDiv 系仮説の既定 deficit（凍結・§3.2）。 */
export const SENSITIVITY_DDIV_DEFICIT = 0.5;

/**
 * 単調性ゲート（design.md §10.7・M6b-kickoff-prompt.md §3.3）。
 * scoreRubric の total が採用前比でこれを超えて下がったらオーバーライドを巻き戻す。
 * score-cycle.ts の REGRESSION_THRESHOLD と同じ値（凍結）。
 */
export const MONOTONICITY_DECLINE_THRESHOLD = 0.01;

/** 単調性ゲートで scoreRubric に使うシード集合（score-cycle.ts と同一・凍結）。 */
export const RUBRIC_SEED_SET_ID = 'm3-battery-v1';

/** 単調性ゲート・スコア採点の maxDurationSec（score-cycle.ts と同一・凍結）。 */
export const RUBRIC_MAX_DURATION_SEC = 60;

// ---------------------------------------------------------------------------
// M7: ボットアンサンブルのガード（design.md §10.8、M7-kickoff-prompt.md §2、凍結）。
// ---------------------------------------------------------------------------

/** アンサンブル評価用シード集合 ID（凍結・§2。m6-* / m7-ensemble-v1 は混ぜない）。 */
export const ENSEMBLE_SEED_SET_ID = 'm7-ensemble-v1';

/**
 * アンサンブルガードの合格条件（非劣性。凍結・§2）。ホールドアウトと同じ値だが
 * 「別名の定数」として独立に持つ（evaluateHoldout のしきい値と意味的に別物のため）。
 */
export const ENSEMBLE_MIN_SURVIVAL_DELTA_TICKS = -180;
export const ENSEMBLE_MIN_GDIFF_DELTA = -0.02;

/**
 * 実験ログ用ボット識別子（M7-kickoff-prompt.md §2・凍結）。
 * アンサンブル導入は「実験の測定系」の拡張なので実験ログの botVersion を更新する。
 * 一方ルーブリック採点は Tier0/Tier1 のままなので @game/bots の BOT_VERSION
 * （score_history 用）は変えない — score-guard の高水位比較は botVersion で
 * エポックを切るため、共有定数を変えると score 履歴のエポックが切れてしまう
 * （§2「実験ログの botVersion のみ更新」）。
 */
export const EXPERIMENT_BOT_VERSION = 'tier1-potential-field-v2+tier2-kiter-v1';
