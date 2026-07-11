/**
 * evaluateGuardrails 本体の評価ロジックのユニットテスト（合成テレメトリ）。
 *
 * 検証者追加（M6a 敵対的検証）: decide.test.ts の G1〜G5 テストは手書きの
 * GuardrailReport を decideExperiment に渡しており、evaluateGuardrails 本体の
 * pass/fail 計算には G2 の重い E2E 以外の牙がなかった（G4/G5 の評価式には牙ゼロ）。
 * evaluateGuardrails を pass=true 固定に破壊しても decide.test.ts が全緑のまま
 * だったことを破壊注入で確認したため、本ファイルで各ガードレールの評価式そのものを
 * 違反入力 → fail / 正常入力 → pass の両方向でピン留めする。
 */

import { describe, it, expect } from 'vitest';
import type { RunTelemetry } from '@game/sim-core';
import { evaluateGuardrails } from '../src/index.js';
import type { GuardrailInput } from '../src/index.js';

function fakeRun(overrides: Partial<RunTelemetry> = {}): RunTelemetry {
  return {
    seed: 0,
    endedReason: 'survived',
    survivalTicks: 3600,
    survivalTimeSec: 60,
    peakEntityCount: 0,
    totalContactEvents: 0,
    kills: 0,
    playerHpRemaining: 100,
    traceChecksum: 0,
    rngFinalState: 0,
    enemyPressureSeries: [],
    clearPowerSeries: [],
    damageDealtSeries: [],
    crashed: false,
    buildId: 'wand:1',
    levelUpTimes: [],
    finalLevel: 1,
    killDistanceHistogram: [0, 0, 0, 0, 0, 0, 0, 0],
    movementEntropy: 0,
    ...overrides,
  };
}

function matrixEntry(buildId: string, survivalTicks: number[]): { buildId: string; telemetries: RunTelemetry[] } {
  return { buildId, telemetries: survivalTicks.map(t => fakeRun({ survivalTicks: t, buildId })) };
}

/** 全ガードレールが合格するはずの健全な入力。 */
function healthyInput(): GuardrailInput {
  const spreadRuns = [
    fakeRun({ buildId: 'wand:1' }),
    fakeRun({ buildId: 'axe:1' }),
    fakeRun({ buildId: 'knife:1' }),
    fakeRun({ buildId: 'orbit:1' }),
  ];
  const balancedMatrix = [
    matrixEntry('wand', [3000, 3100, 2900]),
    matrixEntry('axe', [2950, 3050, 3000]),
    matrixEntry('knife', [3100, 2900, 3020]),
    matrixEntry('orbit', [2980, 3010, 3060]),
  ];
  return {
    candidateCrashes: 0,
    candidateTier1SurvivalTicks: [3600, 3200, 2800, 3600, 2000],
    candidateTier0SurvivalTicks: [400, 600, 800, 500, 700],
    baselineFreeChoiceRuns: spreadRuns,
    candidateFreeChoiceRuns: spreadRuns,
    baselineMatrixTelemetries: balancedMatrix,
    candidateMatrixTelemetries: balancedMatrix,
  };
}

describe('M6a 検証者追加 - evaluateGuardrails 本体の牙', () => {
  it('健全な入力 -> G1〜G5 全て pass、総合 pass=true', () => {
    const report = evaluateGuardrails(healthyInput());
    expect(report.g1CrashFree.pass).toBe(true);
    expect(report.g2Tier1Range.pass).toBe(true);
    expect(report.g3Tier0Range.pass).toBe(true);
    expect(report.g4AdoptionNonInferior.pass).toBe(true);
    expect(report.g5DominanceNonInferior.pass).toBe(true);
    expect(report.pass).toBe(true);
  });

  it('G1: candidateCrashes=1 -> g1 fail・総合 fail', () => {
    const report = evaluateGuardrails({ ...healthyInput(), candidateCrashes: 1 });
    expect(report.g1CrashFree.pass).toBe(false);
    expect(report.pass).toBe(false);
  });

  it('G2: Tier1 生存中央値がレンジ下限 1800 割れ -> g2 fail・総合 fail', () => {
    const report = evaluateGuardrails({
      ...healthyInput(),
      candidateTier1SurvivalTicks: [500, 600, 700, 800, 900], // median 700 < 1800
    });
    expect(report.g2Tier1Range.pass).toBe(false);
    expect(report.g2Tier1Range.detail.tier1Median).toBe(700);
    expect(report.pass).toBe(false);
  });

  it('G3: Tier0 生存中央値がレンジ上限 1800 超え（Tier0 が生きすぎる改変）-> g3 fail・総合 fail', () => {
    const report = evaluateGuardrails({
      ...healthyInput(),
      candidateTier0SurvivalTicks: [3600, 3600, 3600, 3500, 3400], // median 3600 > 1800
    });
    expect(report.g3Tier0Range.pass).toBe(false);
    expect(report.pass).toBe(false);
  });

  it('G4: 候補の採択率集中（ベースライン max 0.5 -> 候補 1.0）が許容幅 +0.05 を超える -> g4 fail・総合 fail', () => {
    const baselineSpread = [
      fakeRun({ buildId: 'wand:1' }),
      fakeRun({ buildId: 'wand:1' }),
      fakeRun({ buildId: 'axe:1' }),
      fakeRun({ buildId: 'knife:1' }),
    ]; // max share 0.5
    const candidateConcentrated = [
      fakeRun({ buildId: 'wand:1' }),
      fakeRun({ buildId: 'wand:1' }),
      fakeRun({ buildId: 'wand:1' }),
      fakeRun({ buildId: 'wand:1' }),
    ]; // max share 1.0 > 0.5 + 0.05
    const report = evaluateGuardrails({
      ...healthyInput(),
      baselineFreeChoiceRuns: baselineSpread,
      candidateFreeChoiceRuns: candidateConcentrated,
    });
    expect(report.g4AdoptionNonInferior.pass).toBe(false);
    expect(report.g4AdoptionNonInferior.detail.baselineMaxShare).toBeCloseTo(0.5, 9);
    expect(report.g4AdoptionNonInferior.detail.candidateMaxShare).toBeCloseTo(1.0, 9);
    expect(report.pass).toBe(false);
  });

  it('G5: 候補のビルド行列に支配的外れ値ビルド（max|z| がベースライン +0.5 超え）-> g5 fail・総合 fail', () => {
    const candidateWithOutlier = [
      matrixEntry('wand', [1000, 1100, 900]),   // median 1000
      matrixEntry('axe', [1100, 1150, 1050]),   // median 1100
      matrixEntry('knife', [900, 950, 850]),    // median 900
      matrixEntry('orbit', [3000, 3100, 2900]), // median 3000 -> 外れ値
    ];
    const report = evaluateGuardrails({
      ...healthyInput(),
      candidateMatrixTelemetries: candidateWithOutlier,
    });
    expect(report.g5DominanceNonInferior.pass).toBe(false);
    // ベースライン（均衡行列）の max|z| は小さく、候補は外れ値で大きい
    expect(report.g5DominanceNonInferior.detail.candidateMaxAbsZ).toBeGreaterThan(
      report.g5DominanceNonInferior.detail.baselineMaxAbsZ! + 0.5,
    );
    expect(report.pass).toBe(false);
  });
});
