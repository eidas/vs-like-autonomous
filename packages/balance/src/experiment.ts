/**
 * 実験ランナー — M6a-kickoff-prompt.md §2.7。
 * 純関数（壁時計・乱数を使わない。timestamp は CLI 層が上書きする前提で ''）。
 */

import type { SimContent } from '@game/sim-core';
import { hashTelemetry } from '@game/sim-core';
import { KiterBot, GreedyDpsPolicy } from '@game/bots';
import { runBattery } from '@game/harness';
import { GDIFF_M_VERSION, difficultyFitSurvival, mean, median } from '@game/eval';
import {
  MAX_DURATION_SEC,
  BIN_SEC,
  BLOCK_SIZE,
  BLOCKS_PER_BATCH,
  MAX_BATCHES,
  HOLDOUT_MIN_SURVIVAL_DELTA_TICKS,
  HOLDOUT_MIN_GDIFF_DELTA,
  ENSEMBLE_SEED_SET_ID,
  ENSEMBLE_MIN_SURVIVAL_DELTA_TICKS,
  ENSEMBLE_MIN_GDIFF_DELTA,
  EXPERIMENT_BOT_VERSION,
} from './constants.js';
import { evaluateBlock } from './metrics.js';
import type { BlockMetrics } from './metrics.js';
import { evaluateGuardrails } from './guardrails.js';
import { pairedComparison, decideExperiment } from './compare.js';
import type { Decision } from './compare.js';
import { loadSeedSet, chunkSeeds } from './seed-sets.js';
import type { ExperimentRecord, ParamChange, HoldoutResult, EnsembleResult } from './types.js';

export interface RunExperimentOpts {
  baseline: SimContent;
  candidate: SimContent;
  paramChanges: ParamChange[];
  hypothesis: string;
  seedSetId: string;
  holdoutSeedSetId: string;
  /**
   * 逸脱点ではなく仕様どおりの注入口（M7-kickoff-prompt.md §2「driver の
   * computeRubricTotalFn と同じ流儀」）。未指定なら実測版 evaluateEnsemble を使う。
   */
  evaluateEnsembleFn?: typeof evaluateEnsemble;
}

function summarizeBlocks(blocks: BlockMetrics[]): Record<string, number> {
  return {
    dDivMean: mean(blocks.map(b => b.dDiv)),
    gDiffMean: mean(blocks.map(b => b.gDiff)),
    tier1MedianTicks: median(blocks.flatMap(b => b.tier1SurvivalTicks)),
    tier0MedianTicks: median(blocks.flatMap(b => b.tier0SurvivalTicks)),
    crashes: blocks.reduce((acc, b) => acc + b.crashes, 0),
    blocksUsed: blocks.length,
    seedsUsed: blocks.length * BLOCK_SIZE,
  };
}

/**
 * 採用直前の最終関門（design.md §10.8、M6a-kickoff-prompt.md §2.4）。
 * ホールドアウトシードで両 content を 1 回だけ評価し、学習に使わない。
 */
export function evaluateHoldout(
  baseline: SimContent,
  candidate: SimContent,
  holdoutSeedSetId: string,
): HoldoutResult {
  const seeds = loadSeedSet(holdoutSeedSetId);
  const baselineMetrics = evaluateBlock(baseline, seeds, MAX_DURATION_SEC);
  const candidateMetrics = evaluateBlock(candidate, seeds, MAX_DURATION_SEC);

  const n = Math.min(
    baselineMetrics.tier1SurvivalTicks.length,
    candidateMetrics.tier1SurvivalTicks.length,
  );
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += candidateMetrics.tier1SurvivalTicks[i]! - baselineMetrics.tier1SurvivalTicks[i]!;
  }
  const survivalDeltaMean = n > 0 ? sum / n : 0;

  const survivalOk = survivalDeltaMean >= HOLDOUT_MIN_SURVIVAL_DELTA_TICKS;
  const gDiffOk = candidateMetrics.gDiff >= baselineMetrics.gDiff + HOLDOUT_MIN_GDIFF_DELTA;
  const passed = survivalOk && gDiffOk;

  const reason = passed
    ? 'holdout-pass'
    : `holdout-fail: survivalDeltaMean=${survivalDeltaMean.toFixed(1)} (min ${HOLDOUT_MIN_SURVIVAL_DELTA_TICKS}), gDiffCandidate=${candidateMetrics.gDiff.toFixed(4)} vs floor=${(baselineMetrics.gDiff + HOLDOUT_MIN_GDIFF_DELTA).toFixed(4)}`;

  return {
    seedSetId: holdoutSeedSetId,
    passed,
    survivalDeltaMean,
    gDiffBaseline: baselineMetrics.gDiff,
    gDiffCandidate: candidateMetrics.gDiff,
    reason,
  };
}

/**
 * Tier2（KiterBot ＋ GreedyDpsPolicy）の生存 tick 列と gDiff を測る内部ヘルパー。
 * evaluateBlock と同じ流儀（純関数・添字昇順・壁時計は runBattery 内部のみ）。
 */
function evaluateTier2(content: SimContent, seeds: number[]): { survivalTicks: number[]; gDiff: number } {
  const result = runBattery({
    seeds,
    botFactory: () => new KiterBot(),
    content,
    config: { maxDurationSec: MAX_DURATION_SEC },
    upgradePolicy: new GreedyDpsPolicy(),
  });
  const gDiff = difficultyFitSurvival(result.telemetries, BIN_SEC, MAX_DURATION_SEC).gDiff;
  return { survivalTicks: result.telemetries.map(t => t.survivalTicks), gDiff };
}

/**
 * ボットアンサンブルガード（design.md §10.8、M7-kickoff-prompt.md §2）。
 * 逐次検定 accept ＋ ホールドアウト合格の後、第三の関門として Tier2（KiterBot）でも
 * 非劣性であることを確認する。ホールドアウトと対称な構造（CRN ペアシード・
 * 生存差平均 + gDiff の非劣性判定）だが、Tier1 のホールドアウトシードとは
 * 独立の m7-ensemble-v1 を使う（§2 のバッテリー構成）。
 */
export function evaluateEnsemble(
  baseline: SimContent,
  candidate: SimContent,
  seedSetId: string,
): EnsembleResult {
  const seeds = loadSeedSet(seedSetId);
  const baselineTier2 = evaluateTier2(baseline, seeds);
  const candidateTier2 = evaluateTier2(candidate, seeds);

  const n = Math.min(baselineTier2.survivalTicks.length, candidateTier2.survivalTicks.length);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += candidateTier2.survivalTicks[i]! - baselineTier2.survivalTicks[i]!;
  }
  const tier2SurvivalDeltaMean = n > 0 ? sum / n : 0;

  const survivalOk = tier2SurvivalDeltaMean >= ENSEMBLE_MIN_SURVIVAL_DELTA_TICKS;
  const gDiffOk = candidateTier2.gDiff >= baselineTier2.gDiff + ENSEMBLE_MIN_GDIFF_DELTA;
  const passed = survivalOk && gDiffOk;

  const reason = passed
    ? 'ensemble-pass'
    : `ensemble-hold: tier2SurvivalDeltaMean=${tier2SurvivalDeltaMean.toFixed(1)} (min ${ENSEMBLE_MIN_SURVIVAL_DELTA_TICKS}), tier2GDiffCandidate=${candidateTier2.gDiff.toFixed(4)} vs floor=${(baselineTier2.gDiff + ENSEMBLE_MIN_GDIFF_DELTA).toFixed(4)}`;

  return {
    seedSetId,
    passed,
    tier2SurvivalDeltaMean,
    tier2GDiffBaseline: baselineTier2.gDiff,
    tier2GDiffCandidate: candidateTier2.gDiff,
    reason,
  };
}

/**
 * ベースライン vs 候補を CRN ペアシードで走らせ、ブロック化ペア差分の CI で
 * 採用/破棄を逐次判定する（design.md §10.1〜§10.4）。
 *
 * 決定論: 同一入力（baseline/candidate content・seedSetId）で 2 回呼んでも
 * timestamp（常に ''）を除きビット一致する。
 */
export function runExperiment(opts: RunExperimentOpts): ExperimentRecord {
  const seeds = loadSeedSet(opts.seedSetId);
  const blocks = chunkSeeds(seeds, BLOCK_SIZE);
  const maxBlocksToProcess = Math.min(blocks.length, MAX_BATCHES * BLOCKS_PER_BATCH);

  const baselineBlocksAcc: BlockMetrics[] = [];
  const candidateBlocksAcc: BlockMetrics[] = [];
  const dDivDiffs: number[] = [];
  const gDiffDiffs: number[] = [];

  let decision: Decision = 'continue';
  let reason = 'no-batches-processed';
  let batchesUsed = 0;

  for (let blockIdx = 0; blockIdx < maxBlocksToProcess; blockIdx++) {
    const blockSeeds = blocks[blockIdx]!;
    const baselineBlock = evaluateBlock(opts.baseline, blockSeeds, MAX_DURATION_SEC);
    const candidateBlock = evaluateBlock(opts.candidate, blockSeeds, MAX_DURATION_SEC);

    baselineBlocksAcc.push(baselineBlock);
    candidateBlocksAcc.push(candidateBlock);
    dDivDiffs.push(candidateBlock.dDiv - baselineBlock.dDiv);
    gDiffDiffs.push(candidateBlock.gDiff - baselineBlock.gDiff);

    const processedBlocks = blockIdx + 1;
    if (processedBlocks % BLOCKS_PER_BATCH !== 0) continue;

    batchesUsed = processedBlocks / BLOCKS_PER_BATCH;

    const guardrails = evaluateGuardrails({
      candidateCrashes: candidateBlocksAcc.reduce((acc, b) => acc + b.crashes, 0),
      candidateTier1SurvivalTicks: candidateBlocksAcc.flatMap(b => b.tier1SurvivalTicks),
      candidateTier0SurvivalTicks: candidateBlocksAcc.flatMap(b => b.tier0SurvivalTicks),
      baselineFreeChoiceRuns: baselineBlocksAcc.flatMap(b => b.freeChoiceRuns),
      candidateFreeChoiceRuns: candidateBlocksAcc.flatMap(b => b.freeChoiceRuns),
      baselineMatrixTelemetries: baselineBlocksAcc.flatMap(b => b.matrixTelemetries),
      candidateMatrixTelemetries: candidateBlocksAcc.flatMap(b => b.matrixTelemetries),
    });

    const cmp = pairedComparison({ dDiv: [...dDivDiffs], gDiff: [...gDiffDiffs] }, guardrails);
    const result = decideExperiment(cmp, batchesUsed);
    decision = result.decision;
    reason = result.reason;

    if (decision !== 'continue') break;
  }

  if (decision === 'continue') {
    // seedSetId のシード数が MAX_BATCHES×BLOCKS_PER_BATCH に届かず、判定式が
    // 一度も終端判定（accept/reject）を出せなかった。凍結された判定式を偽装しないため、
    // 「曖昧なら破棄」の精神を継いで保守的に破棄する。
    decision = 'reject';
    reason = `seed-set-exhausted: only ${maxBlocksToProcess} block(s) available (need ${MAX_BATCHES * BLOCKS_PER_BATCH}) before reaching a decision`;
  }

  let finalDecision: 'accept' | 'reject' | 'rollback' = decision === 'accept' ? 'accept' : 'reject';
  let finalReason = reason;
  let holdout: HoldoutResult | null = null;
  let ensemble: EnsembleResult | null = null;

  if (finalDecision === 'accept') {
    holdout = evaluateHoldout(opts.baseline, opts.candidate, opts.holdoutSeedSetId);
    if (!holdout.passed) {
      finalDecision = 'reject';
      finalReason = holdout.reason;
    }
  }

  if (finalDecision === 'accept') {
    // 第三の関門: 逐次検定 accept ＋ ホールドアウト合格の後にのみ実行する
    // ボットアンサンブルガード（design.md §10.8、M7-kickoff-prompt.md §2）。
    const ensembleFn = opts.evaluateEnsembleFn ?? evaluateEnsemble;
    ensemble = ensembleFn(opts.baseline, opts.candidate, ENSEMBLE_SEED_SET_ID);
    if (!ensemble.passed) {
      finalDecision = 'reject';
      finalReason = ensemble.reason;
    }
  }

  const experimentId = hashTelemetry({
    hypothesis: opts.hypothesis,
    paramChanges: opts.paramChanges,
    seedSetId: opts.seedSetId,
    holdoutSeedSetId: opts.holdoutSeedSetId,
  });

  return {
    experimentId,
    timestamp: '',
    hypothesis: opts.hypothesis,
    paramChanges: opts.paramChanges,
    seedSetId: opts.seedSetId,
    holdoutSeedSetId: opts.holdoutSeedSetId,
    baselineMetrics: summarizeBlocks(baselineBlocksAcc),
    candidateMetrics: summarizeBlocks(candidateBlocksAcc),
    decision: finalDecision,
    reason: finalReason,
    batchesUsed,
    holdout,
    ensemble,
    botVersion: EXPERIMENT_BOT_VERSION,
    gdiffVersion: GDIFF_M_VERSION,
  };
}
