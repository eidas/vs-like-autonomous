/**
 * ペア比較と逐次判定 — M6a-kickoff-prompt.md §2.2（design.md §10.3 の具体化）。
 * 純関数。判定式・しきい値は凍結。
 */

import { mean } from '@game/eval';
import {
  Z95,
  DELTA_MIN_DDIV,
  DELTA_MIN_GDIFF,
  EPS_DDIV,
  EPS_GDIFF,
  MAX_BATCHES,
} from './constants.js';
import type { GuardrailReport } from './guardrails.js';
import { failingGuardrails } from './guardrails.js';

export interface CiStat {
  mean: number;
  se: number;
  ciLow: number;
  ciHigh: number;
  n: number;
}

export interface PairedComparison {
  /** 候補 − ベースライン（ブロック毎）。 */
  blockDiffs: { dDiv: number[]; gDiff: number[] };
  /** d̄・SE・CI95（z=1.96）。 */
  targets: { dDiv: CiStat; gDiff: CiStat };
  guardrails: GuardrailReport;
}

export type Decision = 'accept' | 'reject' | 'continue';

/**
 * ブロック毎の差分列から CiStat（d̄・SE・CI95）を計算する。
 * n=0 -> 全 0。n=1 -> 分散未定義のため SE=0（CI は点推定に潰れる。呼び出し側は
 * n=1 バッチではガードレール等の他条件で判断することになる）。
 */
export function ciStat(diffs: number[]): CiStat {
  const n = diffs.length;
  if (n === 0) return { mean: 0, se: 0, ciLow: 0, ciHigh: 0, n: 0 };

  const m = mean(diffs);
  if (n === 1) return { mean: m, se: 0, ciLow: m, ciHigh: m, n };

  const sampleVariance = diffs.reduce((acc, d) => acc + (d - m) * (d - m), 0) / (n - 1);
  const sd = Math.sqrt(sampleVariance);
  const se = sd / Math.sqrt(n);

  return { mean: m, se, ciLow: m - Z95 * se, ciHigh: m + Z95 * se, n };
}

export function pairedComparison(
  blockDiffs: { dDiv: number[]; gDiff: number[] },
  guardrails: GuardrailReport,
): PairedComparison {
  return {
    blockDiffs,
    targets: { dDiv: ciStat(blockDiffs.dDiv), gDiff: ciStat(blockDiffs.gDiff) },
    guardrails,
  };
}

/**
 * 採用/破棄/継続の逐次判定（design.md §10.3、M6a-kickoff-prompt.md §2.2 凍結判定式）。
 *
 * 採用（全条件 AND）:
 *   1. dDiv.ciLow >= δ_min(dDiv) または gDiff.ciLow >= δ_min(gDiff)（優越性）
 *   2. もう一方のターゲットが非劣性（ciHigh > −ε）
 *   3. 全ガードレール合格
 * 破棄（いずれか）:
 *   1. ガードレール不合格
 *   2. 両ターゲットとも見込みなし（ciHigh < δ_min の両方）
 *   3. バッチ上限到達で採用条件未達（曖昧なら破棄）
 * それ以外は continue。
 */
export function decideExperiment(
  cmp: PairedComparison,
  batchIndex: number,
): { decision: Decision; reason: string } {
  const { dDiv, gDiff } = cmp.targets;
  const guardrailsPass = cmp.guardrails.pass;

  if (!guardrailsPass) {
    const failing = failingGuardrails(cmp.guardrails).join(', ');
    return { decision: 'reject', reason: `guardrail-violation: ${failing}` };
  }

  const dDivSuperior = dDiv.ciLow >= DELTA_MIN_DDIV;
  const gDiffSuperior = gDiff.ciLow >= DELTA_MIN_GDIFF;
  const dDivNonInferior = dDiv.ciHigh > -EPS_DDIV;
  const gDiffNonInferior = gDiff.ciHigh > -EPS_GDIFF;

  // 優越性を示したターゲット側の非劣性は自動的に満たされる（ciHigh >= ciLow >= δ_min > -ε）。
  // よってこの AND は「もう一方が非劣性」という仕様の条件と等価。
  if ((dDivSuperior || gDiffSuperior) && dDivNonInferior && gDiffNonInferior) {
    return {
      decision: 'accept',
      reason: `superiority: dDiv(ciLow=${dDiv.ciLow.toFixed(4)},superior=${dDivSuperior}) gDiff(ciLow=${gDiff.ciLow.toFixed(4)},superior=${gDiffSuperior}); guardrails pass`,
    };
  }

  const bothHopeless = dDiv.ciHigh < DELTA_MIN_DDIV && gDiff.ciHigh < DELTA_MIN_GDIFF;
  if (bothHopeless) {
    return {
      decision: 'reject',
      reason: `no-promise: dDiv.ciHigh=${dDiv.ciHigh.toFixed(4)} < ${DELTA_MIN_DDIV} かつ gDiff.ciHigh=${gDiff.ciHigh.toFixed(4)} < ${DELTA_MIN_GDIFF}`,
    };
  }

  if (batchIndex >= MAX_BATCHES) {
    return {
      decision: 'reject',
      reason: `batch-budget-exhausted: batchIndex=${batchIndex} >= ${MAX_BATCHES}, ambiguous -> 保守的破棄`,
    };
  }

  return { decision: 'continue', reason: 'ambiguous: continue to next batch' };
}
