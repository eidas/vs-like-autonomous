/**
 * M5 受け入れテスト — 多様性スコア D_div（design.md §9.2）＋ 難易度適合 G_diff（§9.3）
 * design.md §14 M5 行が本丸: 「§9.2 の端点検証（全異 → D_div≈K、全同 → D_div≈1）が数値で再現。
 * 難易度適合が回廊逸脱を罰する」。
 *
 * 凍結値（β_f・回廊半幅 0.12・β1β2β3・a_over/a_under）は数値でピン留めする。
 */

import { describe, it, expect } from 'vitest';
import type { RunTelemetry } from '@game/sim-core';
import {
  computeSignature,
  behaviorDistance,
  raoDiversity,
  diversityScore,
  BETA_KILL_TIMING,
  BETA_KILL_DISTANCE,
  BETA_BURSTINESS,
  BETA_MOVEMENT_ENTROPY,
  BETA_SUM,
} from '../src/diversity.js';
import type { BuildSignature } from '../src/diversity.js';
import {
  difficultyFit,
  CORRIDOR_HALF_WIDTH,
  BETA_BAND,
  BETA_CLIFF,
  BETA_ROUGH,
  A_OVER,
  A_UNDER,
} from '../src/difficulty.js';

// ---------------------------------------------------------------------------
// テストヘルパー
// ---------------------------------------------------------------------------

function fakeRun(overrides: Partial<RunTelemetry> = {}): RunTelemetry {
  return {
    seed: 0,
    endedReason: 'died',
    survivalTicks: 0,
    survivalTimeSec: 0,
    peakEntityCount: 0,
    totalContactEvents: 0,
    kills: 0,
    playerHpRemaining: 0,
    traceChecksum: 0,
    rngFinalState: 0,
    enemyPressureSeries: [],
    clearPowerSeries: [],
    damageDealtSeries: [],
    crashed: false,
    buildId: '',
    levelUpTimes: [],
    finalLevel: 1,
    killDistanceHistogram: [0, 0, 0, 0, 0, 0, 0, 0],
    movementEntropy: 0,
    ...overrides,
  };
}

/**
 * m(t_k) = C_k/(C_k+P_k+1e-9) が目標系列と一致するように clearPowerSeries/enemyPressureSeries
 * を逆算する（C+P=100 に固定すれば m ≈ 目標値、誤差は 1e-9 のオーダーで無視できる）。
 */
function runsFromMSeries(mSeries: number[]): RunTelemetry[] {
  const clearPowerSeries = mSeries.map(m => m * 100);
  const enemyPressureSeries = mSeries.map(m => (1 - m) * 100);
  return [fakeRun({ clearPowerSeries, enemyPressureSeries })];
}

// ---------------------------------------------------------------------------
// 1. raoDiversity — 端点検証（design.md §9.2、§14 M5 行）
// ---------------------------------------------------------------------------

describe('M5 - raoDiversity endpoint verification', () => {
  it('K=4・等重み・d_ij=1(i≠j) -> Q=0.75, D_div=4（誤差 1e-9 以内）', () => {
    const weights = [1, 1, 1, 1];
    const dist = (i: number, j: number) => (i === j ? 0 : 1);
    const { Q, dDiv } = raoDiversity(weights, dist);
    expect(Q).toBeCloseTo(0.75, 9);
    expect(dDiv).toBeCloseTo(4, 9);
  });

  it('全 d_ij=0 -> D_div=1（厳密）', () => {
    const weights = [1, 1, 1, 1];
    const { Q, dDiv } = raoDiversity(weights, () => 0);
    expect(Q).toBe(0);
    expect(dDiv).toBe(1);
  });

  it('K=8 でも d_ij=1(i≠j) -> D_div=8（K 依存の一般性）', () => {
    const weights = Array(8).fill(1) as number[];
    const dist = (i: number, j: number) => (i === j ? 0 : 1);
    const { dDiv } = raoDiversity(weights, dist);
    expect(dDiv).toBeCloseTo(8, 9);
  });

  it('重みの合計が 0 -> { Q: 0, dDiv: 1 }', () => {
    const { Q, dDiv } = raoDiversity([0, 0, 0], () => 1);
    expect(Q).toBe(0);
    expect(dDiv).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 2. behaviorDistance — 署名レベルの端点
// ---------------------------------------------------------------------------

describe('M5 - behaviorDistance signature-level endpoints', () => {
  it('最大に異なる合成署名（両端の点質量・burstiness 0 vs 大・entropy 0 vs 1）-> behaviorDistance >= 0.9', () => {
    const a: BuildSignature = {
      buildId: 'a',
      killTimingDist: [1, 0, 0, 0, 0, 0, 0, 0],
      killDistanceDist: [1, 0, 0, 0, 0, 0, 0, 0],
      burstiness: 0,
      movementEntropy: 0,
    };
    const b: BuildSignature = {
      buildId: 'b',
      killTimingDist: [0, 0, 0, 0, 0, 0, 0, 1],
      killDistanceDist: [0, 0, 0, 0, 0, 0, 0, 1],
      burstiness: 1000,
      movementEntropy: 1,
    };
    expect(behaviorDistance(a, b)).toBeGreaterThanOrEqual(0.9);
  });

  it('同一署名 -> behaviorDistance = 0（厳密）', () => {
    const sig: BuildSignature = {
      buildId: 'x',
      killTimingDist: [0.2, 0.3, 0.5],
      killDistanceDist: [0.1, 0.9],
      burstiness: 2.5,
      movementEntropy: 0.4,
    };
    expect(behaviorDistance(sig, sig)).toBe(0);
  });

  it('ゼロ質量規約: 両方ゼロ質量 -> 距離 0', () => {
    const a: BuildSignature = { buildId: 'a', killTimingDist: [0, 0, 0], killDistanceDist: [0, 0, 0], burstiness: 0, movementEntropy: 0 };
    const b: BuildSignature = { buildId: 'b', killTimingDist: [0, 0, 0], killDistanceDist: [0, 0, 0], burstiness: 0, movementEntropy: 0 };
    expect(behaviorDistance(a, b)).toBe(0);
  });

  it('ゼロ質量規約: 片方だけゼロ質量 -> 順序つき分布の部分距離は最大(1)', () => {
    const zero: BuildSignature = { buildId: 'z', killTimingDist: [0, 0, 0], killDistanceDist: [0, 0, 0], burstiness: 0, movementEntropy: 0 };
    const nonzero: BuildSignature = { buildId: 'n', killTimingDist: [1, 0, 0], killDistanceDist: [1, 0, 0], burstiness: 0, movementEntropy: 0 };
    // killTiming, killDistance 共に delta=1（重み計 2.0）、burstiness/movement は同一（delta=0）
    // weighted = (1.0*1 + 1.0*1 + 0.5*0 + 0.5*0) / 3.0 = 2/3
    expect(behaviorDistance(zero, nonzero)).toBeCloseTo(2 / 3, 9);
  });
});

// ---------------------------------------------------------------------------
// 3. computeSignature — 集計規約
// ---------------------------------------------------------------------------

describe('M5 - computeSignature aggregation rules', () => {
  it('series 長がラン間で異なる場合、短い方をゼロ埋めしてから合算・正規化する', () => {
    const runA = fakeRun({ clearPowerSeries: [2, 2] }); // 早死にラン（短い series）
    const runB = fakeRun({ clearPowerSeries: [1, 1, 2] });
    const sig = computeSignature('build', [runA, runB]);
    // pooled = [2+1, 2+1, 0+2] = [3,3,2]、total=8 -> [0.375,0.375,0.25]
    expect(sig.killTimingDist).toEqual([0.375, 0.375, 0.25]);
  });

  it('damageDealtSeries が全 0 のランは CV=0 として寄与する（NaN にならない）', () => {
    const run = fakeRun({ damageDealtSeries: [0, 0, 0] });
    const sig = computeSignature('b', [run]);
    expect(sig.burstiness).toBe(0);
  });

  it('runs が空 -> ゼロ・空のシグネチャ', () => {
    const sig = computeSignature('empty', []);
    expect(sig.killTimingDist).toEqual([]);
    expect(sig.killDistanceDist).toEqual([]);
    expect(sig.burstiness).toBe(0);
    expect(sig.movementEntropy).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. 重みの意味 — ほぼ死にビルドを加えても D_div がほぼ不変
// ---------------------------------------------------------------------------

describe('M5 - weight semantics: near-dead build barely perturbs D_div', () => {
  it('w≈0 のビルドを追加しても D_div の変化は無視できる大きさ', () => {
    const weights3 = [1, 1, 1];
    const dist3 = (i: number, j: number) => (i === j ? 0 : 0.5);
    const before = raoDiversity(weights3, dist3);

    const weights4 = [1, 1, 1, 1e-9];
    const dist4 = (i: number, j: number) => {
      if (i === j) return 0;
      if (i === 3 || j === 3) return 1; // 死にビルドは最大に異なる挙動でも重みが無視できるほど小さい
      return 0.5;
    };
    const after = raoDiversity(weights4, dist4);

    expect(Math.abs(after.dDiv - before.dDiv)).toBeLessThan(1e-6);
  });
});

// ---------------------------------------------------------------------------
// 5. difficultyFit — 回廊逸脱・崖・粗さの罰則（design.md §9.3、§14 M5 行）
// ---------------------------------------------------------------------------

describe('M5 - difficultyFit corridor / cliff / roughness penalties', () => {
  it('(a) 回廊中心で一定 -> pBand=0・pCliff=0・pRough=0・gDiff は最大(≈1)', () => {
    const runs = runsFromMSeries(Array(10).fill(0.5));
    const fit = difficultyFit(runs, 5);
    expect(fit.pBand).toBeCloseTo(0, 6);
    expect(fit.pCliff).toBeCloseTo(0, 6);
    expect(fit.pRough).toBeCloseTo(0, 6);
    expect(fit.gDiff).toBeCloseTo(1, 6);
  });

  it('(b) 同じ逸脱幅の上超過 vs 下超過 -> 下超過（難しすぎ）の罰が a_under/a_over=1.5 倍', () => {
    const over = runsFromMSeries(Array(5).fill(0.72)); // U=0.62、+0.10 楽すぎ
    const under = runsFromMSeries(Array(5).fill(0.28)); // L=0.38、-0.10 難しすぎ
    const fitOver = difficultyFit(over, 5);
    const fitUnder = difficultyFit(under, 5);
    expect(fitOver.pBand).toBeGreaterThan(0);
    expect(fitUnder.pBand / fitOver.pBand).toBeCloseTo(A_UNDER / A_OVER, 6);
    expect(fitUnder.pBand / fitOver.pBand).toBeCloseTo(1.5, 6);
  });

  it('(c) ステップ状の崖 -> pCliff>0。bossWindows で全区間を指定すると除外され pCliff=0', () => {
    const mSeries = [0.5, 0.5, 0.5, 0.5, 0.5, 0.9, 0.9, 0.9, 0.9, 0.9];
    const runs = runsFromMSeries(mSeries);

    const noBoss = difficultyFit(runs, 5);
    expect(noBoss.pCliff).toBeGreaterThan(0);

    const withBoss = difficultyFit(runs, 5, {
      bossWindows: [{ fromSec: 0, toSec: mSeries.length * 5 }],
    });
    expect(withBoss.pCliff).toBe(0);
  });

  it('(d) ギザギザ series は同平均の平坦 series より pRough が大きい', () => {
    const flat = runsFromMSeries(Array(10).fill(0.5));
    const jagged = runsFromMSeries(
      Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? 0.6 : 0.4)),
    );
    const fitFlat = difficultyFit(flat, 5);
    const fitJagged = difficultyFit(jagged, 5);
    expect(fitFlat.pRough).toBeCloseTo(0, 6);
    expect(fitJagged.pRough).toBeGreaterThan(fitFlat.pRough);
  });

  it('ラン 0 件・ビン不足でも特別扱いの固定値を返さない（自然な計算結果として P_band=0 のみ評価）', () => {
    const fitNoRuns = difficultyFit([], 5);
    expect(fitNoRuns.m).toEqual([]);
    expect(fitNoRuns.pCliff).toBe(0);
    expect(fitNoRuns.pRough).toBe(0);
    expect(fitNoRuns.pBand).toBe(0);
    // NOTE: 空ドメインの和 Σ_∅ = 0 という一般公式の自然な帰結として penalty=0 -> gDiff=1 になる。
    // 「ラン0件なら gDiff=1」を早期 return で特別扱いしているわけではない（実装は分岐なしの一本道）。
    expect(fitNoRuns.gDiff).toBe(1);

    const oneBinRuns = runsFromMSeries([0.5]);
    const fitOneBin = difficultyFit(oneBinRuns, 5);
    expect(fitOneBin.pCliff).toBe(0);
    expect(fitOneBin.pRough).toBe(0);
  });

  // 検証者追加（M5 敵対的検証）: design.md §9.3「微分の前に必ず m(t) を平滑化」の牙。
  // 破壊注入「m = rawM（平滑化除去）」が既存テスト全緑のまま通ることが判明したため追加した。
  // 単一ビンのスパイク（raw 0.9、周囲 0.5）はガウス平滑化（σ=1, 半径 2）で
  // スパイクが約 0.661 に減衰し、隣接ビンが約 0.598 に持ち上がる。返り値 m は平滑化後の曲線。
  it('(e) 平滑化の牙: 単一ビンのスパイクは返り値 m 上で減衰し隣接ビンへ拡散している（平滑化除去で赤になる）', () => {
    const spikeIdx = 4;
    const raw = [0.5, 0.5, 0.5, 0.5, 0.9, 0.5, 0.5, 0.5, 0.5];
    const fit = difficultyFit(runsFromMSeries(raw), 5);
    // スパイクが生値 0.9 のまま残っていたら平滑化されていない
    expect(fit.m[spikeIdx]!).toBeLessThan(0.75);
    expect(fit.m[spikeIdx]!).toBeGreaterThan(0.6);
    // 質量が隣へ漏れている（raw では 0.5 ちょうどのビン）
    expect(fit.m[spikeIdx - 1]!).toBeGreaterThan(0.55);
    expect(fit.m[spikeIdx + 1]!).toBeGreaterThan(0.55);
  });
});

// ---------------------------------------------------------------------------
// 6. 凍結値ピン留め（design.md §12・§15）
// ---------------------------------------------------------------------------

describe('M5 - frozen values pinned', () => {
  it('diversity の β_f が凍結どおり', () => {
    expect(BETA_KILL_TIMING).toBe(1.0);
    expect(BETA_KILL_DISTANCE).toBe(1.0);
    expect(BETA_BURSTINESS).toBe(0.5);
    expect(BETA_MOVEMENT_ENTROPY).toBe(0.5);
    expect(BETA_SUM).toBe(3.0);
  });

  it('difficulty の凍結値が仕様どおり', () => {
    expect(CORRIDOR_HALF_WIDTH).toBe(0.12);
    expect(BETA_BAND).toBe(1.0);
    expect(BETA_CLIFF).toBe(1.0);
    expect(BETA_ROUGH).toBe(0.5);
    expect(A_OVER).toBe(1.0);
    expect(A_UNDER).toBe(1.5);
  });
});

// ---------------------------------------------------------------------------
// 7. 決定論
// ---------------------------------------------------------------------------

describe('M5 - determinism', () => {
  it('diversityScore は同一入力で 2 回ともビット一致', () => {
    const sigA = computeSignature('a', [
      fakeRun({ clearPowerSeries: [1, 2, 3], killDistanceHistogram: [1, 1, 1, 1, 1, 1, 1, 1], damageDealtSeries: [5, 10, 3], movementEntropy: 0.3, kills: 8 }),
    ]);
    const sigB = computeSignature('b', [
      fakeRun({ clearPowerSeries: [3, 2, 1], killDistanceHistogram: [2, 0, 2, 0, 2, 0, 2, 0], damageDealtSeries: [1, 1, 1], movementEntropy: 0.7, kills: 8 }),
    ]);
    const builds = [
      { signature: sigA, weight: 0.8 },
      { signature: sigB, weight: 0.6 },
    ];
    const r1 = diversityScore(builds);
    const r2 = diversityScore(builds);
    expect(r2).toEqual(r1);
  });

  it('difficultyFit は同一入力で 2 回ともビット一致', () => {
    const runs = runsFromMSeries([0.4, 0.5, 0.6, 0.7, 0.5, 0.4, 0.55, 0.6]);
    const r1 = difficultyFit(runs, 5);
    const r2 = difficultyFit(runs, 5);
    expect(r2).toEqual(r1);
  });
});
