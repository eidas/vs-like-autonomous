/**
 * M7 受け入れテスト — M7-kickoff-prompt.md §3、design.md §14 M7 行が本丸。
 *
 * ボットアンサンブルガード（design.md §10.8）: 逐次検定 accept ＋ ホールドアウト合格の
 * 後に第三の関門として Tier2（KiterBot）でも非劣性であることを確認する。
 * 重い実測テスト（runExperiment/evaluateEnsemble は実 content でバッテリーを回す）なので
 * タイムアウトを緩めている。m6a.test.ts と同じ流儀（判定式・しきい値は凍結定数そのものを
 * 使い、テスト専用の緩い値は作らない。実測どおりの結果をそのままアサートする）。
 */

import { describe, it, expect } from 'vitest';
import type { SimContent } from '@game/sim-core';
import { BASE_CONTENT } from '@game/content';
import {
  applyParamChange,
  runExperiment,
  evaluateEnsemble,
  ENSEMBLE_MIN_SURVIVAL_DELTA_TICKS,
  ENSEMBLE_MIN_GDIFF_DELTA,
  EXPERIMENT_BOT_VERSION,
} from '../src/index.js';
import type { EnsembleResult } from '../src/index.js';

// ---------------------------------------------------------------------------
// §3 本丸（機構テスト）: stub 注入で「accept + holdout 合格 -> ensemble-hold で reject」。
// wave3 interval 12->6 は M6a で accept + holdout 合格まで実証済み（m6a.test.ts）。
// ここでは同じ実 content 実験を、evaluateEnsembleFn に「Tier2 悪化」を返す stub を
// 注入して実行し、判定ロジック（runExperiment 側の配線）を検証する。
// ---------------------------------------------------------------------------

function wave3ExperimentOpts() {
  const candidate = applyParamChange(BASE_CONTENT, 'waveRules.wave3.spawnIntervalTicks', 6);
  return {
    baseline: BASE_CONTENT,
    candidate,
    paramChanges: [{ path: 'waveRules.wave3.spawnIntervalTicks', from: 12, to: 6 }],
    hypothesis:
      'S(t) is over-corridor (too easy); doubling wave3 spawn pressure pulls it toward the corridor',
    seedSetId: 'm6-balance-v1',
    holdoutSeedSetId: 'm6-holdout-v1',
  };
}

describe('M7 §3 本丸 - stub 注入: accept + holdout 合格の後に ensemble-hold で reject', () => {
  it(
    'evaluateEnsembleFn が Tier2 悪化（passed=false）を返す stub のとき、' +
      '逐次検定は accept・ホールドアウトも合格した上で、最終 decision は reject・' +
      'reason は "ensemble-hold: " で始まり、record.ensemble.passed===false になる',
    () => {
      const failingEnsembleStub = (
        _baseline: SimContent,
        _candidate: SimContent,
        seedSetId: string,
      ): EnsembleResult => ({
        seedSetId,
        passed: false,
        tier2SurvivalDeltaMean: -9999,
        tier2GDiffBaseline: 0.5,
        tier2GDiffCandidate: 0.1,
        reason: 'ensemble-hold: stub-injected Tier2 regression (verifier fang)',
      });

      const record = runExperiment({
        ...wave3ExperimentOpts(),
        evaluateEnsembleFn: failingEnsembleStub,
      });

      console.log(
        `[M7 stub] decision=${record.decision} reason=${record.reason} ` +
          `holdout=${JSON.stringify(record.holdout)} ensemble=${JSON.stringify(record.ensemble)}`,
      );

      // 逐次検定 accept + ホールドアウト合格まで到達したことの証拠
      // （そうでなければ evaluateEnsembleFn は runExperiment 内部で一度も呼ばれない）。
      expect(record.holdout).not.toBeNull();
      expect(record.holdout!.passed).toBe(true);

      // 第三の関門で保留される
      expect(record.decision).toBe('reject');
      expect(record.reason.startsWith('ensemble-hold: ')).toBe(true);
      expect(record.ensemble).not.toBeNull();
      expect(record.ensemble!.passed).toBe(false);
    },
    300_000,
  );
});

// ---------------------------------------------------------------------------
// §3: 実 content の実測（stub なし）。本物の evaluateEnsemble を通す
// （判定ロジックと評価ロジックを別々に破壊注入できることの担保）。
// 観測された decision をそのままアサートする（緩めない）。
// ---------------------------------------------------------------------------

describe('M7 §3 - wave3 実験の実測（stub なし、本物の evaluateEnsemble）', () => {
  it(
    'wave3 interval 12->6 を本物の evaluateEnsemble を通して実行: ' +
      'Tier2（KiterBot）でも非劣性 -> ensemble.passed=true -> 最終 decision も accept のまま',
    () => {
      const record = runExperiment(wave3ExperimentOpts());

      console.log(
        `[M7 real] decision=${record.decision} reason=${record.reason} ` +
          `ensemble=${JSON.stringify(record.ensemble)}`,
      );

      // 実測どおりの結果をそのままアサートする。
      expect(record.decision).toBe('accept');
      expect(record.reason).toContain('superiority');
      expect(record.holdout).not.toBeNull();
      expect(record.holdout!.passed).toBe(true);

      expect(record.ensemble).not.toBeNull();
      expect(record.ensemble!.seedSetId).toBe('m7-ensemble-v1');
      expect(record.ensemble!.passed).toBe(true);
      // Tier2 側でも実際に非劣性の実測値であることを確認（生データそのまま）。
      expect(record.ensemble!.tier2SurvivalDeltaMean).toBeGreaterThanOrEqual(
        ENSEMBLE_MIN_SURVIVAL_DELTA_TICKS,
      );
      expect(record.ensemble!.tier2GDiffCandidate).toBeGreaterThanOrEqual(
        record.ensemble!.tier2GDiffBaseline + ENSEMBLE_MIN_GDIFF_DELTA,
      );

      // 測定エポック記録（M7-kickoff-prompt.md §2。実験ログの botVersion のみ更新され、
      // score_history 用の @game/bots BOT_VERSION はエポックを切らないため不変）。
      expect(record.botVersion).toBe(EXPERIMENT_BOT_VERSION);
      expect(record.botVersion).toBe('tier1-potential-field-v2+tier2-kiter-v1');
    },
    300_000,
  );
});

// ---------------------------------------------------------------------------
// §3: 自己比較（CRN の牙）。baseline===candidate なら delta=0・passed=true。
// ---------------------------------------------------------------------------

describe('M7 §3 - evaluateEnsemble 自己比較（CRN ペアシードの牙）', () => {
  it('evaluateEnsemble(BASE_CONTENT, BASE_CONTENT) は passed=true・delta=0（ビット一致）', () => {
    const result = evaluateEnsemble(BASE_CONTENT, BASE_CONTENT, 'm7-ensemble-v1');
    expect(result.seedSetId).toBe('m7-ensemble-v1');
    expect(result.passed).toBe(true);
    expect(result.tier2SurvivalDeltaMean).toBe(0);
    expect(result.tier2GDiffCandidate).toBe(result.tier2GDiffBaseline);
    expect(result.reason).toBe('ensemble-pass');
  }, 60_000);
});

// ---------------------------------------------------------------------------
// §3: 破滅的候補（goblin.speed 4.8、M4b/M6a と同じ前例）。
// evaluateEnsemble 単体で passed=false になる。
// ---------------------------------------------------------------------------

describe('M7 §3 - evaluateEnsemble 破滅的候補（goblin.speed x3）', () => {
  it('goblin.speed 1.6 -> 4.8 の破滅的候補は evaluateEnsemble 単体で不合格になる', () => {
    const candidate = applyParamChange(BASE_CONTENT, 'enemyDefs.goblin.speed', 4.8);
    const result = evaluateEnsemble(BASE_CONTENT, candidate, 'm7-ensemble-v1');

    console.log(`[M7 catastrophic] ${JSON.stringify(result)}`);

    expect(result.passed).toBe(false);
    expect(result.reason.startsWith('ensemble-hold: ')).toBe(true);
    expect(result.tier2SurvivalDeltaMean).toBeLessThan(ENSEMBLE_MIN_SURVIVAL_DELTA_TICKS);
  }, 60_000);

  it('同じ破滅的候補を runExperiment に通すと G2 ガードレール違反で 1 バッチ目に reject され、' +
      'ensemble には到達しない（record.ensemble===null）', () => {
    const candidate = applyParamChange(BASE_CONTENT, 'enemyDefs.goblin.speed', 4.8);
    const record = runExperiment({
      baseline: BASE_CONTENT,
      candidate,
      paramChanges: [{ path: 'enemyDefs.goblin.speed', from: 1.6, to: 4.8 }],
      hypothesis: 'catastrophic speed increase should be rejected before reaching the ensemble gate',
      seedSetId: 'm6-balance-v1',
      holdoutSeedSetId: 'm6-holdout-v1',
    });

    expect(record.decision).toBe('reject');
    expect(record.reason).toContain('guardrail-violation');
    expect(record.holdout).toBeNull();
    expect(record.ensemble).toBeNull();
  }, 180_000);
});

// ---------------------------------------------------------------------------
// §3: 決定論（evaluateEnsemble を同一入力で 2 回 -> 深い等価）。
// ---------------------------------------------------------------------------

describe('M7 §3 - evaluateEnsemble の決定論', () => {
  it('同一 baseline/candidate/seedSetId を 2 回評価しても深い等価', () => {
    const candidate = applyParamChange(BASE_CONTENT, 'enemyDefs.goblin.speed', 4.8);
    const r1 = evaluateEnsemble(BASE_CONTENT, candidate, 'm7-ensemble-v1');
    const r2 = evaluateEnsemble(BASE_CONTENT, candidate, 'm7-ensemble-v1');
    expect(r2).toEqual(r1);
  }, 60_000);
});
