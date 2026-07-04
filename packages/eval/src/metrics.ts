/**
 * 客観メトリクス群 — design.md §9.1 M3 範囲。
 * RunTelemetry[] を入力とする純関数。壁時計禁止・Math.random 禁止。
 */

import type { RunTelemetry } from '@game/sim-core';
import { median, percentile, sortedAsc, mean } from './stats.js';

// ---------------------------------------------------------------------------
// survivalStats
// ---------------------------------------------------------------------------

export interface SurvivalStats {
  median: number;
  p10: number;
  p90: number;
  mean: number;
}

/**
 * 生存 tick 分布の統計量。ソートは安定（ES2019 以降保証）。
 */
export function survivalStats(runs: RunTelemetry[]): SurvivalStats {
  const ticks = runs.map(r => r.survivalTicks);
  const sorted = sortedAsc(ticks);
  return {
    median: percentile(sorted, 0.5),
    p10: percentile(sorted, 0.1),
    p90: percentile(sorted, 0.9),
    mean: mean(ticks),
  };
}

// ---------------------------------------------------------------------------
// powerRace
// ---------------------------------------------------------------------------

export interface PowerRaceBin {
  binIndex: number;
  enemyPressureMedian: number;
  clearPowerMedian: number;
}

/**
 * ビンごとの enemyPressureSeries / clearPowerSeries の中央値カーブ。
 * 各ランの series 長が異なる場合は共通ビン数（最小値）まで使用する。
 */
export function powerRace(runs: RunTelemetry[]): PowerRaceBin[] {
  if (runs.length === 0) return [];
  const minBins = Math.min(...runs.map(r => r.enemyPressureSeries.length));
  const result: PowerRaceBin[] = [];
  for (let b = 0; b < minBins; b++) {
    const pressures = runs.map(r => r.enemyPressureSeries[b]!);
    const clears = runs.map(r => r.clearPowerSeries[b]!);
    result.push({
      binIndex: b,
      enemyPressureMedian: median(pressures),
      clearPowerMedian: median(clears),
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// crashRate
// ---------------------------------------------------------------------------

/**
 * crashed ランの割合（0..1）。ランが 0 件なら 0。
 */
export function crashRate(runs: RunTelemetry[]): number {
  if (runs.length === 0) return 0;
  const crashed = runs.filter(r => r.crashed).length;
  return crashed / runs.length;
}
