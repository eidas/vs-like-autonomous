/**
 * M6a E2E 受け入れテスト（実 content）— M6a-kickoff-prompt.md §4、design.md §14 M6 行が本丸。
 *
 * 重い実測テスト（runExperiment は m6-balance-v1 の実シードでバッテリーを回す）なので
 * タイムアウトを緩めている。判定式・しきい値は @game/balance の凍結定数そのものを使い、
 * テスト専用の緩い値は作らない。
 */

import { describe, it, expect } from 'vitest';
import type { SimContent } from '@game/sim-core';
import { DEFAULT_CONTENT } from '@game/content';
import { IdleBot } from '@game/bots';
import { runBattery } from '@game/harness';
import {
  applyParamChange,
  runExperiment,
  evaluateBlock,
  evaluateGuardrails,
  evaluateHoldout,
  loadSeedSet,
  chunkSeeds,
  MAX_DURATION_SEC,
  HOLDOUT_MIN_SURVIVAL_DELTA_TICKS,
} from '../src/index.js';

// ---------------------------------------------------------------------------
// E2E 1: 改悪 -> 破棄（実 content）。決定論チェックも同じシナリオで併走させ、
// 高コストな 500 シードバッテリーの重複実行を避ける。
// ---------------------------------------------------------------------------

describe('M6a E2E - 改悪 -> 破棄（実 content）', () => {
  it(
    'enemyDefs.goblin.speed 1.6 -> 4.8（M4b で実証済みの破滅シナリオ）-> reject。' +
      '同一入力を 2 回実行しても timestamp を除きビット一致する（決定論）',
    () => {
      const candidate = applyParamChange(DEFAULT_CONTENT, 'enemyDefs.goblin.speed', 4.8);
      const opts = {
        baseline: DEFAULT_CONTENT,
        candidate,
        paramChanges: [{ path: 'enemyDefs.goblin.speed', from: 1.6, to: 4.8 }],
        hypothesis: 'catastrophic speed increase should be rejected (M4b precedent)',
        seedSetId: 'm6-balance-v1',
        holdoutSeedSetId: 'm6-holdout-v1',
      };

      const record1 = runExperiment(opts);

      expect(record1.decision).toBe('reject');
      expect(record1.reason).toContain('guardrail-violation');
      expect(record1.reason).toContain('G2');
      // 逃走不能で早期死亡（Tier1 の意図レンジ [1800,3600] を大きく割る）
      expect(record1.candidateMetrics.tier1MedianTicks).toBeLessThan(1800);
      // ガードレール違反は即断なので初回バッチで検出される
      expect(record1.batchesUsed).toBe(1);
      expect(record1.holdout).toBeNull(); // reject なのでホールドアウトは実行しない

      const record2 = runExperiment(opts);
      const { timestamp: t1, ...rest1 } = record1;
      const { timestamp: t2, ...rest2 } = record2;
      expect(t1).toBe('');
      expect(t2).toBe('');
      expect(rest2).toEqual(rest1);
    },
    180_000,
  );
});

// ---------------------------------------------------------------------------
// E2E 2: 改善（仮説）の実測 — enemyDefs.goblin.xpValue。
// 効果量を実測し、accept が出る倍率をテストに焼き込む方針だったが、実測の結果
// どの倍率も accept の閾値に届かないことが分かった（最終報告の「逸脱点」参照）。
// テストを緩めて偽装せず、実際に観測された reject を数値付きでアサートする。
// ---------------------------------------------------------------------------

describe('M6a E2E - 改善(仮説) -> 実測（xpValue、逸脱の記録）', () => {
  it(
    'enemyDefs.goblin.xpValue ×4（2->8）: dDiv はわずかに改善するが ciLow が δ_min=0.05 に届かず reject。' +
      'gDiff はむしろ悪化する（over-leveling が「楽すぎ」側をさらに悪化させるため）',
    () => {
      const candidate = applyParamChange(DEFAULT_CONTENT, 'enemyDefs.goblin.xpValue', 8);
      const record = runExperiment({
        baseline: DEFAULT_CONTENT,
        candidate,
        paramChanges: [{ path: 'enemyDefs.goblin.xpValue', from: 2, to: 8 }],
        hypothesis: 'XP economy x4: hypothesized to diversify forced-build behavior and improve gDiff',
        seedSetId: 'm6-balance-v1',
        holdoutSeedSetId: 'm6-holdout-v1',
      });

      console.log(
        `[M6a xpValue x4] decision=${record.decision} reason=${record.reason} ` +
          `dDiv(base=${record.baselineMetrics.dDivMean},cand=${record.candidateMetrics.dDivMean}) ` +
          `gDiff(base=${record.baselineMetrics.gDiffMean},cand=${record.candidateMetrics.gDiffMean}) ` +
          `batchesUsed=${record.batchesUsed}`,
      );

      // 実測どおりの挙動をそのままアサートする（テストを緩めない）。
      expect(record.decision).toBe('reject');
      expect(record.reason).toContain('no-promise');
      // dDiv は正の方向に動くが δ_min=0.05 には届かない（実測: 概ね +0.02〜+0.03）
      const dDivDelta = record.candidateMetrics.dDivMean - record.baselineMetrics.dDivMean;
      expect(dDivDelta).toBeGreaterThan(0);
      expect(dDivDelta).toBeLessThan(0.05);
      // gDiff はむしろ悪化する（forced-build 行列は経済と無関係に常に生存し尽くすため、
      // 自由選択側の「楽すぎ」がさらに進む）
      const gDiffDelta = record.candidateMetrics.gDiffMean - record.baselineMetrics.gDiffMean;
      expect(gDiffDelta).toBeLessThan(0);
    },
    180_000,
  );
});

// ---------------------------------------------------------------------------
// E2E 3: CRN の分散縮小（design.md §14 M6 行の後半）。
//
// 指標選定について: Tier1（greedy-survival + greedy-dps 自由選択）の生存 tick は
// 60 秒の完走シーリング効果（HANDOFF §3.9 で既知）で候補側がほぼ常に survivalTicks=3600 に
// 張り付き、goblin.speed+20% 程度の摂動では退化した比較になってしまうことを実測で確認した
// （varPaired と varIndependent が偶然ではなくビット単位で一致するケースが出る。詳細は最終報告）。
// また greedy-survival のポテンシャル場操舵は接触回避の閾値挙動が非線形（同一シードでも
// 微小な速度変化で「かわす/かわさない」が反転しうる）で、CRN が前提とする「同一マップ・同一湧きなら
// 相関する」を弱める。そこで Tier0（idle、静止のみ）の生存 tick を使う。idle は行動選択を持たず、
// 死亡時刻が敵の接近タイミングに滑らかに従うため、CRN の効果（同一シード→強い相関）を
// 素直に実測できる。ペア/独立という比較対象の構成は仕様どおり（1001..1050 vs 1051..1100）。
// ---------------------------------------------------------------------------

function tier0SurvivalTicksFor(content: SimContent, seeds: number[]): number[] {
  const result = runBattery({
    seeds,
    botFactory: () => new IdleBot(),
    content,
    config: { maxDurationSec: MAX_DURATION_SEC },
  });
  return result.telemetries.map(t => t.survivalTicks);
}

function populationVariance(values: number[]): number {
  const n = values.length;
  if (n === 0) return 0;
  const m = values.reduce((acc, v) => acc + v, 0) / n;
  return values.reduce((acc, v) => acc + (v - m) * (v - m), 0) / n;
}

describe('M6a E2E - CRN の分散縮小', () => {
  it(
    'goblin.speed +20% の効果測定（Tier0/idle 生存 tick、シード単位）: ' +
      '同一シード（ペア、1001..1050）の分散 < 独立シード（1001..1050 vs 1051..1100）の分散 × 0.5',
    () => {
      const allSeeds = loadSeedSet('m6-balance-v1');
      const seedsA = allSeeds.slice(0, 50); // 1001..1050
      const seedsB = allSeeds.slice(50, 100); // 1051..1100
      expect(seedsA.length).toBe(50);
      expect(seedsB.length).toBe(50);

      const candidateContent = applyParamChange(DEFAULT_CONTENT, 'enemyDefs.goblin.speed', 1.6 * 1.2);

      const baselineA = tier0SurvivalTicksFor(DEFAULT_CONTENT, seedsA);
      const candidateA = tier0SurvivalTicksFor(candidateContent, seedsA); // ペア（CRN、同一シード）
      const candidateB = tier0SurvivalTicksFor(candidateContent, seedsB); // 独立シード

      const pairedDiffs = baselineA.map((b, i) => candidateA[i]! - b);
      const independentDiffs = baselineA.map((b, i) => candidateB[i]! - b);

      const varPaired = populationVariance(pairedDiffs);
      const varIndependent = populationVariance(independentDiffs);

      console.log(
        `[M6a CRN] varPaired=${varPaired} varIndependent=${varIndependent} ` +
          `ratio=${(varPaired / varIndependent).toFixed(4)}`,
      );
      console.log(`[M6a CRN] pairedDiffs=${JSON.stringify(pairedDiffs)}`);
      console.log(`[M6a CRN] independentDiffs=${JSON.stringify(independentDiffs)}`);

      expect(varIndependent).toBeGreaterThan(0); // 退化した比較でないことを保証
      expect(varPaired).toBeGreaterThan(0); // ペア側も退化していない（全 0 差ではない）
      expect(varPaired).toBeLessThan(varIndependent * 0.5);
    },
    60_000,
  );
});

// ---------------------------------------------------------------------------
// 検証者追加（M6a 敵対的検証）: E2E 改善 -> 採用（実 content）。§14 M6 の後半の本丸。
//
// 実装エージェントの xpValue 仮説は不発（D_div は forced 行列に効かず、gDiff は
// 楽すぎ側へ悪化）だったが、gDiffSurvival の逸脱は「楽すぎ（over）」なので、
// 中盤以降の湧き圧力を上げる変更が gDiff を改善するはず — 検証者が CLI 実測で探索した:
//   wave3 interval 12->8: gDiff 平均 +0.030 だが CI が δ_min を割り切れず 10 バッチで
//   保守的破棄（逐次検定の「曖昧なら破棄」が正しく作動した実例として記録に残す）。
//   wave3 interval 12->6: 2 バッチで ciLow=0.0214 >= δ_min=0.02、ガードレール全合格、
//   ホールドアウト合格（gDiff 0.640 -> 0.929）で accept。
// 決定論によりこの結果はシード集合固定で再現可能なので回帰テストとして焼き込む。
// 注意: accept は判定であり content への永続化ではない（M6b の仕事）。
// ---------------------------------------------------------------------------

describe('M6a 検証者追加 - E2E 改善 -> 採用（実 content、§14 M6 後半）', () => {
  it(
    'waveRules.wave3.spawnIntervalTicks 12 -> 6（中盤以降の湧き圧力 x2）: ' +
      'gDiff 優越（ciLow >= 0.02）+ dDiv 非劣性 + ガードレール合格 + ホールドアウト合格 -> accept',
    () => {
      const candidate = applyParamChange(DEFAULT_CONTENT, 'waveRules.wave3.spawnIntervalTicks', 6);
      const record = runExperiment({
        baseline: DEFAULT_CONTENT,
        candidate,
        paramChanges: [{ path: 'waveRules.wave3.spawnIntervalTicks', from: 12, to: 6 }],
        hypothesis:
          'S(t) is over-corridor (too easy); doubling wave3 spawn pressure pulls it toward the corridor',
        seedSetId: 'm6-balance-v1',
        holdoutSeedSetId: 'm6-holdout-v1',
      });

      console.log(
        `[M6a accept-E2E] decision=${record.decision} reason=${record.reason} batchesUsed=${record.batchesUsed} ` +
          `gDiff(base=${record.baselineMetrics.gDiffMean},cand=${record.candidateMetrics.gDiffMean}) ` +
          `holdout=${JSON.stringify(record.holdout)}`,
      );

      expect(record.decision).toBe('accept');
      expect(record.reason).toContain('superiority');
      // gDiff 側の優越で通る（dDiv 側ではない）
      expect(record.reason).toContain('gDiff');
      // 逐次検定が早期打ち切りで確定している（バッチ上限まで行かない）
      expect(record.batchesUsed).toBeLessThan(10);
      // gDiff は実際に改善している
      expect(record.candidateMetrics.gDiffMean).toBeGreaterThan(record.baselineMetrics.gDiffMean);
      // ガードレール: Tier1 中央値は意図レンジ内のまま
      expect(record.candidateMetrics.tier1MedianTicks).toBeGreaterThanOrEqual(1800);
      expect(record.candidateMetrics.tier1MedianTicks).toBeLessThanOrEqual(3600);
      // ホールドアウト（§10.8）まで通っている
      expect(record.holdout).not.toBeNull();
      expect(record.holdout!.passed).toBe(true);
      expect(record.holdout!.gDiffCandidate).toBeGreaterThan(record.holdout!.gDiffBaseline);
    },
    300_000,
  );
});

// ---------------------------------------------------------------------------
// 検証者追加（M6a 敵対的検証）: CRN ペアシードの牙。
// design.md §10.1 は「候補の評価はベースラインと同一シード集合で」を土台と定めるが、
// runExperiment 内部で候補側のシードをずらす破壊注入（blockSeeds.map(s => s+1)）が
// 既存 36 テスト全緑のまま通ることを確認したため追加した。
// baseline === candidate の自己実験では、ペアリングが正しい限り両側の全ブロックが
// 同一シードで走り、summaries がビット一致・全ブロック差分が厳密に 0 になる。
// ペアリングが壊れると候補側は別シードで走り、メトリクスが一致しなくなる。
// seedSetId には 50 シード（=1 バッチ）の m6-holdout-v1 を使い実行時間を抑える
// （1 バッチで no-promise reject が確定するので逐次ループも 1 周で済む）。
// ---------------------------------------------------------------------------

describe('M6a 検証者追加 - CRN ペアシードの牙（自己実験のビット一致）', () => {
  it(
    'baseline === candidate の自己実験: baselineMetrics と candidateMetrics がビット一致し、' +
      '全ブロック差分 0 -> no-promise reject（ペアリング破壊で赤になる）',
    () => {
      const record = runExperiment({
        baseline: DEFAULT_CONTENT,
        candidate: DEFAULT_CONTENT,
        paramChanges: [],
        hypothesis: 'CRN pairing self-check (verifier fang)',
        seedSetId: 'm6-holdout-v1',
        holdoutSeedSetId: 'm6-holdout-v1',
      });

      // ペアリングが正しければ両側は同一シード・同一 content -> 完全一致
      expect(record.candidateMetrics).toEqual(record.baselineMetrics);
      // 差分は厳密に 0 -> 優越性なし -> no-promise reject（accept 側に転ばないこと）
      expect(record.decision).toBe('reject');
      expect(record.reason).toContain('no-promise');
      expect(record.holdout).toBeNull();
    },
    180_000,
  );
});

// ---------------------------------------------------------------------------
// smoke: evaluateBlock/evaluateGuardrails の統合（実 content、1 ブロックのみ）。
// ---------------------------------------------------------------------------

describe('M6a smoke - evaluateBlock/evaluateGuardrails 統合（実 content）', () => {
  it('baseline vs baseline（自己比較）は全ガードレール合格', () => {
    const seeds = [1001, 1002, 1003, 1004, 1005];
    const baselineBlock = evaluateBlock(DEFAULT_CONTENT, seeds, MAX_DURATION_SEC);
    const candidateBlock = evaluateBlock(DEFAULT_CONTENT, seeds, MAX_DURATION_SEC);

    const guardrails = evaluateGuardrails({
      candidateCrashes: candidateBlock.crashes,
      candidateTier1SurvivalTicks: candidateBlock.tier1SurvivalTicks,
      candidateTier0SurvivalTicks: candidateBlock.tier0SurvivalTicks,
      baselineFreeChoiceRuns: baselineBlock.freeChoiceRuns,
      candidateFreeChoiceRuns: candidateBlock.freeChoiceRuns,
      baselineMatrixTelemetries: baselineBlock.matrixTelemetries,
      candidateMatrixTelemetries: candidateBlock.matrixTelemetries,
    });

    expect(guardrails.g1CrashFree.pass).toBe(true);
    expect(guardrails.g4AdoptionNonInferior.pass).toBe(true);
    expect(guardrails.g5DominanceNonInferior.pass).toBe(true);
    expect(guardrails.pass).toBe(true);
    // 自己比較なので dDiv/gDiff は完全一致する（決定論）
    expect(candidateBlock.dDiv).toBe(baselineBlock.dDiv);
    expect(candidateBlock.gDiff).toBe(baselineBlock.gDiff);
  }, 30_000);
});

// ---------------------------------------------------------------------------
// evaluateHoldout（§2.4）。runExperiment の accept 経路は今回の実測では到達しなかった
// （xpValue の E2E 参照）ため、ホールドアウト検証そのものは実 content で直接テストする。
// ---------------------------------------------------------------------------

describe('M6a - evaluateHoldout（実 content、m6-holdout-v1）', () => {
  it('自己比較（baseline===candidate）はホールドアウトに合格する（survivalDeltaMean=0, gDiff 差分=0）', () => {
    const result = evaluateHoldout(DEFAULT_CONTENT, DEFAULT_CONTENT, 'm6-holdout-v1');
    expect(result.seedSetId).toBe('m6-holdout-v1');
    expect(result.survivalDeltaMean).toBe(0);
    expect(result.gDiffCandidate).toBe(result.gDiffBaseline);
    expect(result.passed).toBe(true);
    expect(result.reason).toBe('holdout-pass');
  }, 60_000);

  it('破滅的候補（goblin.speed 4.8）はホールドアウトで不合格になる（reason に holdout-fail）', () => {
    const candidate = applyParamChange(DEFAULT_CONTENT, 'enemyDefs.goblin.speed', 4.8);
    const result = evaluateHoldout(DEFAULT_CONTENT, candidate, 'm6-holdout-v1');
    expect(result.passed).toBe(false);
    expect(result.reason).toContain('holdout-fail');
    expect(result.survivalDeltaMean).toBeLessThan(HOLDOUT_MIN_SURVIVAL_DELTA_TICKS);
  }, 60_000);
});
