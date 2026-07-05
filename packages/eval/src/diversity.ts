/**
 * 多様性スコア D_div — design.md §9.2 / M5-kickoff-prompt.md §2。
 *
 * 挙動署名（BuildSignature）→ 部分距離 δ_f → 加重距離 d_ij →
 * Rao の二次エントロピー → 有効ビルド数 D_div、の純関数パイプライン。
 *
 * Math.random 禁止・壁時計禁止・反復は安定順序（配列は常に添字昇順で走査）。
 * β_f・δ_f の定義は design.md §15 で凍結。値を変えない。
 */

import type { RunTelemetry } from '@game/sim-core';
import { mean, median } from './stats.js';

// ---------------------------------------------------------------------------
// 凍結定数（β_f。design.md §15「勝ち方の違い」の物差し）
// ---------------------------------------------------------------------------

/** killTimingDist の部分距離重み（凍結）。 */
export const BETA_KILL_TIMING = 1.0;
/** killDistanceDist の部分距離重み（凍結）。 */
export const BETA_KILL_DISTANCE = 1.0;
/** burstiness の部分距離重み（凍結）。 */
export const BETA_BURSTINESS = 0.5;
/** movementEntropy の部分距離重み（凍結）。 */
export const BETA_MOVEMENT_ENTROPY = 0.5;

/** Σβ_f（凍結。3.0）。behaviorDistance の正規化に使う。 */
export const BETA_SUM =
  BETA_KILL_TIMING + BETA_KILL_DISTANCE + BETA_BURSTINESS + BETA_MOVEMENT_ENTROPY;

// ---------------------------------------------------------------------------
// 型定義
// ---------------------------------------------------------------------------

export interface BuildSignature {
  buildId: string;
  /** clearPowerSeries をラン間で合算 → 確率分布に正規化（撃破タイミング曲線）。 */
  killTimingDist: number[];
  /** killDistanceHistogram をラン間で合算 → 確率分布に正規化（8 ビン）。 */
  killDistanceDist: number[];
  /** 各ランの damageDealtSeries の変動係数 CV → ラン間中央値。 */
  burstiness: number;
  /** 各ランの movementEntropy → ラン間中央値。 */
  movementEntropy: number;
}

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------

/**
 * 複数の series を要素ごとに合算する。series 長がラン間で異なる場合は
 * 短い方をゼロ埋めして最長に揃えてから合算する（早死にランのキルなしビンは 0 が意味的に正しい）。
 */
function sumSeriesPadded(series: number[][]): number[] {
  const maxLen = series.reduce((acc, s) => Math.max(acc, s.length), 0);
  const out = new Array(maxLen).fill(0) as number[];
  for (const s of series) {
    for (let i = 0; i < maxLen; i++) {
      out[i] += s[i] ?? 0;
    }
  }
  return out;
}

/** 合計で正規化して確率分布にする。合計 <= 0 なら全 0（ゼロ質量分布）。 */
function normalizeDist(values: number[]): number[] {
  const total = values.reduce((acc, v) => acc + v, 0);
  if (total <= 0) return values.map(() => 0);
  return values.map(v => v / total);
}

/**
 * 変動係数 CV = SD / mean。mean === 0（damageDealtSeries が全 0 のラン含む）なら 0。
 *
 * 注: 本プロジェクトの mean/SD 使用禁止（§10.5）は「支配ビルド検出の性能推定」の
 * 文脈での話であり、CV は挙動特徴量（勝ち方の記述）なのでここでは mean/SD を用いてよい
 * （M5-kickoff-prompt.md §2.1 の注記どおり）。
 */
function coefficientOfVariation(values: number[]): number {
  if (values.length === 0) return 0;
  const m = mean(values);
  if (m === 0) return 0;
  const variance = mean(values.map(v => (v - m) * (v - m)));
  const sd = Math.sqrt(variance);
  return sd / m;
}

/**
 * 分布がゼロ質量（全要素 0、または空配列）かどうか。
 */
function isZeroMass(dist: number[]): boolean {
  return dist.length === 0 || dist.every(v => v === 0);
}

/**
 * 1-Wasserstein 距離（正規化済み確率分布・順序つき）。
 * 両分布を同ビン数に（ゼロ埋めで）揃え、W1 = Σ_k |CDF_a(k) - CDF_b(k)| / nBins。
 * ゼロ質量規約は呼び出し側（behaviorDistance）で扱う。
 */
function wasserstein1(a: number[], b: number[]): number {
  const n = Math.max(a.length, b.length);
  if (n === 0) return 0;
  let cdfA = 0;
  let cdfB = 0;
  let sum = 0;
  for (let k = 0; k < n; k++) {
    cdfA += a[k] ?? 0;
    cdfB += b[k] ?? 0;
    sum += Math.abs(cdfA - cdfB);
  }
  return sum / n;
}

/**
 * 順序つき分布の部分距離 δ。ゼロ質量規約:
 * 両方ゼロ質量 → δ=0、片方だけゼロ質量 → δ=1（キルが無い挙動はキルする挙動と最大に異なる）。
 */
function orderedDistDelta(a: number[], b: number[]): number {
  const aZero = isZeroMass(a);
  const bZero = isZeroMass(b);
  if (aZero && bZero) return 0;
  if (aZero !== bZero) return 1;
  return wasserstein1(a, b);
}

// ---------------------------------------------------------------------------
// 2.1 挙動署名
// ---------------------------------------------------------------------------

/**
 * ラン群からビルドの挙動署名を計算する。
 * runs が空なら全フィールドがゼロ・空のシグネチャを返す。
 */
export function computeSignature(buildId: string, runs: RunTelemetry[]): BuildSignature {
  if (runs.length === 0) {
    return {
      buildId,
      killTimingDist: [],
      killDistanceDist: [],
      burstiness: 0,
      movementEntropy: 0,
    };
  }

  const killTimingDist = normalizeDist(sumSeriesPadded(runs.map(r => r.clearPowerSeries)));
  const killDistanceDist = normalizeDist(sumSeriesPadded(runs.map(r => r.killDistanceHistogram)));

  const burstinessPerRun = runs.map(r => coefficientOfVariation(r.damageDealtSeries));
  const burstiness = median(burstinessPerRun);

  const movementEntropy = median(runs.map(r => r.movementEntropy));

  return { buildId, killTimingDist, killDistanceDist, burstiness, movementEntropy };
}

// ---------------------------------------------------------------------------
// 2.2 部分距離と d_ij
// ---------------------------------------------------------------------------

/**
 * 2 つの挙動署名間の距離 d_ij ∈ [0,1]（design.md §9.2、β_f は本モジュールで凍結）。
 * d_ij = Σ β_f δ_f / Σ β_f。各 δ_f が真の距離（三角不等式）なので加重平均も距離。
 */
export function behaviorDistance(a: BuildSignature, b: BuildSignature): number {
  const deltaKillTiming = orderedDistDelta(a.killTimingDist, b.killTimingDist);
  const deltaKillDistance = orderedDistDelta(a.killDistanceDist, b.killDistanceDist);

  // burstiness: s(x) = x/(1+x) で [0,1) に圧縮してから絶対差
  const sBurstA = a.burstiness / (1 + a.burstiness);
  const sBurstB = b.burstiness / (1 + b.burstiness);
  const deltaBurstiness = Math.abs(sBurstA - sBurstB);

  const deltaMovementEntropy = Math.abs(a.movementEntropy - b.movementEntropy);

  const weighted =
    BETA_KILL_TIMING * deltaKillTiming +
    BETA_KILL_DISTANCE * deltaKillDistance +
    BETA_BURSTINESS * deltaBurstiness +
    BETA_MOVEMENT_ENTROPY * deltaMovementEntropy;

  return weighted / BETA_SUM;
}

// ---------------------------------------------------------------------------
// 2.3 Rao → 有効ビルド数
// ---------------------------------------------------------------------------

export interface RaoDiversityResult {
  Q: number;
  dDiv: number;
}

/**
 * Rao の二次エントロピー → 有効ビルド数（design.md §9.2）。
 * p_i = w_i / Σw_j（呼び出し側が重みを与える）。Σw <= 0 なら { Q: 0, dDiv: 1 }。
 * Q = Σ_i Σ_j p_i p_j d_ij、D_div = 1/(1-Q)。浮動小数点対策で Q は min(Q, 1-1e-9) にクランプ。
 */
export function raoDiversity(
  weights: number[],
  distance: (i: number, j: number) => number,
): RaoDiversityResult {
  const total = weights.reduce((acc, w) => acc + w, 0);
  if (total <= 0) return { Q: 0, dDiv: 1 };

  const n = weights.length;
  const p = weights.map(w => w / total);

  let Q = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      Q += p[i]! * p[j]! * distance(i, j);
    }
  }
  const clampedQ = Math.min(Q, 1 - 1e-9);
  const dDiv = 1 / (1 - clampedQ);
  return { Q: clampedQ, dDiv };
}

export interface DiversityScoreInput {
  signature: BuildSignature;
  weight: number;
}

export interface DiversityScoreResult {
  Q: number;
  dDiv: number;
  /** ビルド間の behaviorDistance 行列（対角は 0）。 */
  pairwise: number[][];
}

/**
 * ビルド群の挙動署名・重みから D_div を計算する（design.md §9.2 の全体パイプライン）。
 */
export function diversityScore(builds: DiversityScoreInput[]): DiversityScoreResult {
  const n = builds.length;
  const pairwise: number[][] = Array.from({ length: n }, () => new Array(n).fill(0) as number[]);

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      pairwise[i]![j] = behaviorDistance(builds[i]!.signature, builds[j]!.signature);
    }
  }

  const weights = builds.map(b => b.weight);
  const { Q, dDiv } = raoDiversity(weights, (i, j) => pairwise[i]![j]!);

  return { Q, dDiv, pairwise };
}
