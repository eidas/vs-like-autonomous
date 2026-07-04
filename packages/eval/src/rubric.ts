/**
 * ルーブリック v1 — design.md §9.5・§3.4・M3-kickoff-prompt.md
 *
 * 重みとしきい値は凍結（RUBRIC_VERSION = 1）。勝手に変えない（§15）。
 * 壁時計は runsPerMinute 計測のみ許可（BatteryResult から受け取る）。
 */

import type { RunTelemetry } from '@game/sim-core';
import { survivalStats, crashRate } from './metrics.js';

export const RUBRIC_VERSION = 1;

// ---- 重み（凍結） ----
const W_TIER1_SURVIVAL_IN_BAND = 0.30;
const W_TIER0_BASELINE         = 0.15;
const W_BOT_GAP                = 0.20;
const W_CRASH_FREE              = 0.20;
const W_HEADLESS_SPEED          = 0.15;

// ---- しきい値（凍結） ----
// tier1SurvivalInBand: [0.25, 0.95] × maxDuration
const BAND_LO_FRAC = 0.25;
const BAND_HI_FRAC = 0.95;

// tier0Baseline: < 0.25×maxDuration → 1; 0.95×maxDuration → 0
const BASE_LO_FRAC = 0.25; // score = 1 below this
const BASE_HI_FRAC = 0.95; // score = 0 at this

// botGap: ratio ≥ 2 → 1; ratio = 1 → 0
const GAP_RATIO_MIN = 1.0;
const GAP_RATIO_MAX = 2.0;

// headlessSpeed: ≥ 100 rpm → 1; ≤ 50 rpm → 0
const SPEED_MIN_RPM = 50;
const SPEED_MAX_RPM = 100;

// ---------------------------------------------------------------------------

export interface RubricComponents {
  tier1SurvivalInBand: number;
  tier0Baseline: number;
  botGap: number;
  crashFree: number;
  headlessSpeed: number;
}

export interface RubricScore {
  rubricVersion: number;
  components: RubricComponents;
  total: number;
}

/**
 * 帯域内スコア: medianTicks が [lo, hi] 内なら 1、外れたら線形減衰。
 * 帯域の半分逸脱で 0。
 */
function tier1SurvivalInBandScore(medianTicks: number, maxTicks: number): number {
  const lo = BAND_LO_FRAC * maxTicks;
  const hi = BAND_HI_FRAC * maxTicks;
  if (medianTicks >= lo && medianTicks <= hi) return 1;
  // 帯域幅の半分
  const halfWidth = (hi - lo) / 2;
  if (medianTicks < lo) {
    const diff = lo - medianTicks;
    return Math.max(0, 1 - diff / halfWidth);
  } else {
    // medianTicks > hi
    const diff = medianTicks - hi;
    return Math.max(0, 1 - diff / halfWidth);
  }
}

/**
 * Tier0 ベースラインスコア: medianTicks < 0.25×maxTicks → 1
 * 0.95×maxTicks で 0 になる線形減衰。
 */
function tier0BaselineScore(medianTicks: number, maxTicks: number): number {
  const lo = BASE_LO_FRAC * maxTicks;
  const hi = BASE_HI_FRAC * maxTicks;
  if (medianTicks < lo) return 1;
  if (medianTicks >= hi) return 0;
  return 1 - (medianTicks - lo) / (hi - lo);
}

/**
 * botGap スコア: tier1Median / tier0Median。比 ≥ 2 → 1、比 1 → 0、間は線形。
 * tier0Median が 0 の場合は ratio = GAP_RATIO_MAX（安全側）。
 */
function botGapScore(tier1Median: number, tier0Median: number): number {
  const ratio = tier0Median > 0 ? tier1Median / tier0Median : GAP_RATIO_MAX;
  if (ratio >= GAP_RATIO_MAX) return 1;
  if (ratio <= GAP_RATIO_MIN) return 0;
  return (ratio - GAP_RATIO_MIN) / (GAP_RATIO_MAX - GAP_RATIO_MIN);
}

/**
 * headlessSpeed スコア: runsPerMinute ≥ 100 → 1; ≤ 50 → 0; 間は線形。
 */
function headlessSpeedScore(runsPerMinute: number): number {
  if (runsPerMinute >= SPEED_MAX_RPM) return 1;
  if (runsPerMinute <= SPEED_MIN_RPM) return 0;
  return (runsPerMinute - SPEED_MIN_RPM) / (SPEED_MAX_RPM - SPEED_MIN_RPM);
}

export interface BatteryPair {
  /** Tier 0 バッテリー結果 */
  tier0Runs: RunTelemetry[];
  /** Tier 1 バッテリー結果 */
  tier1Runs: RunTelemetry[];
  /** runsPerMinute（tier0 + tier1 合算） */
  runsPerMinute: number;
  /** maxDurationSec（採点条件） */
  maxDurationSec: number;
}

/**
 * ルーブリック v1 採点。
 * maxDurationSec は SimConfig.maxDurationSec と一致する必要がある。
 */
export function scoreRubric(pair: BatteryPair): RubricScore {
  const { tier0Runs, tier1Runs, runsPerMinute, maxDurationSec } = pair;
  const dtSec = 1 / 60; // デフォルト dtSec（既定値と合わせる）
  const maxTicks = Math.floor(maxDurationSec / dtSec);

  const tier0Stats = survivalStats(tier0Runs);
  const tier1Stats = survivalStats(tier1Runs);
  const allRuns = [...tier0Runs, ...tier1Runs];

  const components: RubricComponents = {
    tier1SurvivalInBand: tier1SurvivalInBandScore(tier1Stats.median, maxTicks),
    tier0Baseline: tier0BaselineScore(tier0Stats.median, maxTicks),
    botGap: botGapScore(tier1Stats.median, tier0Stats.median),
    crashFree: crashRate(allRuns) === 0 ? 1 : 0,
    headlessSpeed: headlessSpeedScore(runsPerMinute),
  };

  const total =
    W_TIER1_SURVIVAL_IN_BAND * components.tier1SurvivalInBand +
    W_TIER0_BASELINE          * components.tier0Baseline +
    W_BOT_GAP                 * components.botGap +
    W_CRASH_FREE              * components.crashFree +
    W_HEADLESS_SPEED          * components.headlessSpeed;

  return { rubricVersion: RUBRIC_VERSION, components, total };
}
