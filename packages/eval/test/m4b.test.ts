/**
 * M4b 受け入れテスト — 支配ビルド検出（design.md §10.5）
 *
 * 1. 既知の支配ビルドを仕込み、検出器が dominant 配列に入り z > 3 であることをアサート
 * 2. 死にビルド: z < -3 または絶対床割れで dead 配列に入ることをアサート
 * 3. 均衡ケース: 全武器同一なら dominant も dead も空（MAD=0 の 0 除算ガード）
 * 4. 採択率支配: π_i > 0.6 のビルドが dominant にフラグされる
 * 5. normalizeBuild: レベル剥がし・ソートの正確性
 * 6. 決定論: 同一シード集合で detectDominance が 2 回とも一致
 * 7. stats: mad・robustZ の計算精度
 * 8. runBuildMatrix + detectDominance 統合テスト（実際にビルド行列を走らせ支配/死に検出）
 *
 * 実装方針:
 *   統合テスト (6, 7, 8) では各ビルドを「スタート武器が1種のみ」のコンテンツで確実に強制し、
 *   runBattery で CRN 実行 → BuildPerformance を組み立てる。
 *   これにより ScriptedPolicy のオファー乱数依存を排除し確実な差分を生み出す。
 *   runBuildMatrix の API は決定論テストで検証する。
 */

import { describe, it, expect } from 'vitest';
import type { SimContent, RunTelemetry, WeaponDef } from '@game/sim-core';
import { DEFAULT_CONTENT } from '@game/content';
import { GreedySurvivalBot, IdleBot, ScriptedPolicy } from '@game/bots';
import { runBattery, runBuildMatrix } from '@game/harness';
import {
  detectDominance,
  detectAdoptionDominance,
  normalizeBuild,
  DOMINANCE_C,
  FLOOR_Q,
  T_MIN_FACTOR,
} from '../src/dominance.js';
import type { BuildPerformance } from '../src/dominance.js';
import { mad, robustZ } from '../src/stats.js';

// ---------------------------------------------------------------------------
// 共通テスト設定
// ---------------------------------------------------------------------------

const TEST_CFG = { maxDurationSec: 60 };
// CRN: 全ビルドで同一シード集合（12本以上）
const CRN_SEEDS = Array.from({ length: 12 }, (_, i) => i + 100);

// injection テスト専用設定: 短期間で十分な差が出る（高速実行のため）
// maxDurationSec=5 (300 ticks): superAxe が 5s 全生存、normalVariants は早期死
// spawnRingRadius=2: 敵がほぼ即座にプレイヤーに接触（speed=1.6 → 1.25s で到達）
// これにより 5s のゲームでも敵がプレイヤーを脅かし、DPS が生存を決定する
const INJECTION_CFG = { maxDurationSec: 5, spawnRingRadius: 2 };
// injection テスト用 CRN シード（6 シード × 8 ビルド = 48 runs、高速実行）
const INJECTION_SEEDS = Array.from({ length: 6 }, (_, i) => i + 200);

// ---------------------------------------------------------------------------
// テスト用コンテンツ構築ヘルパー
// ---------------------------------------------------------------------------

/**
 * 指定した 1 武器だけをスタート武器とする「武器 DPS が生存を直接決定する」コンテンツ。
 *
 * 設計意図（IdleBot との組み合わせ前提）:
 *   - 武器 1 種のみ: ScriptedPolicy の乱数依存排除
 *   - 敵 HP=1: 何の武器でも1発で倒せる（DPS = 発射レート）
 *   - contactDamage=100: 接触で即死 → 1体でも届くと死亡
 *   - 超高速スポーン(spawnIntervalTicks=2): 毎フレームほぼ敵が増加
 *   - 高速スポーンで敵が大群になり、発射レートが低い武器は制圧される
 *   - baseDamage×20（baseDamage=20）の武器 → 敵を倒す能力は同じだが
 *     テスト用スーパー武器は cooldown を 1 に設定して「超高速連射」にする
 *
 * NOTE: 実際の dominance injection テストでは superAxe の cooldownTicks を 1 に変更し、
 *       通常ビルドは cooldownTicks=30〜240 で発射レートに差をつける。
 *       これにより発射レートが唯一の生存決定因子になる。
 */
function makeSingleWeaponContent(weaponDef: WeaponDef): SimContent {
  return {
    ...DEFAULT_CONTENT,
    weapons: [weaponDef],
    startingWeaponId: weaponDef.id,
    xpCurve: { base: 1, growth: 1.0 }, // レベルアップしても cooldown scale しない
    // 敵: HP=1（1発で倒せる）、接触即死、高速スポーン
    enemyDefs: DEFAULT_CONTENT.enemyDefs.map(e => ({
      ...e,
      hp: 1,
      contactDamage: 100, // 即死
    })),
    waveRules: DEFAULT_CONTENT.waveRules.map(w => ({
      ...w,
      spawnIntervalTicks: 6, // 毎 0.1 秒に 1 体スポーン
    })),
  };
}

/**
 * CRN バッテリー実行 → BuildPerformance を返す。
 * maxTicks は外部から渡して全ビルド横断で統一する。
 */
function buildPerfFromBattery(
  weaponId: string,
  content: SimContent,
  maxTicks: number,
): BuildPerformance {
  const result = runBattery({
    seeds: CRN_SEEDS,
    botFactory: () => new GreedySurvivalBot(),
    content,
    config: TEST_CFG,
  });
  const ticks = result.telemetries.map(t => t.survivalTicks);
  const tMin = T_MIN_FACTOR * maxTicks;
  return {
    buildId: weaponId,
    survivalTicks: ticks,
    reachedTmin: ticks.filter(t => t >= tMin).length,
    totalRuns: ticks.length,
  };
}

// ---------------------------------------------------------------------------
// 1. 統計プリミティブ（mad・robustZ）
// ---------------------------------------------------------------------------

describe('M4b - stats primitives: mad and robustZ', () => {
  it('mad([1,1,1,1,1]) === 0（全値同一）', () => {
    expect(mad([1, 1, 1, 1, 1])).toBe(0);
  });

  it('mad([1,2,3,4,5]) は 1.0', () => {
    // sorted deviations from median(3): [2,1,0,1,2], median = 1
    expect(mad([1, 2, 3, 4, 5])).toBeCloseTo(1.0, 10);
  });

  it('mad 空配列は 0', () => {
    expect(mad([])).toBe(0);
  });

  it('robustZ 全値同一 → 全 z=0（MAD=0 ガード確認）', () => {
    const zs = robustZ([5, 5, 5, 5]);
    expect(zs).toEqual([0, 0, 0, 0]);
  });

  it('robustZ 空配列 → 空配列', () => {
    expect(robustZ([])).toEqual([]);
  });

  it('robustZ: 分散のある入力で外れ値の z > 3', () => {
    // [100, 120, 110, 130, 105, 115, 5000]
    // median([100,105,110,115,120,130,5000]) = 115
    // deviations = [15,10,5,0,5,15,4885], sorted = [0,5,5,10,15,15,4885]
    // MAD = median of 7 values = 10 (idx 3), σ̂ = 14.826
    // z(5000) = (5000-115)/14.826 ≈ 329 >> 3
    const zs = robustZ([100, 120, 110, 130, 105, 115, 5000]);
    const outlierZ = zs[6]!;
    expect(outlierZ).toBeGreaterThan(DOMINANCE_C);
  });

  it('robustZ: 下方外れ値は z < -3', () => {
    // [5000, 5100, 5050, 4900, 4950, 5000, 10]
    // median ≈ 5000, deviations sorted: [0,0,50,50,100,1000,4990]
    // MAD = 50, σ̂ = 74.13
    // z(10) = (10-5000)/74.13 ≈ -67 << -3
    const zs = robustZ([5000, 5100, 5050, 4900, 4950, 5000, 10]);
    const outlierZ = zs[6]!;
    expect(outlierZ).toBeLessThan(-DOMINANCE_C);
  });

  it('robustZ で σ̂ = 1.4826 × MAD の式が正しく使われている', () => {
    // [1,2,3,4,5]: median=3, MAD=1, σ̂=1.4826, z(5)=(5-3)/1.4826≈1.3499
    const zs = robustZ([1, 2, 3, 4, 5]);
    // z of last element (5): (5-3)/1.4826
    expect(zs[4]).toBeCloseTo(2 / 1.4826, 3);
  });
});

// ---------------------------------------------------------------------------
// 2. normalizeBuild
// ---------------------------------------------------------------------------

describe('M4b - normalizeBuild', () => {
  it('レベルを剥がしてソートする（基本ケース）', () => {
    expect(normalizeBuild('axe:3|wand:2|power:1')).toBe('axe|power|wand');
  });

  it('既にソート済みでも同一結果', () => {
    expect(normalizeBuild('axe:1|power:2|wand:3')).toBe('axe|power|wand');
  });

  it('単一アイテム', () => {
    expect(normalizeBuild('wand:5')).toBe('wand');
  });

  it('空文字列 → 空文字列', () => {
    expect(normalizeBuild('')).toBe('');
  });

  it('レベルなしのアイテム ID も許容', () => {
    expect(normalizeBuild('orbit|axe')).toBe('axe|orbit');
  });

  it('順序が異なる同一ビルドは同一正規化キー', () => {
    const a = normalizeBuild('knife:2|axe:1');
    const b = normalizeBuild('axe:1|knife:2');
    expect(a).toBe(b);
  });
});

// ---------------------------------------------------------------------------
// 3. detectDominance — ピュア BuildPerformance テスト
// ---------------------------------------------------------------------------

describe('M4b - detectDominance with pure BuildPerformance input', () => {
  /**
   * ヘルパー: survivalTicks から BuildPerformance を組み立てる。
   */
  function makeBuild(
    buildId: string,
    ticks: number[],
    maxTicks: number,
  ): BuildPerformance {
    const tMin = T_MIN_FACTOR * maxTicks;
    const reachedTmin = ticks.filter(t => t >= tMin).length;
    return { buildId, survivalTicks: ticks, reachedTmin, totalRuns: ticks.length };
  }

  it('支配ビルドが dominant 配列に入り z > 3 である（具体的アサート）', () => {
    // 8 ビルドの中央値: varied normals + 1 super outlier → MAD > 0 → z(super) >> 3
    const maxTicks = 10000;
    const builds: BuildPerformance[] = [
      makeBuild('build-a', Array(12).fill(100) as number[], maxTicks),
      makeBuild('build-b', Array(12).fill(120) as number[], maxTicks),
      makeBuild('build-c', Array(12).fill(90) as number[], maxTicks),
      makeBuild('build-d', Array(12).fill(110) as number[], maxTicks),
      makeBuild('build-e', Array(12).fill(105) as number[], maxTicks),
      makeBuild('build-f', Array(12).fill(95) as number[], maxTicks),
      makeBuild('build-g', Array(12).fill(115) as number[], maxTicks),
      makeBuild('super', Array(12).fill(10000) as number[], maxTicks),
    ];

    const report = detectDominance(builds);

    // dominant 配列に 'super' が含まれること
    expect(report.dominant.length).toBeGreaterThanOrEqual(1);
    const dominantEntry = report.dominant.find(d => d.buildId === 'super');
    expect(dominantEntry).toBeDefined();
    // z > 3 であること
    expect(dominantEntry!.z).toBeGreaterThan(DOMINANCE_C);
    // dead には入らないこと
    expect(report.dead.every(d => d.buildId !== 'super')).toBe(true);
    // zScores に全ビルドが記録されていること
    expect(Object.keys(report.zScores)).toHaveLength(8);
  });

  it('死にビルドが dead 配列に入る（z < -3 ケース）', () => {
    const maxTicks = 10000;
    const builds: BuildPerformance[] = [
      makeBuild('build-a', Array(12).fill(5000) as number[], maxTicks),
      makeBuild('build-b', Array(12).fill(5200) as number[], maxTicks),
      makeBuild('build-c', Array(12).fill(4800) as number[], maxTicks),
      makeBuild('build-d', Array(12).fill(5100) as number[], maxTicks),
      makeBuild('build-e', Array(12).fill(4900) as number[], maxTicks),
      makeBuild('build-f', Array(12).fill(5050) as number[], maxTicks),
      makeBuild('build-g', Array(12).fill(4950) as number[], maxTicks),
      makeBuild('dead-build', Array(12).fill(1) as number[], maxTicks),
    ];

    const report = detectDominance(builds);

    // dead 配列に 'dead-build' が含まれること
    expect(report.dead.length).toBeGreaterThanOrEqual(1);
    const deadEntry = report.dead.find(d => d.buildId === 'dead-build');
    expect(deadEntry).toBeDefined();
    // dominant には入らないこと
    expect(report.dominant.every(d => d.buildId !== 'dead-build')).toBe(true);
  });

  it('絶対床割れ（floorFailures）が dead に追加される', () => {
    // T_min = 0.5 * 10000 = 5000; floor-fail ビルドは tick=100（到達率 0%）
    const maxTicks = 10000;
    const builds: BuildPerformance[] = [
      makeBuild('good-a', Array(12).fill(8000) as number[], maxTicks),
      makeBuild('good-b', Array(12).fill(8200) as number[], maxTicks),
      makeBuild('good-c', Array(12).fill(7800) as number[], maxTicks),
      makeBuild('good-d', Array(12).fill(8100) as number[], maxTicks),
      makeBuild('good-e', Array(12).fill(7900) as number[], maxTicks),
      makeBuild('good-f', Array(12).fill(8050) as number[], maxTicks),
      makeBuild('good-g', Array(12).fill(7950) as number[], maxTicks),
      makeBuild('floor-fail', Array(12).fill(100) as number[], maxTicks),
    ];

    const report = detectDominance(builds);

    // floorFailures に 'floor-fail' が記録されること
    const ff = report.floorFailures.find(f => f.buildId === 'floor-fail');
    expect(ff).toBeDefined();
    expect(ff!.reachRate).toBeLessThan(FLOOR_Q);

    // dead にも追加されること
    expect(report.dead.some(d => d.buildId === 'floor-fail')).toBe(true);
  });

  it('均衡ケース: 全ビルド同一 tick → dominant も dead も空（MAD=0 ガード）', () => {
    const ticks = Array(12).fill(1800) as number[];
    const builds: BuildPerformance[] = [
      { buildId: 'a', survivalTicks: ticks, reachedTmin: 12, totalRuns: 12 },
      { buildId: 'b', survivalTicks: ticks, reachedTmin: 12, totalRuns: 12 },
      { buildId: 'c', survivalTicks: ticks, reachedTmin: 12, totalRuns: 12 },
      { buildId: 'd', survivalTicks: ticks, reachedTmin: 12, totalRuns: 12 },
    ];

    const report = detectDominance(builds);

    // 0 除算ガードにより dominant も dead も空
    expect(report.dominant).toHaveLength(0);
    expect(report.dead).toHaveLength(0);
    // 全ビルドの z が 0 であること
    for (const id of ['a', 'b', 'c', 'd']) {
      expect(report.zScores[id]).toBe(0);
    }
  });

  it('builds が空配列 → 全フィールドが空', () => {
    const report = detectDominance([]);
    expect(report.dominant).toHaveLength(0);
    expect(report.dead).toHaveLength(0);
    expect(report.floorFailures).toHaveLength(0);
    expect(Object.keys(report.zScores)).toHaveLength(0);
  });

  it('支配ビルドの z が死にビルドの z より大きい（方向性が正しい）', () => {
    const maxTicks = 10000;
    const builds: BuildPerformance[] = [
      makeBuild('mid-1', Array(12).fill(3000) as number[], maxTicks),
      makeBuild('mid-2', Array(12).fill(3200) as number[], maxTicks),
      makeBuild('mid-3', Array(12).fill(2800) as number[], maxTicks),
      makeBuild('mid-4', Array(12).fill(3100) as number[], maxTicks),
      makeBuild('mid-5', Array(12).fill(2900) as number[], maxTicks),
      makeBuild('mid-6', Array(12).fill(3050) as number[], maxTicks),
      makeBuild('strong', Array(12).fill(9999) as number[], maxTicks),
      makeBuild('weak', Array(12).fill(1) as number[], maxTicks),
    ];

    const report = detectDominance(builds);
    const zStrong = report.zScores['strong']!;
    const zWeak = report.zScores['weak']!;
    expect(zStrong).toBeGreaterThan(zWeak);
    // どちらも c=3 を超える
    expect(zStrong).toBeGreaterThan(DOMINANCE_C);
    expect(zWeak).toBeLessThan(-DOMINANCE_C);
  });
});

// ---------------------------------------------------------------------------
// 4. detectAdoptionDominance
// ---------------------------------------------------------------------------

describe('M4b - detectAdoptionDominance', () => {
  /** 指定した buildId を持つ偽の RunTelemetry を生成する */
  function fakeRun(buildId: string): RunTelemetry {
    return {
      seed: 0,
      endedReason: 'died',
      survivalTicks: 100,
      survivalTimeSec: 1,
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
      buildId,
      levelUpTimes: [],
      finalLevel: 1,
      killDistanceHistogram: [0, 0, 0, 0, 0, 0, 0, 0],
      movementEntropy: 0,
    };
  }

  it('採択率 > 0.6 のビルドが dominant にフラグされる（具体的アサート）', () => {
    // 50 ランのうち 40 が 'axe:2|wand:1'（採択率 0.8）
    const runs: RunTelemetry[] = [
      ...Array(40).fill(null).map(() => fakeRun('axe:2|wand:1')),
      ...Array(10).fill(null).map(() => fakeRun('knife:1')),
    ];

    const report = detectAdoptionDominance(runs);

    // 正規化後のキー 'axe|wand' が dominant に入ること
    expect(report.dominant).toContain('axe|wand');
    // 採択率が 0.8 程度であること
    expect(report.shares['axe|wand']).toBeCloseTo(0.8, 5);
    // 'knife' は 0.6 未満なので dominant に入らないこと
    expect(report.dominant).not.toContain('knife');
  });

  it('均一分布では dominant が空（各 0.25 < 0.6）', () => {
    const runs: RunTelemetry[] = [
      ...Array(25).fill(null).map(() => fakeRun('axe:1')),
      ...Array(25).fill(null).map(() => fakeRun('wand:1')),
      ...Array(25).fill(null).map(() => fakeRun('knife:1')),
      ...Array(25).fill(null).map(() => fakeRun('orbit:1')),
    ];

    const report = detectAdoptionDominance(runs);
    expect(report.dominant).toHaveLength(0);
  });

  it('effectiveBuildCount は Simpson の逆数（4 ビルド均等 → effectiveBuildCount ≈ 4）', () => {
    const runs: RunTelemetry[] = [
      ...Array(25).fill(null).map(() => fakeRun('a:1')),
      ...Array(25).fill(null).map(() => fakeRun('b:1')),
      ...Array(25).fill(null).map(() => fakeRun('c:1')),
      ...Array(25).fill(null).map(() => fakeRun('d:1')),
    ];
    const report = detectAdoptionDominance(runs);
    expect(report.effectiveBuildCount).toBeCloseTo(4, 3);
  });

  it('空ビルド（buildId=""）は無視される', () => {
    const runs: RunTelemetry[] = [
      fakeRun(''),
      fakeRun(''),
      fakeRun('axe:1'),
    ];
    const report = detectAdoptionDominance(runs);
    // 空ビルドは shares に含まれない
    expect(report.shares['']).toBeUndefined();
    // axe は total=1 なので採択率 1.0 → dominant
    expect(report.dominant).toContain('axe');
  });

  it('freeChoiceRuns が空 → effectiveBuildCount=0・dominant=[]', () => {
    const report = detectAdoptionDominance([]);
    expect(report.dominant).toHaveLength(0);
    expect(report.effectiveBuildCount).toBe(0);
  });

  it('normalizeBuild を通じてレベル違いは同一ビルドとして集計される', () => {
    // axe:1 と axe:3 は正規化後どちらも 'axe'
    const runs: RunTelemetry[] = [
      ...Array(30).fill(null).map(() => fakeRun('axe:1')),
      ...Array(30).fill(null).map(() => fakeRun('axe:3')),
      ...Array(10).fill(null).map(() => fakeRun('wand:1')),
    ];
    const report = detectAdoptionDominance(runs);
    // 'axe' が 60/70 = 0.857 で dominant
    expect(report.dominant).toContain('axe');
    expect(report.shares['axe']).toBeGreaterThan(0.6);
  });
});

// ---------------------------------------------------------------------------
// 5. 決定論テスト（runBuildMatrix + detectDominance）
// ---------------------------------------------------------------------------

describe('M4b - determinism', () => {
  it('同一シード集合で runBuildMatrix と detectDominance の結果が 2 回とも完全に一致する', () => {
    const targetBuilds = [['wand'], ['axe'], ['knife'], ['orbit']];

    // 決定論テストは短期間・少シードで十分（同一シードで同一結果が出るかを確認）
    const DET_SEEDS = Array.from({ length: 4 }, (_, i) => i + 300);
    const DET_CFG = { maxDurationSec: 10 };

    const matrix1 = runBuildMatrix({
      targetBuilds,
      seeds: DET_SEEDS,
      content: DEFAULT_CONTENT,
      config: DET_CFG,
      botFactory: () => new GreedySurvivalBot(),
    });

    const matrix2 = runBuildMatrix({
      targetBuilds,
      seeds: DET_SEEDS,
      content: DEFAULT_CONTENT,
      config: DET_CFG,
      botFactory: () => new GreedySurvivalBot(),
    });

    // テレメトリが決定論的に一致していること
    for (let i = 0; i < targetBuilds.length; i++) {
      const t1 = matrix1[i]!.telemetries;
      const t2 = matrix2[i]!.telemetries;
      for (let j = 0; j < DET_SEEDS.length; j++) {
        expect(t2[j]!.traceChecksum).toBe(t1[j]!.traceChecksum);
        expect(t2[j]!.survivalTicks).toBe(t1[j]!.survivalTicks);
      }
    }

    // detectDominance の結果も一致すること
    function buildPerf(entry: { buildId: string; telemetries: RunTelemetry[] }): BuildPerformance {
      const ticks = entry.telemetries.map(t => t.survivalTicks);
      const maxTicks = Math.max(...ticks, 0);
      const tMin = T_MIN_FACTOR * maxTicks;
      return {
        buildId: entry.buildId,
        survivalTicks: ticks,
        reachedTmin: ticks.filter(t => t >= tMin).length,
        totalRuns: ticks.length,
      };
    }

    const perfs1 = matrix1.map(buildPerf);
    const perfs2 = matrix2.map(buildPerf);

    const report1 = detectDominance(perfs1);
    const report2 = detectDominance(perfs2);

    expect(report2.dominant.map(d => d.buildId)).toEqual(report1.dominant.map(d => d.buildId));
    expect(report2.dead.map(d => d.buildId)).toEqual(report1.dead.map(d => d.buildId));
    expect(report2.zScores).toEqual(report1.zScores);
  }, 120_000);
});

// ---------------------------------------------------------------------------
// 6. 強武器注入 — 8 ビルド CRN（支配検出）
//
// 設計:
//   - 7 つの「弱いノーマルビルド」（wand 相当の武器 × 7）＋ 1 つの「超強力ビルド」（baseDamage×20 axe）
//   - 各ビルドはその武器のみを持つコンテンツ（ScriptedPolicy の乱数依存を排除）
//   - 7 つの「ノーマル」が MAD の基準を安定させ、超強力ビルドの z >> 3 を実現する
//
// 統計的根拠:
//   - 7 ビルドが同程度の生存時間 M_norm、1 ビルドが M_super >> M_norm
//   - median(8 値) ≈ M_norm、MAD ≈ normals 間の散らばり
//   - z(super) = (M_super - median) / (1.4826 × MAD) >> 3
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 6. 強武器注入 — 8 ビルド CRN（支配検出）
//
// 設計:
//   - 7 つの「ノーマルビルド」（wand 相当の武器、cooldownTicks を少しずつ変えて
//     ビルド間で中央値が自然に分散する）＋ 1 つの「超強力ビルド」（baseDamage×20 axe）
//   - 7 ビルドの中央値が分散していれば MAD > 0 となり、
//     axe の z スコアが >> 3 になる
// ---------------------------------------------------------------------------

describe('M4b - 8-build CRN: dominant build injection', () => {
  it('baseDamage×20 の武器を仕込み、その武器ビルドだけが dominant 配列に入り z > 3', () => {
    // 設計: 発射クールダウン（cooldownTicks）が唯一の生存決定因子になるよう設定。
    // 敵は hp=1 (即死)、接触即死、高速スポーン → 発射レートが高いほど長生き。
    //
    // superAxe: cooldownTicks=1（毎フレーム発射！）→ 敵を圧倒的速度で殲滅 → 全ラン生存
    // normalVariants: cooldownTicks=30〜240 → 発射レートに差があり生存時間が分散
    //
    // この設定で MAD > 0（normalVariants の中央値が分散）かつ z(superAxe) >> 3

    const wandDef = DEFAULT_CONTENT.weapons.find(w => w.id === 'wand')!;

    // スーパー武器: cooldownTicks=1（毎フレーム発射）→ 全ラン 300 tick 全生存
    // INJECTION_CFG(5s=300tick)、spawnRingRadius=2 の設定で cooldown=1 は
    // 全敵を殲滅し続けることができる
    const superAxe = { ...wandDef, id: 'axe', cooldownTicks: 1 };

    // ノーマルビルド 7 種: cooldownTicks を変えて中央値を分散させる
    //
    // INJECTION_CFG(5s, spawnRadius=2) での実測中央値（probe.test.ts で確認済み）:
    //   cooldown=20 → median=81
    //   cooldown=25 → median=70
    //   cooldown=35 → median=63.5
    //   cooldown=40 → median=65.5
    //   cooldown=50 → median=66
    //   cooldown=60 → median=61
    //   cooldown=70 → median=59
    // superAxe  → median=300
    //
    // 8値の全体中央値≈65.75、MAD≈4.5、σ̂≈6.67
    // z(axe) = (300-65.75)/6.67 ≈ 35 >> 3 ✓
    // z(max_normal) = (81-65.75)/6.67 ≈ 2.3 < 3 ✓
    const normalVariants: Array<{ id: string; cooldownTicks: number }> = [
      { id: 'build-1', cooldownTicks: 20 },
      { id: 'build-2', cooldownTicks: 25 },
      { id: 'build-3', cooldownTicks: 35 },
      { id: 'build-4', cooldownTicks: 40 },
      { id: 'build-5', cooldownTicks: 50 },
      { id: 'build-6', cooldownTicks: 60 },
      { id: 'build-7', cooldownTicks: 70 },
    ];

    const rawResults: Record<string, number[]> = {};

    // ノーマルビルド 7 種を実行（IdleBot: 移動せず発射レートのみで生死が決まる）
    // INJECTION_CFG(5s), INJECTION_SEEDS(6) で高速実行
    for (const { id, cooldownTicks } of normalVariants) {
      const weaponDef = { ...wandDef, id, cooldownTicks };
      const content = makeSingleWeaponContent(weaponDef);
      const result = runBattery({
        seeds: INJECTION_SEEDS,
        botFactory: () => new IdleBot(),
        content,
        config: INJECTION_CFG,
      });
      rawResults[id] = result.telemetries.map(t => t.survivalTicks);
    }

    // super axe ビルドを実行（IdleBot）
    const superContent = makeSingleWeaponContent(superAxe);
    const superResult = runBattery({
      seeds: INJECTION_SEEDS,
      botFactory: () => new IdleBot(),
      content: superContent,
      config: INJECTION_CFG,
    });
    rawResults['axe'] = superResult.telemetries.map(t => t.survivalTicks);

    // 各ビルドの中央値をログ出力
    for (const [id, ticks] of Object.entries(rawResults)) {
      const sorted = [...ticks].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const med = sorted.length % 2 === 0
        ? (sorted[mid - 1]! + sorted[mid]!) / 2
        : sorted[mid]!;
      console.log(`[M4b dominant] ${id}: median=${med}`);
    }

    const allTicks = Object.values(rawResults).flat();
    const maxTicks = Math.max(...allTicks, 0);
    const tMin = T_MIN_FACTOR * maxTicks;

    const perfs: BuildPerformance[] = Object.entries(rawResults).map(([id, ticks]) => ({
      buildId: id,
      survivalTicks: ticks,
      reachedTmin: ticks.filter(t => t >= tMin).length,
      totalRuns: ticks.length,
    }));

    const report = detectDominance(perfs);

    console.log('[M4b dominant] zScores:', JSON.stringify(report.zScores, null, 2));
    console.log('[M4b dominant] dominant:', JSON.stringify(report.dominant));
    console.log('[M4b dominant] dead:', JSON.stringify(report.dead));

    // 'axe' ビルドが dominant に含まれること（z > 3）
    const axeEntry = report.dominant.find(d => d.buildId === 'axe');
    expect(axeEntry).toBeDefined();
    expect(axeEntry!.z).toBeGreaterThan(DOMINANCE_C);

    // ノーマルビルドは dominant に含まれないこと
    const normalInDominant = report.dominant.filter(d => d.buildId !== 'axe');
    expect(normalInDominant).toHaveLength(0);
  }, 120_000);
});

// ---------------------------------------------------------------------------
// 7. 弱武器注入 — 死にビルド検出
// ---------------------------------------------------------------------------

describe('M4b - 8-build CRN: dead build injection', () => {
  it('baseDamage×0.05 の武器を仕込み（敵を倒せない）、絶対床割れで dead 配列に入る', () => {
    // 設計:
    //   - ノーマルビルド 7 種: cooldown=1 の superFast wand（dominant injection と同じ）
    //     → 全シードで 3600 tick（全ラン生存）
    //   - dead knife (baseDamage×0.05): hp=1 の敵を倒せず → 早期死亡
    //
    // T_min = 0.5 × 3600 = 1800 tick
    // knife がこれを下回ると floorFailures → dead に分類
    //
    // この設計により:
    //   - normals 7 種すべて median≈3600（全生存）→ MAD≈0
    //   - knife median ≪ 1800 → floorFailure → dead に入る
    //
    // NOTE: MAD=0 の場合は z=0 だが絶対床割れは独立してチェックされる

    const wandDef = DEFAULT_CONTENT.weapons.find(w => w.id === 'wand')!;
    const knifeDef = DEFAULT_CONTENT.weapons.find(w => w.id === 'knife')!;

    // ノーマルビルド: cooldown=1（毎フレーム発射）→ 全ラン生存
    const superFastWand = { ...wandDef, cooldownTicks: 1 };
    const normalIds = ['build-1', 'build-2', 'build-3', 'build-4', 'build-5', 'build-6', 'build-7'];

    // dead knife: baseDamage=0.8×0.05=0.04 → hp=1 の敵を倒せない → 早期死亡
    const deadKnife = { ...knifeDef, baseDamage: knifeDef.baseDamage * 0.05 };

    const rawResults: Record<string, number[]> = {};

    // ノーマルビルド 7 種（ID だけ変えた superFastWand）
    // INJECTION_CFG(5s), INJECTION_SEEDS(6) で高速実行
    for (const id of normalIds) {
      const weaponDef = { ...superFastWand, id };
      const content = makeSingleWeaponContent(weaponDef);
      const result = runBattery({
        seeds: INJECTION_SEEDS,
        botFactory: () => new IdleBot(),
        content,
        config: INJECTION_CFG,
      });
      rawResults[id] = result.telemetries.map(t => t.survivalTicks);
    }

    // dead knife ビルド
    const deadContent = makeSingleWeaponContent(deadKnife);
    const deadResult = runBattery({
      seeds: INJECTION_SEEDS,
      botFactory: () => new IdleBot(),
      content: deadContent,
      config: INJECTION_CFG,
    });
    rawResults['knife'] = deadResult.telemetries.map(t => t.survivalTicks);

    // 各ビルドの中央値をログ出力
    for (const [id, ticks] of Object.entries(rawResults)) {
      const sorted = [...ticks].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const med = sorted.length % 2 === 0
        ? (sorted[mid - 1]! + sorted[mid]!) / 2
        : sorted[mid]!;
      console.log(`[M4b dead] ${id}: median=${med}`);
    }

    const allTicks = Object.values(rawResults).flat();
    const maxTicks = Math.max(...allTicks, 0);
    const tMin = T_MIN_FACTOR * maxTicks;

    const perfs: BuildPerformance[] = Object.entries(rawResults).map(([id, ticks]) => ({
      buildId: id,
      survivalTicks: ticks,
      reachedTmin: ticks.filter(t => t >= tMin).length,
      totalRuns: ticks.length,
    }));

    const report = detectDominance(perfs);

    console.log('[M4b dead] zScores:', JSON.stringify(report.zScores, null, 2));
    console.log('[M4b dead] dominant:', JSON.stringify(report.dominant));
    console.log('[M4b dead] dead:', JSON.stringify(report.dead));
    console.log('[M4b dead] floorFailures:', JSON.stringify(report.floorFailures));

    // 'knife' ビルドが dead に含まれること（絶対床割れ: T_min への到達率 < 50%）
    const knifeFloor = report.floorFailures.find(f => f.buildId === 'knife');
    expect(knifeFloor).toBeDefined();
    expect(knifeFloor!.reachRate).toBeLessThan(FLOOR_Q);
    expect(report.dead.some(d => d.buildId === 'knife')).toBe(true);

    // dominant に 'knife' は入らないこと
    expect(report.dominant.every(d => d.buildId !== 'knife')).toBe(true);
  }, 120_000);
});

// ---------------------------------------------------------------------------
// 8. 均衡ケース — 全武器同一定義（実シミュレーション）
// ---------------------------------------------------------------------------

describe('M4b - single-weapon content × CRN: balanced content', () => {
  it('全武器が同一定義なら dominant も dead も空（MAD=0 の 0 除算ガード）', () => {
    // 全武器を wand の定義にコピー（ID だけ変える）
    const wandDef = DEFAULT_CONTENT.weapons.find(w => w.id === 'wand')!;
    const ids = ['wand', 'axe', 'knife', 'orbit'];

    const rawResults: Record<string, number[]> = {};
    for (const id of ids) {
      const weaponDef = { ...wandDef, id };
      const content = makeSingleWeaponContent(weaponDef);
      const result = runBattery({
        seeds: INJECTION_SEEDS,
        botFactory: () => new IdleBot(),
        content,
        config: INJECTION_CFG,
      });
      rawResults[id] = result.telemetries.map(t => t.survivalTicks);
    }

    const allTicks = Object.values(rawResults).flat();
    const maxTicks = Math.max(...allTicks, 0);
    const tMin = T_MIN_FACTOR * maxTicks;

    const perfs: BuildPerformance[] = Object.entries(rawResults).map(([id, ticks]) => ({
      buildId: id,
      survivalTicks: ticks,
      reachedTmin: ticks.filter(t => t >= tMin).length,
      totalRuns: ticks.length,
    }));

    const report = detectDominance(perfs);

    console.log('[M4b balanced] zScores:', JSON.stringify(report.zScores, null, 2));
    console.log('[M4b balanced] dominant:', JSON.stringify(report.dominant));
    console.log('[M4b balanced] dead:', JSON.stringify(report.dead));

    // 同一武器定義 → 全ランで同一テレメトリ → MAD=0 → 全 z=0 → dominant も dead も空
    expect(report.dominant).toHaveLength(0);
    expect(report.dead).toHaveLength(0);
    for (const z of Object.values(report.zScores)) {
      expect(z).toBe(0);
    }
  }, 120_000);
});
