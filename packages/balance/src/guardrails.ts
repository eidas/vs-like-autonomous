/**
 * ガードレール G1〜G5（凍結。M6a-kickoff-prompt.md §2.3）。
 * 累積の全ラン/全ブロックで評価する。純関数。
 */

import type { RunTelemetry } from '@game/sim-core';
import { detectAdoptionDominance, detectDominance, median } from '@game/eval';
import type { BuildPerformance } from '@game/eval';
import {
  MAX_TICKS,
  GUARDRAIL_TIER1_SURVIVAL_MIN_TICKS,
  GUARDRAIL_TIER1_SURVIVAL_MAX_TICKS,
  GUARDRAIL_TIER0_SURVIVAL_MIN_TICKS,
  GUARDRAIL_TIER0_SURVIVAL_MAX_TICKS,
  GUARDRAIL_ADOPTION_SHARE_TOLERANCE,
  GUARDRAIL_DOMINANCE_Z_TOLERANCE,
} from './constants.js';
import type { BlockMatrixEntry } from './metrics.js';

export interface GuardrailCheck {
  pass: boolean;
  /** デバッグ用の実測値。 */
  detail: Record<string, number>;
}

export interface GuardrailReport {
  g1CrashFree: GuardrailCheck;
  g2Tier1Range: GuardrailCheck;
  g3Tier0Range: GuardrailCheck;
  g4AdoptionNonInferior: GuardrailCheck;
  g5DominanceNonInferior: GuardrailCheck;
  pass: boolean;
}

/** guardrail 不合格の名前一覧（decideExperiment の reason 生成用）。 */
export function failingGuardrails(report: GuardrailReport): string[] {
  const names: string[] = [];
  if (!report.g1CrashFree.pass) names.push('G1(crash-free)');
  if (!report.g2Tier1Range.pass) names.push('G2(tier1-range)');
  if (!report.g3Tier0Range.pass) names.push('G3(tier0-range)');
  if (!report.g4AdoptionNonInferior.pass) names.push('G4(adoption-non-inferior)');
  if (!report.g5DominanceNonInferior.pass) names.push('G5(dominance-non-inferior)');
  return names;
}

/**
 * 累積の buildId 毎テレメトリを束ねて BuildPerformance[] を組み立てる（T_min は MAX_TICKS 基準）。
 * hypotheses.ts（M6b）からも再利用するため export する（ロジック変更なし、可視性のみ変更）。
 */
export function toBuildPerformances(matrixEntries: BlockMatrixEntry[]): BuildPerformance[] {
  const byId = new Map<string, RunTelemetry[]>();
  for (const entry of matrixEntries) {
    const existing = byId.get(entry.buildId);
    if (existing) {
      existing.push(...entry.telemetries);
    } else {
      byId.set(entry.buildId, [...entry.telemetries]);
    }
  }

  const tMin = 0.5 * MAX_TICKS;
  // Map の挿入順は最初の出現順（ブロック→ビルド行列の走査順）。安定した順序で返す。
  return Array.from(byId.entries()).map(([buildId, telemetries]) => {
    const ticks = telemetries.map(t => t.survivalTicks);
    return {
      buildId,
      survivalTicks: ticks,
      reachedTmin: ticks.filter(t => t >= tMin).length,
      totalRuns: ticks.length,
    };
  });
}

function maxAbsZ(zScores: Record<string, number>): number {
  let max = 0;
  for (const key of Object.keys(zScores).sort()) {
    const z = Math.abs(zScores[key]!);
    if (z > max) max = z;
  }
  return max;
}

function maxShare(shares: Record<string, number>): number {
  let max = 0;
  for (const key of Object.keys(shares).sort()) {
    const s = shares[key]!;
    if (s > max) max = s;
  }
  return max;
}

export interface GuardrailInput {
  candidateCrashes: number;
  candidateTier1SurvivalTicks: number[];
  candidateTier0SurvivalTicks: number[];
  baselineFreeChoiceRuns: RunTelemetry[];
  candidateFreeChoiceRuns: RunTelemetry[];
  baselineMatrixTelemetries: BlockMatrixEntry[];
  candidateMatrixTelemetries: BlockMatrixEntry[];
}

/**
 * G1〜G5 を累積データで評価する（M6a-kickoff-prompt.md §2.3 の表どおり）。
 */
export function evaluateGuardrails(input: GuardrailInput): GuardrailReport {
  const g1CrashFree: GuardrailCheck = {
    pass: input.candidateCrashes === 0,
    detail: { crashes: input.candidateCrashes },
  };

  const tier1Median = median(input.candidateTier1SurvivalTicks);
  const g2Tier1Range: GuardrailCheck = {
    pass:
      tier1Median >= GUARDRAIL_TIER1_SURVIVAL_MIN_TICKS &&
      tier1Median <= GUARDRAIL_TIER1_SURVIVAL_MAX_TICKS,
    detail: { tier1Median },
  };

  const tier0Median = median(input.candidateTier0SurvivalTicks);
  const g3Tier0Range: GuardrailCheck = {
    pass:
      tier0Median >= GUARDRAIL_TIER0_SURVIVAL_MIN_TICKS &&
      tier0Median <= GUARDRAIL_TIER0_SURVIVAL_MAX_TICKS,
    detail: { tier0Median },
  };

  const baselineAdoption = detectAdoptionDominance(input.baselineFreeChoiceRuns);
  const candidateAdoption = detectAdoptionDominance(input.candidateFreeChoiceRuns);
  const baselineMaxShare = maxShare(baselineAdoption.shares);
  const candidateMaxShare = maxShare(candidateAdoption.shares);
  const g4AdoptionNonInferior: GuardrailCheck = {
    pass: candidateMaxShare <= baselineMaxShare + GUARDRAIL_ADOPTION_SHARE_TOLERANCE,
    detail: { baselineMaxShare, candidateMaxShare },
  };

  const baselineDominance = detectDominance(toBuildPerformances(input.baselineMatrixTelemetries));
  const candidateDominance = detectDominance(toBuildPerformances(input.candidateMatrixTelemetries));
  const baselineMaxAbsZ = maxAbsZ(baselineDominance.zScores);
  const candidateMaxAbsZ = maxAbsZ(candidateDominance.zScores);
  const g5DominanceNonInferior: GuardrailCheck = {
    pass: candidateMaxAbsZ <= baselineMaxAbsZ + GUARDRAIL_DOMINANCE_Z_TOLERANCE,
    detail: { baselineMaxAbsZ, candidateMaxAbsZ },
  };

  const pass =
    g1CrashFree.pass &&
    g2Tier1Range.pass &&
    g3Tier0Range.pass &&
    g4AdoptionNonInferior.pass &&
    g5DominanceNonInferior.pass;

  return { g1CrashFree, g2Tier1Range, g3Tier0Range, g4AdoptionNonInferior, g5DominanceNonInferior, pass };
}
