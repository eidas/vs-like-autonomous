/**
 * ヘルスメトリクス — 1 コンテンツ × 1 シードブロックの評価（M6a-kickoff-prompt.md §2.1）。
 *
 * 純関数（内部で乱数・壁時計は使わない。runBattery/runBuildMatrix 内部の壁時計計測は
 * 呼び出すが結果を取り込まない）。同一入力（content・seeds）で 2 回呼んでもビット一致する。
 */

import type { SimContent, RunTelemetry } from '@game/sim-core';
import { GreedySurvivalBot, IdleBot, GreedyDpsPolicy } from '@game/bots';
import { runBattery, runBuildMatrix } from '@game/harness';
import { computeSignature, diversityScore, difficultyFitSurvival, median } from '@game/eval';
import { MAX_DURATION_SEC, MAX_TICKS, BIN_SEC } from './constants.js';

export interface BlockMatrixEntry {
  buildId: string;
  telemetries: RunTelemetry[];
}

export interface BlockMetrics {
  /** 4 単武器ビルド行列（runBuildMatrix, Tier1）→ diversityScore。 */
  dDiv: number;
  /** Tier1 自由選択（greedy-dps）→ difficultyFitSurvival。 */
  gDiff: number;
  /** 自由選択ランのシード毎生存 tick（ブロック内、シード昇順）。 */
  tier1SurvivalTicks: number[];
  /** idle ランの同上。 */
  tier0SurvivalTicks: number[];
  /** 全ラン合計のクラッシュ数。 */
  crashes: number;
  /** 採択率・支配 z の集計用に保持する自由選択ランのテレメトリ。 */
  freeChoiceRuns: RunTelemetry[];
  /** ビルド行列のテレメトリ（支配ビルド検出の集計用）。 */
  matrixTelemetries: BlockMatrixEntry[];
}

/**
 * D_div の重み w_i = median(survivalTicks)/maxTicks（m5-report.ts と同じ規約）。
 */
function buildMatrixDDiv(matrix: BlockMatrixEntry[]): number {
  const builds = matrix.map(entry => {
    const signature = computeSignature(entry.buildId, entry.telemetries);
    const ticks = entry.telemetries.map(t => t.survivalTicks);
    const weight = MAX_TICKS > 0 ? median(ticks) / MAX_TICKS : 0;
    return { signature, weight };
  });
  return diversityScore(builds).dDiv;
}

/**
 * 1 コンテンツ × 1 シードブロック（seeds、通常 5 個・昇順）の評価。
 * binSec=BIN_SEC・maxDurationSec は呼び出し側から渡す（ブロック単体でも、
 * ホールドアウトの全シード一括呼び出しでも同じ関数を使う）。
 */
export function evaluateBlock(
  content: SimContent,
  seeds: number[],
  maxDurationSec: number = MAX_DURATION_SEC,
): BlockMetrics {
  const config = { maxDurationSec };

  // ビルド行列（4 単武器ビルド、Tier1 greedy-survival、CRN 同一シード）
  const targetBuilds = content.weapons.map(w => [w.id]);
  const matrixTelemetries = runBuildMatrix({
    targetBuilds,
    seeds,
    content,
    config,
    botFactory: () => new GreedySurvivalBot(),
  });
  const dDiv = buildMatrixDDiv(matrixTelemetries);

  // Tier1 自由選択（greedy-dps ポリシー）
  const freeChoiceResult = runBattery({
    seeds,
    botFactory: () => new GreedySurvivalBot(),
    content,
    config,
    upgradePolicy: new GreedyDpsPolicy(),
  });
  const gDiff = difficultyFitSurvival(freeChoiceResult.telemetries, BIN_SEC, maxDurationSec).gDiff;

  // Tier0（idle）
  const tier0Result = runBattery({
    seeds,
    botFactory: () => new IdleBot(),
    content,
    config,
  });

  const crashes =
    matrixTelemetries.reduce((acc, e) => acc + e.telemetries.filter(t => t.crashed).length, 0) +
    freeChoiceResult.telemetries.filter(t => t.crashed).length +
    tier0Result.telemetries.filter(t => t.crashed).length;

  return {
    dDiv,
    gDiff,
    tier1SurvivalTicks: freeChoiceResult.telemetries.map(t => t.survivalTicks),
    tier0SurvivalTicks: tier0Result.telemetries.map(t => t.survivalTicks),
    crashes,
    freeChoiceRuns: freeChoiceResult.telemetries,
    matrixTelemetries,
  };
}
