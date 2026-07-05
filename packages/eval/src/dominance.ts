/**
 * 支配ビルド検出 — design.md §10.5 タイプ 1・2。
 *
 * 平均・標準偏差禁止（支配ビルド自身が推定量を汚染するため）。
 * 中央値・MAD のみ使用。Math.random 禁止・壁時計禁止（純関数）。
 *
 * 凍結しきい値（§12）:
 *   c     = 3    ロバスト z の支配/死に判定閾値
 *   p*    = 0.6  採択率支配の閾値
 *   T_min = 0.5 × maxTicks  絶対床の最低到達目標
 *   q     = 0.5  T_min 到達率の下限
 */

import type { RunTelemetry } from '@game/sim-core';
import { median, robustZ } from './stats.js';

// ---------------------------------------------------------------------------
// 凍結定数（§12 の表と一致）
// ---------------------------------------------------------------------------

/** ロバスト z の支配/死に判定しきい値（凍結）。 */
export const DOMINANCE_C = 3;

/** 採択率支配のしきい値（凍結）。 */
export const ADOPTION_P_STAR = 0.6;

/** T_min 係数（凍結）。T_min = T_MIN_FACTOR × maxTicks */
export const T_MIN_FACTOR = 0.5;

/** T_min 到達率の下限（凍結）。 */
export const FLOOR_Q = 0.5;

// ---------------------------------------------------------------------------
// 型定義
// ---------------------------------------------------------------------------

/** 1 ビルドのバッテリー結果（CRN: 全ビルド同一シード集合）。 */
export interface BuildPerformance {
  /** 正規化キー（normalizeBuild で得たレベル無視のアイテムID結合）。 */
  buildId: string;
  /** シードごとの生存 tick（CRN で全ビルド同一シード集合）。 */
  survivalTicks: number[];
  /** T_min（0.5×maxTicks）に到達したラン数。 */
  reachedTmin: number;
  /** 総ラン数。 */
  totalRuns: number;
}

/** detectDominance の出力。 */
export interface DominanceReport {
  /** z > c のビルド（支配）。 */
  dominant: { buildId: string; z: number }[];
  /** z < −c または絶対床割れのビルド（死に）。 */
  dead: { buildId: string; z: number }[];
  /** 到達率 < q のビルド（絶対床割れ）。 */
  floorFailures: { buildId: string; reachRate: number }[];
  /** 全ビルドのロバスト z スコア（中央値生存 tick ベース）。 */
  zScores: Record<string, number>;
}

/** detectDominance の設定（凍結しきい値のオーバーライドは受け入れテスト専用）。 */
export interface DominanceConfig {
  /** ロバスト z の支配/死に判定しきい値（既定 3）。 */
  c?: number;
  /** T_min 係数（既定 0.5）。 */
  tMinFactor?: number;
  /** T_min 到達率の下限（既定 0.5）。 */
  floorQ?: number;
}

/** detectAdoptionDominance の出力。 */
export interface AdoptionReport {
  /** 正規化ビルドごとの採択率 π_i。 */
  shares: Record<string, number>;
  /** π_i > p*（0.6）のビルド。 */
  dominant: string[];
  /** 1 / Σ π_i²（Simpson の逆数、参考値）。 */
  effectiveBuildCount: number;
}

// ---------------------------------------------------------------------------
// normalizeBuild
// ---------------------------------------------------------------------------

/**
 * buildId（例 `"axe:3|wand:2|power:1"`）からレベルを落とし、
 * アイテム ID のソート済み結合（例 `"axe|power|wand"`）を返す。
 *
 * 空文字列の場合は空文字列を返す。
 */
export function normalizeBuild(buildId: string): string {
  if (!buildId) return '';
  const ids = buildId.split('|').map(part => {
    // "id:level" → "id"（コロンで分割して前半を取る）
    const colonIdx = part.indexOf(':');
    return colonIdx >= 0 ? part.slice(0, colonIdx) : part;
  });
  // アイテム ID をアルファベット順にソートして結合
  ids.sort();
  return ids.join('|');
}

// ---------------------------------------------------------------------------
// detectDominance（タイプ 1: 生存力の支配）
// ---------------------------------------------------------------------------

/**
 * 生存力の支配を検出する（design.md §10.5 タイプ 1）。
 *
 * 性能指標 P_i = ビルド i の生存 tick 中央値。
 * ロバスト z（中央値・MAD）を用いて支配/死に判定する。
 * 絶対床: T_min 到達率 < q なら dead に追加（floorFailures にも記録）。
 */
export function detectDominance(
  builds: BuildPerformance[],
  config?: DominanceConfig,
): DominanceReport {
  const c = config?.c ?? DOMINANCE_C;
  const tMinFactor = config?.tMinFactor ?? T_MIN_FACTOR;
  const floorQ = config?.floorQ ?? FLOOR_Q;

  const report: DominanceReport = {
    dominant: [],
    dead: [],
    floorFailures: [],
    zScores: {},
  };

  if (builds.length === 0) return report;

  // 各ビルドの性能指標 P_i = 生存 tick 中央値
  const medians = builds.map(b => median(b.survivalTicks));

  // maxTicks = 全ビルド・全シードの生存 tick の最大値
  const maxTicks = Math.max(
    ...builds.flatMap(b => b.survivalTicks),
    0,
  );
  const tMin = tMinFactor * maxTicks;

  // ロバスト z スコアを計算（MAD=0 なら全 z=0）
  const zs = robustZ(medians);

  for (let i = 0; i < builds.length; i++) {
    const b = builds[i]!;
    const z = zs[i]!;
    report.zScores[b.buildId] = z;

    // 絶対床チェック
    const reachRate = b.totalRuns > 0 ? b.reachedTmin / b.totalRuns : 0;
    const floorFail = reachRate < floorQ;

    if (floorFail) {
      report.floorFailures.push({ buildId: b.buildId, reachRate });
    }

    if (z > c) {
      // 支配
      report.dominant.push({ buildId: b.buildId, z });
    } else if (z < -c || floorFail) {
      // 死に（統計的外れ値 OR 絶対床割れ）
      // 重複を避けるため同一 buildId を 2 度追加しない
      if (!report.dead.some(d => d.buildId === b.buildId)) {
        report.dead.push({ buildId: b.buildId, z });
      }
    }
  }

  return report;
}

// ---------------------------------------------------------------------------
// detectAdoptionDominance（タイプ 2: 選択肢空間の支配）
// ---------------------------------------------------------------------------

/**
 * 選択肢空間の支配を検出する（design.md §10.5 タイプ 2）。
 *
 * 入力は自由選択ボット（greedy-dps ポリシー）のバッテリー結果。
 * buildId を normalizeBuild で正規化して採択率 π_i を計算する。
 * π_i > p*（0.6）なら dominant。
 */
export function detectAdoptionDominance(
  freeChoiceRuns: RunTelemetry[],
  pStar?: number,
): AdoptionReport {
  const threshold = pStar ?? ADOPTION_P_STAR;

  const counts: Record<string, number> = {};
  let total = 0;

  for (const run of freeChoiceRuns) {
    const key = normalizeBuild(run.buildId);
    if (!key) continue; // 空ビルドは無視
    counts[key] = (counts[key] ?? 0) + 1;
    total++;
  }

  const shares: Record<string, number> = {};
  let sumSquares = 0;

  if (total > 0) {
    for (const [key, count] of Object.entries(counts)) {
      const pi = count / total;
      shares[key] = pi;
      sumSquares += pi * pi;
    }
  }

  const effectiveBuildCount = sumSquares > 0 ? 1 / sumSquares : 0;

  const dominant = Object.entries(shares)
    .filter(([, pi]) => pi > threshold)
    .map(([key]) => key);

  return { shares, dominant, effectiveBuildCount };
}
