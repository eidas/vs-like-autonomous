/**
 * 難易度カーブ適合度 G_diff — design.md §9.3 / M5-kickoff-prompt.md §3。
 *
 * clearPowerSeries・enemyPressureSeries から難易度曲線 m(t)（正規化パワーレース余裕、
 * 高いほど楽）を作り、回廊逸脱（水準）・崖（傾き超過）・粗さ（曲率）を別罰則として評価する。
 *
 * Math.random 禁止・壁時計禁止・反復は安定順序。凍結値（design.md §12）は本モジュールで固定。
 */

import type { RunTelemetry } from '@game/sim-core';
import { median } from './stats.js';

// ---------------------------------------------------------------------------
// 凍結定数（§12）
// ---------------------------------------------------------------------------

/** 回廊半幅（凍結・正規化）。[center-0.12, center+0.12]。 */
export const CORRIDOR_HALF_WIDTH = 0.12;
/** P_band 重み（凍結）。 */
export const BETA_BAND = 1.0;
/** P_cliff 重み（凍結）。 */
export const BETA_CLIFF = 1.0;
/** P_rough 重み（凍結）。 */
export const BETA_ROUGH = 0.5;
/** 楽すぎ側ヒンジ二乗係数（凍結）。 */
export const A_OVER = 1.0;
/** 難しすぎ側ヒンジ二乗係数（凍結）。design.md の設計哲学どおり a_under > a_over。 */
export const A_UNDER = 1.5;

const DEFAULT_CORRIDOR_CENTER = 0.5;
/** 既定の許容傾き（1 秒あたり）。初期値であり凍結ではない。 */
const DEFAULT_TAU_PER_SEC = 0.02;

/** difficultyFitSurvival の生存曲線 m(t) 判定に使う固定 dtSec（M6a-kickoff-prompt.md §1）。 */
const SURVIVAL_DT_SEC = 1 / 60;
/** 回廊中心曲線の始点（t=0）。 */
const SURVIVAL_CENTER_START = 1.0;
/** 回廊中心曲線の傾き係数（t=maxDurationSec で 1.0 − 0.4 = 0.6）。 */
const SURVIVAL_CENTER_SLOPE = 0.4;

/**
 * G_diff の m(t) 定義バージョン識別子（測定エポックの記録用）。
 * difficultyFit（share 版、既定回廊中心 0.5）は 'share-v1' 相当だが、
 * 既存コードとの互換のためこの識別子は difficultyFitSurvival 専用として導入する。
 */
export const GDIFF_M_VERSION = 'survival-v1';

// ---------------------------------------------------------------------------
// 型定義
// ---------------------------------------------------------------------------

export interface BossWindow {
  fromSec: number;
  toSec: number;
}

export interface DifficultyFitOptions {
  /**
   * 回廊中心（既定 0.5）。
   * difficultyFitSurvival では「定数」の意味になる（テスト用オーバーライド）。
   * 省略時は difficultyFitSurvival 側の曲線 center_k = 1.0 − 0.4·(t_k/maxDurationSec) を使う。
   */
  corridorCenter?: number;
  /** ボス窓（この区間は P_cliff・P_rough から除外。P_band には含める）。既定 []。 */
  bossWindows?: BossWindow[];
  /** 許容傾き τ（1 秒あたり。既定 0.02。初期値であり凍結ではない）。 */
  tauPerSec?: number;
}

export interface DifficultyFitResult {
  gDiff: number;
  penalty: number;
  pBand: number;
  pCliff: number;
  pRough: number;
  /** 平滑化後の m(t) ビン列（P_band/P_cliff/P_rough すべてがこの一本の曲線を評価する）。 */
  m: number[];
}

// ---------------------------------------------------------------------------
// m(t) の構築
// ---------------------------------------------------------------------------

/**
 * m(t_k) = ビン k のラン間中央値による正規化パワーレース余裕。
 * m_k = C_k / (C_k + P_k + 1e-9)。C = clearPowerSeries 中央値、P = enemyPressureSeries 中央値。
 * 高いほど楽（§12 の a_over「楽すぎ」と整合する向き）。
 * runs が空、または series 長が全ラン 0 の場合は空配列を返す。
 */
function computeRawM(runs: RunTelemetry[]): number[] {
  if (runs.length === 0) return [];
  const minBins = runs.reduce(
    (acc, r) => Math.min(acc, r.clearPowerSeries.length, r.enemyPressureSeries.length),
    Infinity,
  );
  if (!Number.isFinite(minBins) || minBins <= 0) return [];

  const m: number[] = [];
  for (let k = 0; k < minBins; k++) {
    const cVals = runs.map(r => r.clearPowerSeries[k]!);
    const pVals = runs.map(r => r.enemyPressureSeries[k]!);
    const C = median(cVals);
    const P = median(pVals);
    m.push(C / (C + P + 1e-9));
  }
  return m;
}

/**
 * ガウスカーネルによる平滑化（σ = 1 ビン、半径 2 ビン、境界は重み再正規化）。
 * 微分の前に必ずこれを適用する（生データを直接微分すると崖罰が暴発する）。
 */
function gaussianSmooth(values: number[]): number[] {
  const n = values.length;
  if (n === 0) return [];
  const radius = 2;
  const sigma = 1;
  const kernel: number[] = [];
  for (let d = -radius; d <= radius; d++) {
    kernel.push(Math.exp(-(d * d) / (2 * sigma * sigma)));
  }

  const out = new Array(n).fill(0) as number[];
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let wsum = 0;
    for (let d = -radius; d <= radius; d++) {
      const j = i + d;
      if (j < 0 || j >= n) continue;
      const w = kernel[d + radius]!;
      sum += w * values[j]!;
      wsum += w;
    }
    out[i] = wsum > 0 ? sum / wsum : values[i]!;
  }
  return out;
}

/** 中心差分による一階導関数。境界は片側差分。n < 2 なら全 0。 */
function firstDerivative(values: number[], dt: number): number[] {
  const n = values.length;
  const out = new Array(n).fill(0) as number[];
  if (n < 2) return out;
  for (let i = 0; i < n; i++) {
    if (i === 0) out[i] = (values[1]! - values[0]!) / dt;
    else if (i === n - 1) out[i] = (values[n - 1]! - values[n - 2]!) / dt;
    else out[i] = (values[i + 1]! - values[i - 1]!) / (2 * dt);
  }
  return out;
}

/** 中心差分による二階導関数。内部点のみ計算し、境界は 0（曲率が未定義のため罰則を課さない）。n < 3 なら全 0。 */
function secondDerivative(values: number[], dt: number): number[] {
  const n = values.length;
  const out = new Array(n).fill(0) as number[];
  if (n < 3) return out;
  for (let i = 1; i < n - 1; i++) {
    out[i] = (values[i + 1]! - 2 * values[i]! + values[i - 1]!) / (dt * dt);
  }
  return out;
}

function isInBossWindow(tk: number, windows: BossWindow[]): boolean {
  return windows.some(w => tk >= w.fromSec && tk < w.toSec);
}

// ---------------------------------------------------------------------------
// 共有罰則コア（difficultyFit・difficultyFitSurvival 共通）
// ---------------------------------------------------------------------------

/**
 * P_band/P_cliff/P_rough/Penalty/G_diff の共通計算コア（design.md §9.3）。
 *
 * P_band  = Σ_k Δt·[a_over·(m-U_k)₊² + a_under·(L_k-m)₊²]（回廊内なら罰ゼロ、非対称ヒンジ二乗）
 * P_cliff = Σ_k Δt·(|m'|-τ)₊²（ボス窓のビンは除外）
 * P_rough = Σ_k Δt·(m'')²（ボス窓のビンは除外）
 * Penalty = β1·P_band + β2·P_cliff + β3·P_rough、G_diff = exp(-Penalty)
 *
 * centerAt(k) はビン k の回廊中心（difficultyFit は定数、difficultyFitSurvival は曲線）。
 * rawM が空、またはビン数が少ない場合でも特別扱いで固定値を返さない
 * （firstDerivative/secondDerivative の自然なガードに任せる）。
 */
function penaltyCore(
  rawM: number[],
  binSec: number,
  centerAt: (k: number) => number,
  bossWindows: BossWindow[],
  tauPerSec: number,
): DifficultyFitResult {
  const m = gaussianSmooth(rawM);
  const n = m.length;

  // P_band（全ビン、ボス窓も含める）
  let pBand = 0;
  for (let k = 0; k < n; k++) {
    const center = centerAt(k);
    const U = center + CORRIDOR_HALF_WIDTH;
    const L = center - CORRIDOR_HALF_WIDTH;
    const mk = m[k]!;
    const over = Math.max(0, mk - U);
    const under = Math.max(0, L - mk);
    pBand += binSec * (A_OVER * over * over + A_UNDER * under * under);
  }

  // P_cliff（ボス窓のビンは除外。n < 2 なら firstDerivative が全 0 を返すので自然に 0）
  const mPrime = firstDerivative(m, binSec);
  let pCliff = 0;
  for (let k = 0; k < n; k++) {
    const tk = k * binSec;
    if (isInBossWindow(tk, bossWindows)) continue;
    const excess = Math.abs(mPrime[k]!) - tauPerSec;
    if (excess > 0) pCliff += binSec * excess * excess;
  }

  // P_rough（ボス窓のビンは除外。n < 3 なら secondDerivative が全 0 を返すので自然に 0）
  const mDoublePrime = secondDerivative(m, binSec);
  let pRough = 0;
  for (let k = 0; k < n; k++) {
    const tk = k * binSec;
    if (isInBossWindow(tk, bossWindows)) continue;
    pRough += binSec * mDoublePrime[k]! * mDoublePrime[k]!;
  }

  const penalty = BETA_BAND * pBand + BETA_CLIFF * pCliff + BETA_ROUGH * pRough;
  const gDiff = Math.exp(-penalty);

  return { gDiff, penalty, pBand, pCliff, pRough, m };
}

// ---------------------------------------------------------------------------
// difficultyFit
// ---------------------------------------------------------------------------

/**
 * 難易度適合度を計算する（design.md §9.3）。m(t) はビット単位の集計余裕
 * m_k = C_k/(C_k+P_k+1e-9)（§9.3・computeRawM）。回廊中心は定数（既定 0.5）。
 *
 * 罰則の計算は penaltyCore（difficultyFitSurvival と共有）に委譲する。
 * 挙動は M5 実装からビット単位で不変（既存 M5 テストは無変更で緑のまま）。
 */
export function difficultyFit(
  runs: RunTelemetry[],
  binSec: number,
  opts?: DifficultyFitOptions,
): DifficultyFitResult {
  const corridorCenter = opts?.corridorCenter ?? DEFAULT_CORRIDOR_CENTER;
  const bossWindows = opts?.bossWindows ?? [];
  const tauPerSec = opts?.tauPerSec ?? DEFAULT_TAU_PER_SEC;

  const rawM = computeRawM(runs);
  return penaltyCore(rawM, binSec, () => corridorCenter, bossWindows, tauPerSec);
}

// ---------------------------------------------------------------------------
// difficultyFitSurvival（M6a-kickoff-prompt.md §1）
// ---------------------------------------------------------------------------

/**
 * m_k = ビン k の末尾時刻 t_k=(k+1)·binSec 時点で生存しているランの割合 ∈ [0,1]。
 * survivalTicks ≥ t_k/dtSec（dtSec=1/60 固定）で判定。ビン数 = ceil(maxDurationSec/binSec)。
 * runs が空なら空配列（computeRawM と同じ規約）。
 */
function computeSurvivalM(runs: RunTelemetry[], binSec: number, maxDurationSec: number): number[] {
  if (runs.length === 0) return [];
  const numBins = Math.ceil(maxDurationSec / binSec);
  const m: number[] = [];
  for (let k = 0; k < numBins; k++) {
    const tkEnd = (k + 1) * binSec;
    const thresholdTicks = tkEnd / SURVIVAL_DT_SEC;
    let survivingCount = 0;
    for (const r of runs) {
      if (r.survivalTicks >= thresholdTicks) survivingCount++;
    }
    m.push(survivingCount / runs.length);
  }
  return m;
}

/**
 * 生存曲線ベースの難易度適合度（design.md §9.3 の「瞬間死亡ハザード」系。
 * M6a-kickoff-prompt.md §1、HANDOFF §3.9 の宿題）。
 *
 * 現行 difficultyFit（m=C/(C+P)）はスケール混在で符号が逆に出ることがあるため
 * （Tier1 に簡単すぎる現状を「難しすぎ」と誤読）、バランスループのターゲットには
 * こちらを使う。回廊中心は曲線 center_k = 1.0 − 0.4·(t_k/maxDurationSec)
 * （t=0 で 1.0 → 終端で 0.6 の線形）。opts.corridorCenter を渡すとテスト用に定数へ切り替わる。
 * 罰則・凍結値・平滑化・微分は difficultyFit と共有の penaltyCore を使う。
 */
export function difficultyFitSurvival(
  runs: RunTelemetry[],
  binSec: number,
  maxDurationSec: number,
  opts?: DifficultyFitOptions,
): DifficultyFitResult {
  const bossWindows = opts?.bossWindows ?? [];
  const tauPerSec = opts?.tauPerSec ?? DEFAULT_TAU_PER_SEC;
  const constantCenter = opts?.corridorCenter;

  const rawM = computeSurvivalM(runs, binSec, maxDurationSec);
  const centerAt = (k: number): number => {
    if (constantCenter !== undefined) return constantCenter;
    if (maxDurationSec <= 0) return SURVIVAL_CENTER_START;
    const tkEnd = (k + 1) * binSec;
    return SURVIVAL_CENTER_START - SURVIVAL_CENTER_SLOPE * (tkEnd / maxDurationSec);
  };

  return penaltyCore(rawM, binSec, centerAt, bossWindows, tauPerSec);
}
