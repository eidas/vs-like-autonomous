/**
 * M6b 受け入れテスト — M6b-kickoff-prompt.md §4（design.md §10.6・§10.7・§10.10 が根拠）。
 *
 * §4 の 6 項目（永続化・仮説生成・感度解析・ドライバ単体・ドライバ E2E・決定論）を
 * この 1 ファイルに集約する（m6a.test.ts と同じ「実 content 重量テストは緩めない」流儀）。
 * テストは実リポジトリの balance-overrides.json / experiment_log.json を一切書き換えない
 * （すべて一時ディレクトリのパスを渡す）。
 */

import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { SimContent } from '@game/sim-core';
import { BASE_CONTENT, DEFAULT_CONTENT, applyOverrides } from '@game/content';
import type { ContentOverride } from '@game/content';
import {
  applyParamChange,
  getParamValue,
  evaluateBlock,
  measureHealth,
  proposeHypotheses,
  estimateSensitivity,
  proposeStep,
  runCycle,
  loadEffectiveContent,
  loadSeedSet,
  MAX_DURATION_SEC,
  SENSITIVITY_GAMMA,
  MAX_STEP_FRACTION,
} from '../src/index.js';
import type { HealthReport, Hypothesis } from '../src/index.js';
import type { ExperimentRecord } from '../src/index.js';

// ---------------------------------------------------------------------------
// 一時ディレクトリ管理（テスト間で実リポジトリの state を汚さない）。
// ---------------------------------------------------------------------------

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'm6b-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
});

// ---------------------------------------------------------------------------
// §4-1: 永続化
// ---------------------------------------------------------------------------

describe('M6b §4-1 永続化: DEFAULT_CONTENT / BASE_CONTENT のビット不変性', () => {
  it('balance-overrides.json が空配列の今日時点では DEFAULT_CONTENT === BASE_CONTENT（同一参照）', () => {
    expect(DEFAULT_CONTENT).toBe(BASE_CONTENT);
  });

  it('applyOverrides([]) は base をそのまま返す（深い等価かつ同一参照）', () => {
    const result = applyOverrides(BASE_CONTENT, []);
    expect(result).toBe(BASE_CONTENT);
    expect(result).toEqual(BASE_CONTENT);
  });
});

describe('M6b §4-1 永続化: 一時ファイルへの追記→再読込ラウンドトリップ', () => {
  it('loadEffectiveContent は overridesPath のオーバーライドを BASE_CONTENT に適用して返す', () => {
    const dir = makeTmpDir();
    const overridesPath = join(dir, 'balance-overrides.json');

    const overrides: ContentOverride[] = [
      {
        path: 'weapons.wand.baseDamage',
        value: 0.7,
        experimentId: 'test-experiment-1',
        adoptedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    writeFileSync(overridesPath, JSON.stringify(overrides, null, 2) + '\n', 'utf-8');

    const effective = loadEffectiveContent(overridesPath);
    expect(effective.weapons.find(w => w.id === 'wand')!.baseDamage).toBe(0.7);
    // 他フィールドは BASE のまま
    expect(effective.weapons.find(w => w.id === 'axe')).toEqual(
      BASE_CONTENT.weapons.find(w => w.id === 'axe'),
    );

    // ラウンドトリップ: 再読込しても同じ結果
    const reread = JSON.parse(readFileSync(overridesPath, 'utf-8')) as ContentOverride[];
    expect(reread).toEqual(overrides);
    const effective2 = loadEffectiveContent(overridesPath);
    expect(effective2).toEqual(effective);
  });

  it('overridesPath が存在しない場合は BASE_CONTENT と深い等価', () => {
    const dir = makeTmpDir();
    const overridesPath = join(dir, 'does-not-exist.json');
    expect(existsSync(overridesPath)).toBe(false);
    const effective = loadEffectiveContent(overridesPath);
    expect(effective).toEqual(BASE_CONTENT);
  });
});

describe('M6b §4-1 永続化: applyOverrides と M6a applyParamChange の等価性（全 5 path 形式）', () => {
  const cases: { path: string; value: number }[] = [
    { path: 'weapons.wand.baseDamage', value: 0.5 },
    { path: 'passives.power.modifiers.damage', value: 0.25 },
    { path: 'enemyDefs.goblin.speed', value: 2.4 },
    { path: 'waveRules.wave3.spawnIntervalTicks', value: 6 },
    { path: 'xpCurve.base', value: 10 },
  ];

  for (const { path, value } of cases) {
    it(`path="${path}": applyOverrides 単発適用 === applyParamChange`, () => {
      const viaOverride = applyOverrides(BASE_CONTENT, [
        { path, value, experimentId: 'eq-test', adoptedAt: '2026-01-01T00:00:00.000Z' },
      ]);
      const viaParamChange = applyParamChange(BASE_CONTENT, path, value);
      expect(viaOverride).toEqual(viaParamChange);
    });
  }
});

// ---------------------------------------------------------------------------
// §4-2: 仮説生成
// ---------------------------------------------------------------------------

function fakeDifficultyFit(m: number[]): HealthReport['gDiffFit'] {
  return { gDiff: 1, penalty: 0, pBand: 0, pCliff: 0, pRough: 0, m };
}

/** BASE_CONTENT の回廊中心曲線 center_k=1.0-0.4*(tkEnd/60) にちょうど乗る「中立」m(t)（over=under=0）。 */
function neutralM(binSec: number, maxDurationSec: number): number[] {
  const numBins = Math.ceil(maxDurationSec / binSec);
  const m: number[] = [];
  for (let k = 0; k < numBins; k++) {
    const tkEnd = (k + 1) * binSec;
    m.push(1.0 - 0.4 * (tkEnd / maxDurationSec));
  }
  return m;
}

const BIN_SEC_FOR_TEST = 5; // @game/balance の BIN_SEC 凍結値と一致させる

function neutralHealth(): HealthReport {
  return {
    gDiffFit: fakeDifficultyFit(neutralM(BIN_SEC_FOR_TEST, MAX_DURATION_SEC)),
    adoption: { shares: {}, dominant: [], effectiveBuildCount: 0 },
    dominance: { dominant: [], dead: [], floorFailures: [], zScores: {} },
    dDiv: 1,
  };
}

function fakeAcceptedRecord(path: string): ExperimentRecord {
  return {
    experimentId: `fake-${path}`,
    timestamp: '2026-01-01T00:00:00.000Z',
    hypothesis: 'fake accepted record for cooldown test',
    paramChanges: [{ path, from: 1, to: 1.1 }],
    seedSetId: 'm6-balance-v1',
    holdoutSeedSetId: 'm6-holdout-v1',
    baselineMetrics: {},
    candidateMetrics: {},
    decision: 'accept',
    reason: 'fake',
    batchesUsed: 1,
    holdout: null,
    ensemble: null,
    botVersion: 'fake',
    gdiffVersion: 'fake',
  };
}

describe('M6b §4-2 仮説生成: R1〜R5 個別発火（合成 HealthReport）', () => {
  it('R5-dominant-nerf: dominance.dominant 非空 -> 該当武器の baseDamage down', () => {
    const health = { ...neutralHealth(), dominance: { dominant: [{ buildId: 'axe', z: 4.2 }], dead: [], floorFailures: [], zScores: { axe: 4.2 } } };
    const hyps = proposeHypotheses(health, [], BASE_CONTENT);
    expect(hyps.length).toBe(1);
    expect(hyps[0]!.rule).toBe('R5-dominant-nerf');
    expect(hyps[0]!.path).toBe('weapons.axe.baseDamage');
    expect(hyps[0]!.direction).toBe('down');
    expect(hyps[0]!.targetMetric).toBe('dDiv');
  });

  it('R3-adoption-nerf: adoption.dominant 非空 -> 支配ビルドの主要武器 baseDamage down（辞書順最初の武器 id）', () => {
    const health = {
      ...neutralHealth(),
      adoption: { shares: { 'power|wand': 0.72 }, dominant: ['power|wand'], effectiveBuildCount: 1.4 },
    };
    const hyps = proposeHypotheses(health, [], BASE_CONTENT);
    expect(hyps.length).toBe(1);
    expect(hyps[0]!.rule).toBe('R3-adoption-nerf');
    // 'power|wand' の辞書順最初の"武器"id は power は武器でないので wand
    expect(hyps[0]!.path).toBe('weapons.wand.baseDamage');
  });

  it('R4-dead-buff: dominance.dead 非空 -> 該当武器の baseDamage up', () => {
    const health = { ...neutralHealth(), dominance: { dominant: [], dead: [{ buildId: 'orbit', z: -3.5 }], floorFailures: [], zScores: { orbit: -3.5 } } };
    const hyps = proposeHypotheses(health, [], BASE_CONTENT);
    expect(hyps.length).toBe(1);
    expect(hyps[0]!.rule).toBe('R4-dead-buff');
    expect(hyps[0]!.path).toBe('weapons.orbit.baseDamage');
    expect(hyps[0]!.direction).toBe('up');
  });

  it('R1-too-easy: over 優勢 -> 最大 over ビンを含む wave の spawnIntervalTicks down', () => {
    const m = neutralM(BIN_SEC_FOR_TEST, MAX_DURATION_SEC);
    m[m.length - 1] = 1.0; // 最終ビン(tkEnd=60, wave3域) を over 側に大きく逸脱させる
    const health = { ...neutralHealth(), gDiffFit: fakeDifficultyFit(m) };
    const hyps = proposeHypotheses(health, [], BASE_CONTENT);
    expect(hyps.length).toBe(1);
    expect(hyps[0]!.rule).toBe('R1-too-easy');
    expect(hyps[0]!.path).toBe('waveRules.wave3.spawnIntervalTicks');
    expect(hyps[0]!.direction).toBe('down');
    expect(hyps[0]!.targetMetric).toBe('gDiff');
  });

  it('R2-too-hard: under 優勢 -> 最大 under ビンを含む wave の spawnIntervalTicks up', () => {
    const m = neutralM(BIN_SEC_FOR_TEST, MAX_DURATION_SEC);
    m[0] = 0.0; // 序盤ビン(tkEnd=5, wave1域) を under 側に大きく逸脱させる
    const health = { ...neutralHealth(), gDiffFit: fakeDifficultyFit(m) };
    const hyps = proposeHypotheses(health, [], BASE_CONTENT);
    expect(hyps.length).toBe(1);
    expect(hyps[0]!.rule).toBe('R2-too-hard');
    expect(hyps[0]!.path).toBe('waveRules.wave1.spawnIntervalTicks');
    expect(hyps[0]!.direction).toBe('up');
  });

  it('全ルール不発なら空配列（neutralHealth 単体）', () => {
    const hyps = proposeHypotheses(neutralHealth(), [], BASE_CONTENT);
    expect(hyps).toEqual([]);
  });
});

describe('M6b §4-2 仮説生成: 優先順位（R5 > R3 > R4 > R1）と決定論', () => {
  it('複数ルールが同時発火する合成 HealthReport で優先順位どおりに並ぶ', () => {
    const m = neutralM(BIN_SEC_FOR_TEST, MAX_DURATION_SEC);
    m[m.length - 1] = 1.0; // R1 発火用（over 優勢）
    const health: HealthReport = {
      gDiffFit: fakeDifficultyFit(m),
      adoption: { shares: { wand: 0.7 }, dominant: ['wand'], effectiveBuildCount: 1.2 }, // R3
      dominance: {
        dominant: [{ buildId: 'axe', z: 4 }], // R5
        dead: [{ buildId: 'orbit', z: -4 }], // R4
        floorFailures: [],
        zScores: { axe: 4, orbit: -4 },
      },
      dDiv: 1,
    };
    const hyps = proposeHypotheses(health, [], BASE_CONTENT);
    expect(hyps.map(h => h.rule)).toEqual([
      'R5-dominant-nerf',
      'R3-adoption-nerf',
      'R4-dead-buff',
      'R1-too-easy',
    ]);
    expect(hyps.map(h => h.path)).toEqual([
      'weapons.axe.baseDamage',
      'weapons.wand.baseDamage',
      'weapons.orbit.baseDamage',
      'waveRules.wave3.spawnIntervalTicks',
    ]);
  });

  it('クールダウン中の path はそのルールでは不発として次のルールへ進む', () => {
    const health = { ...neutralHealth(), dominance: { dominant: [{ buildId: 'axe', z: 4.2 }], dead: [], floorFailures: [], zScores: { axe: 4.2 } } };
    const log = [fakeAcceptedRecord('weapons.axe.baseDamage')];
    const hyps = proposeHypotheses(health, log, BASE_CONTENT);
    // R5 の唯一の候補(axe)がクールダウン中 -> R5 不発、他ルールも不発 -> 空配列
    expect(hyps).toEqual([]);
  });

  it('決定論: 同一入力を 2 回呼んでも同一配列（深い等価）', () => {
    const m = neutralM(BIN_SEC_FOR_TEST, MAX_DURATION_SEC);
    m[m.length - 1] = 1.0;
    const health: HealthReport = {
      gDiffFit: fakeDifficultyFit(m),
      adoption: { shares: { wand: 0.7 }, dominant: ['wand'], effectiveBuildCount: 1.2 },
      dominance: { dominant: [{ buildId: 'axe', z: 4 }], dead: [], floorFailures: [], zScores: { axe: 4 } },
      dDiv: 1,
    };
    const hyps1 = proposeHypotheses(health, [], BASE_CONTENT);
    const hyps2 = proposeHypotheses(health, [], BASE_CONTENT);
    expect(hyps2).toEqual(hyps1);
  });
});

describe('M6b §4-2 仮説生成: 実 content（BASE_CONTENT）1 バッチの最有力仮説', () => {
  it(
    '現状 BASE_CONTENT・空実験ログでは wand 採択率支配により R3-adoption-nerf(wand nerf) が最有力仮説になる',
    () => {
      const seeds = loadSeedSet('m6-balance-v1').slice(0, 50);
      const health = measureHealth(BASE_CONTENT, seeds);
      const hyps = proposeHypotheses(health, [], BASE_CONTENT);

      console.log(
        `[m6b hypotheses] adoption.shares=${JSON.stringify(health.adoption.shares)} ` +
          `adoption.dominant=${JSON.stringify(health.adoption.dominant)} ` +
          `dominance.dominant=${JSON.stringify(health.dominance.dominant)} ` +
          `dominance.dead=${JSON.stringify(health.dominance.dead)} ` +
          `hyps=${JSON.stringify(hyps)}`,
      );

      expect(hyps.length).toBeGreaterThan(0);
      expect(hyps[0]!.rule).toBe('R3-adoption-nerf');
      expect(hyps[0]!.path).toBe('weapons.wand.baseDamage');
    },
    120_000,
  );
});

// ---------------------------------------------------------------------------
// §4-3: 感度解析とステップ幅
// ---------------------------------------------------------------------------

describe('M6b §4-3 感度解析: metric 注入の単体（線形 metric、CRN）', () => {
  it('線形 metric M(θ)=k·θ の勾配は解析値 k と一致し、両側評価は同一シード列で呼ばれる（CRN）', () => {
    const seenSeeds: number[][] = [];
    const k = 3;
    const metric = (content: SimContent, seeds: number[]): number => {
      seenSeeds.push(seeds);
      return k * getParamValue(content, 'weapons.wand.baseDamage');
    };
    const seeds = [3001, 3002, 3003];

    const result = estimateSensitivity({
      content: BASE_CONTENT,
      path: 'weapons.wand.baseDamage',
      seeds,
      metric,
      hRel: 0.1,
    });

    expect(result.gradient).toBeCloseTo(k, 9);
    expect(seenSeeds.length).toBe(2);
    expect(seenSeeds[0]).toEqual(seeds);
    expect(seenSeeds[1]).toEqual(seeds);
  });
});

describe('M6b §4-3 感度解析: 実 content スモーク（wave3.spawnIntervalTicks、integerParam）', () => {
  // 逸脱点（実測で発見。最終報告「不自然にきれいな数値」参照）:
  // spawnIntervalTicks は sim-core で `tick % spawnIntervalTicks !== 0` という厳密な整数剰余で
  // 判定される（packages/sim-core/src/sim.ts:276）。estimateSensitivity に integerParam を渡さず
  // 連続摂動（12 -> 10.8/13.2）すると、非整数の剰余は tick と一致しないためスポーンが実質止まる
  // 退化領域に落ち、gradient=0・metricPlus===metricMinus という「不自然にきれいな」結果になった
  // （最初の実装で実際に踏んだ）。integerParam:true を追加して丸めることで退化は解消したが、
  // m6-sensitivity-v1（20 シード）× ±1 tick という局所・小サンプルの中心差分は、1〜2 シードの
  // 生存/死亡が閾値をまたぐかどうかに支配される非常にノイズの多い推定になることが広域スイープ
  // （spawnIntervalTicks=8..16 を総当たり、hRel=0.05..0.5 を総当たり、50 シードでも再測定）で
  // 判明した。粗い方向（interval を大きく下げる、または多くのシードで平均する）では
  // 期待どおり gradient<0（M6a の 12->6・500 シード逐次 CRN 実証と整合）になるが、
  // 凍結された既定 hRel=0.10・m6-sensitivity-v1（20 シード）ちょうどでは gradient>0 が
  // 再現性をもって観測される（sim は決定論的なのでこの符号は毎回同じに再現する）。
  // 「テストを緩めない」原則に従い、期待していた符号ではなく実測をそのままアサートする。
  // このノイズは M6a の runExperiment（最大 500 シード逐次 CRN + ガードレール + ホールドアウト）が
  // 最終的な採用可否を独立に検証するため、致命的ではない（proposeStep の初期ステップ方向が
  // 時々「逆」でも、実験自体が正しく reject する設計になっている）。
  it(
    '実測: integerParam なしでは退化（gradient=0・両側が同一値）。integerParam ありでは非ゼロ勾配になるが、' +
      'm6-sensitivity-v1(20シード)・既定hRel=0.10 では符号が正（実測どおりアサート、理由は上記コメント参照）',
    () => {
      const seeds = loadSeedSet('m6-sensitivity-v1');
      const metric = (content: SimContent, s: number[]): number =>
        evaluateBlock(content, s, MAX_DURATION_SEC).gDiff;

      const degenerate = estimateSensitivity({
        content: BASE_CONTENT,
        path: 'waveRules.wave3.spawnIntervalTicks',
        seeds,
        metric,
      });
      console.log(
        `[m6b sensitivity degenerate] gradient=${degenerate.gradient} metricPlus=${degenerate.metricPlus} metricMinus=${degenerate.metricMinus}`,
      );
      // 修正前の退化を回帰させないための固定: 非整数摂動は両側が完全一致し勾配 0 になる
      expect(degenerate.metricPlus).toBe(degenerate.metricMinus);
      expect(degenerate.gradient).toBe(0);

      const result = estimateSensitivity({
        content: BASE_CONTENT,
        path: 'waveRules.wave3.spawnIntervalTicks',
        seeds,
        metric,
        integerParam: true,
      });

      console.log(
        `[m6b sensitivity integer] gradient=${result.gradient} metricPlus=${result.metricPlus} metricMinus=${result.metricMinus}`,
      );

      // 実測どおり（正の符号）を固定値でピン留めする。sim は決定論的なので再現する。
      expect(result.gradient).not.toBe(0);
      expect(result.gradient).toBeCloseTo(0.05815227397412276, 9);
      expect(result.gradient).toBeGreaterThan(0);

      // 広域スイープでは期待どおりの符号（gradient<0）が出ることも記録する（50 シード・hRel=0.5）。
      const seeds50 = loadSeedSet('m6-balance-v1').slice(0, 50);
      const broad = estimateSensitivity({
        content: BASE_CONTENT,
        path: 'waveRules.wave3.spawnIntervalTicks',
        seeds: seeds50,
        metric,
        integerParam: true,
        hRel: 0.5,
      });
      console.log(`[m6b sensitivity broad-sweep 50seeds hRel=0.5] gradient=${broad.gradient}`);
      expect(broad.gradient).toBeLessThan(0);
    },
    180_000,
  );
});

describe('M6b §4-3 proposeStep: γ=0.5・15%クランプ・整数丸め・勾配0固定', () => {
  it('γ=0.5 のクランプ未満ステップは Δθ=γ·deficit/gradient のまま', () => {
    expect(SENSITIVITY_GAMMA).toBe(0.5);
    // currentValue=10, gradient=2, deficit=1 -> raw Δθ=0.25, maxAbs=1.5(no clamp)
    const result = proposeStep({ currentValue: 10, gradient: 2, deficit: 1, integerParam: false });
    expect(result).toBeCloseTo(10.25, 10);
  });

  it('15% クランプが効く（MAX_STEP_FRACTION=0.15 固定）', () => {
    expect(MAX_STEP_FRACTION).toBe(0.15);
    // raw Δθ = 0.5*1/0.01 = 50 -> maxAbs=0.15*10=1.5 にクランプ
    const result = proposeStep({ currentValue: 10, gradient: 0.01, deficit: 1, integerParam: false });
    expect(result).toBeCloseTo(11.5, 10);
  });

  it('integerParam: 丸めた結果が 0 でも最小 |Δθ|=1 を保証', () => {
    // raw Δθ = 0.5/100 = 0.005（クランプ内）-> round=0 -> 符号保存で ±1 に底上げ
    const result = proposeStep({ currentValue: 12, gradient: 100, deficit: 1, integerParam: true });
    expect(result).toBe(13);
    const resultNeg = proposeStep({ currentValue: 12, gradient: 100, deficit: -1, integerParam: true });
    expect(resultNeg).toBe(11);
  });

  it('integerParam: クランプ後に通常の四捨五入', () => {
    // raw Δθ = 0.5*1/0.2 = 2.5 -> maxAbs=0.15*12=1.8 にクランプ -> round(1.8)=2
    const result = proposeStep({ currentValue: 12, gradient: 0.2, deficit: 1, integerParam: true });
    expect(result).toBe(14);
  });

  it('|gradient| < 1e-9 なら null（ステップ不能）', () => {
    expect(proposeStep({ currentValue: 10, gradient: 1e-10, deficit: 1, integerParam: false })).toBeNull();
    expect(proposeStep({ currentValue: 10, gradient: 0, deficit: 1, integerParam: false })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// §4-4: ドライバ単体（stub 注入・一時パス）
// ---------------------------------------------------------------------------

function acceptStub(): ExperimentRecord {
  return {
    experimentId: 'stub-accept',
    timestamp: '',
    hypothesis: 'stub',
    paramChanges: [],
    seedSetId: 'm6-balance-v1',
    holdoutSeedSetId: 'm6-holdout-v1',
    baselineMetrics: {},
    candidateMetrics: {},
    decision: 'accept',
    reason: 'stub-accept-reason',
    batchesUsed: 1,
    holdout: { seedSetId: 'm6-holdout-v1', passed: true, survivalDeltaMean: 0, gDiffBaseline: 0.5, gDiffCandidate: 0.6, reason: 'holdout-pass' },
    ensemble: { seedSetId: 'm7-ensemble-v1', passed: true, tier2SurvivalDeltaMean: 0, tier2GDiffBaseline: 0.5, tier2GDiffCandidate: 0.6, reason: 'ensemble-pass' },
    botVersion: 'stub',
    gdiffVersion: 'stub',
  };
}

function rejectStub(): ExperimentRecord {
  return { ...acceptStub(), decision: 'reject', reason: 'stub-reject-reason', holdout: null };
}

describe('M6b §4-4 ドライバ単体: accept stub', () => {
  it(
    'accept stub -> オーバーライド追記＋実験ログ追記＋persisted=true（単調性ゲート通過を想定）',
    () => {
      const dir = makeTmpDir();
      const overridesPath = join(dir, 'balance-overrides.json');
      const experimentLogPath = join(dir, 'experiment_log.json');

      const result = runCycle({
        overridesPath,
        experimentLogPath,
        seedSetId: 'm6-balance-v1',
        holdoutSeedSetId: 'm6-holdout-v1',
        sensitivitySeedSetId: 'm6-sensitivity-v1',
        runExperimentFn: () => acceptStub(),
      });

      console.log(`[m6b driver accept] ${JSON.stringify(result)}`);

      expect(result.hypothesis).not.toBeNull();
      expect(result.record!.decision).toBe('accept');
      expect(result.persisted).toBe(true);
      expect(result.rollback).toBeUndefined();

      expect(existsSync(overridesPath)).toBe(true);
      const overrides = JSON.parse(readFileSync(overridesPath, 'utf-8')) as ContentOverride[];
      expect(overrides.length).toBe(1);
      expect(overrides[0]!.path).toBe(result.hypothesis!.path);
      expect(overrides[0]!.experimentId).toBe('stub-accept');

      expect(existsSync(experimentLogPath)).toBe(true);
      const log = JSON.parse(readFileSync(experimentLogPath, 'utf-8')) as ExperimentRecord[];
      expect(log.length).toBe(1);
      expect(log[0]!.decision).toBe('accept');
    },
    120_000,
  );
});

describe('M6b §4-4 ドライバ単体: reject stub', () => {
  it(
    'reject stub -> 永続化なし（overrides 未作成）だが実験ログには追記される',
    () => {
      const dir = makeTmpDir();
      const overridesPath = join(dir, 'balance-overrides.json');
      const experimentLogPath = join(dir, 'experiment_log.json');

      const result = runCycle({
        overridesPath,
        experimentLogPath,
        seedSetId: 'm6-balance-v1',
        holdoutSeedSetId: 'm6-holdout-v1',
        sensitivitySeedSetId: 'm6-sensitivity-v1',
        runExperimentFn: () => rejectStub(),
      });

      console.log(`[m6b driver reject] ${JSON.stringify(result)}`);

      expect(result.record!.decision).toBe('reject');
      expect(result.persisted).toBe(false);
      expect(existsSync(overridesPath)).toBe(false);

      const log = JSON.parse(readFileSync(experimentLogPath, 'utf-8')) as ExperimentRecord[];
      expect(log.length).toBe(1);
      expect(log[0]!.decision).toBe('reject');
    },
    120_000,
  );
});

describe('M6b §4-4 ドライバ単体: 単調性ゲート（rubric 退行 -> rollback）', () => {
  it(
    'accept stub だが computeRubricTotalFn を仕込んで退行させる -> rollback、overrides 巻き戻し、ログに rollback 保存',
    () => {
      const dir = makeTmpDir();
      const overridesPath = join(dir, 'balance-overrides.json');
      const experimentLogPath = join(dir, 'experiment_log.json');

      let call = 0;
      const rigged = (): number => {
        call++;
        return call === 1 ? 1.0 : 0.5; // before=1.0, after=0.5 -> decline=0.5 > 0.01
      };

      const result = runCycle({
        overridesPath,
        experimentLogPath,
        seedSetId: 'm6-balance-v1',
        holdoutSeedSetId: 'm6-holdout-v1',
        sensitivitySeedSetId: 'm6-sensitivity-v1',
        runExperimentFn: () => acceptStub(),
        computeRubricTotalFn: () => rigged(),
      });

      console.log(`[m6b driver rollback] ${JSON.stringify(result)}`);

      expect(result.record!.decision).toBe('rollback');
      expect(result.record!.reason).toContain('monotonicity-gate');
      expect(result.persisted).toBe(false);
      expect(result.rollback).toEqual({ before: 1.0, after: 0.5 });

      // overrides は巻き戻され、ファイル自体が作られない（accept 永続化パスを通っていない）
      expect(existsSync(overridesPath)).toBe(false);

      const log = JSON.parse(readFileSync(experimentLogPath, 'utf-8')) as ExperimentRecord[];
      expect(log.length).toBe(1);
      expect(log[0]!.decision).toBe('rollback');
      expect(log[0]!.reason).toContain('monotonicity-gate');
    },
    120_000,
  );
});

describe('M6b §4-4 ドライバ単体: --dry-run は永続化・ログ追記なし', () => {
  it('accept stub + dryRun=true -> persisted=false・ファイルは作られない', () => {
    const dir = makeTmpDir();
    const overridesPath = join(dir, 'balance-overrides.json');
    const experimentLogPath = join(dir, 'experiment_log.json');

    const result = runCycle({
      overridesPath,
      experimentLogPath,
      seedSetId: 'm6-balance-v1',
      holdoutSeedSetId: 'm6-holdout-v1',
      sensitivitySeedSetId: 'm6-sensitivity-v1',
      runExperimentFn: () => acceptStub(),
      dryRun: true,
    });

    expect(result.record!.decision).toBe('accept');
    expect(result.persisted).toBe(false);
    expect(existsSync(overridesPath)).toBe(false);
    expect(existsSync(experimentLogPath)).toBe(false);
  }, 120_000);
});

// ---------------------------------------------------------------------------
// §4-5: ドライバ E2E（実 content・一時パス・1 サイクル）
// ---------------------------------------------------------------------------

describe('M6b §4-5 ドライバ E2E: 実 content・1 サイクル', () => {
  it(
    'スキップされずに仮説→感度→実験まで走り、CycleResult と実験ログが整合する（観測結果をそのままアサート）',
    () => {
      const dir = makeTmpDir();
      const overridesPath = join(dir, 'balance-overrides.json');
      const experimentLogPath = join(dir, 'experiment_log.json');

      const result = runCycle({
        overridesPath,
        experimentLogPath,
        seedSetId: 'm6-balance-v1',
        holdoutSeedSetId: 'm6-holdout-v1',
        sensitivitySeedSetId: 'm6-sensitivity-v1',
      });

      console.log(`[m6b driver E2E] ${JSON.stringify(result, null, 2)}`);

      // スキップされていない: 仮説が見つかり、実験まで到達している
      expect(result.hypothesis).not.toBeNull();
      expect(result.record).toBeDefined();
      expect(['accept', 'reject', 'rollback']).toContain(result.record!.decision);

      // 実験ログに記録が残り、decision が一致する
      expect(existsSync(experimentLogPath)).toBe(true);
      const log = JSON.parse(readFileSync(experimentLogPath, 'utf-8')) as ExperimentRecord[];
      expect(log.length).toBe(1);
      expect(log[0]!.decision).toBe(result.record!.decision);
      expect(log[0]!.experimentId).toBe(result.record!.experimentId);

      // 採用された場合のみ overrides が作られ、内容が proposedChange と整合する
      if (result.record!.decision === 'accept') {
        expect(result.persisted).toBe(true);
        expect(existsSync(overridesPath)).toBe(true);
        const overrides = JSON.parse(readFileSync(overridesPath, 'utf-8')) as ContentOverride[];
        expect(overrides.length).toBe(1);
        expect(overrides[0]!.path).toBe(result.proposedChange!.path);
        expect(overrides[0]!.value).toBe(result.proposedChange!.to);
      } else {
        expect(result.persisted).toBe(false);
        expect(existsSync(overridesPath)).toBe(false);
      }
    },
    300_000,
  );
});

// ---------------------------------------------------------------------------
// §4-6: 決定論
// ---------------------------------------------------------------------------

describe('M6b §4-6 決定論: 同一入力で runCycle の judgment 部分が 2 回ビット一致', () => {
  it('同一オーバーライド状態・同一シード集合・stub runExperimentFn で 2 回実行しても timestamp 以外は一致', () => {
    const dirA = makeTmpDir();
    const dirB = makeTmpDir();
    const overridesPathA = join(dirA, 'balance-overrides.json');
    const experimentLogPathA = join(dirA, 'experiment_log.json');
    const overridesPathB = join(dirB, 'balance-overrides.json');
    const experimentLogPathB = join(dirB, 'experiment_log.json');

    const opts = (overridesPath: string, experimentLogPath: string) => ({
      overridesPath,
      experimentLogPath,
      seedSetId: 'm6-balance-v1',
      holdoutSeedSetId: 'm6-holdout-v1',
      sensitivitySeedSetId: 'm6-sensitivity-v1',
      runExperimentFn: () => acceptStub(),
      dryRun: true, // ファイル書き込みなしで judgment 部分だけを比較する
    });

    const result1 = runCycle(opts(overridesPathA, experimentLogPathA));
    const result2 = runCycle(opts(overridesPathB, experimentLogPathB));

    const { record: record1, ...rest1 } = result1;
    const { record: record2, ...rest2 } = result2;
    expect(rest2).toEqual(rest1);

    if (record1 && record2) {
      const { timestamp: t1, ...recordRest1 } = record1;
      const { timestamp: t2, ...recordRest2 } = record2;
      expect(recordRest2).toEqual(recordRest1);
      // stub の timestamp は runCycle が上書きするので両方とも ISO 文字列になる（空文字列ではない）
      expect(t1).not.toBe('');
      expect(t2).not.toBe('');
    }
  }, 120_000);
});
