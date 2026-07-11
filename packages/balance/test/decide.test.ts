/**
 * decideExperiment / ciStat 単体テスト（合成ブロック差分）— M6a-kickoff-prompt.md §4 第1弾。
 * 判定式・凍結値は @game/balance の実物（DELTA_MIN_*・EPS_*・MAX_BATCHES）を参照する。
 */

import { describe, it, expect } from 'vitest';
import {
  ciStat,
  pairedComparison,
  decideExperiment,
  DELTA_MIN_DDIV,
  DELTA_MIN_GDIFF,
  MAX_BATCHES,
} from '../src/index.js';
import type { GuardrailReport, GuardrailCheck } from '../src/index.js';

function passCheck(detail: Record<string, number> = {}): GuardrailCheck {
  return { pass: true, detail };
}
function failCheck(detail: Record<string, number> = {}): GuardrailCheck {
  return { pass: false, detail };
}

function makeGuardrails(overrides: Partial<Record<keyof GuardrailReport, GuardrailCheck>> = {}): GuardrailReport {
  const base: GuardrailReport = {
    g1CrashFree: passCheck(),
    g2Tier1Range: passCheck(),
    g3Tier0Range: passCheck(),
    g4AdoptionNonInferior: passCheck(),
    g5DominanceNonInferior: passCheck(),
    pass: true,
  };
  const merged = { ...base, ...overrides };
  const pass =
    merged.g1CrashFree.pass &&
    merged.g2Tier1Range.pass &&
    merged.g3Tier0Range.pass &&
    merged.g4AdoptionNonInferior.pass &&
    merged.g5DominanceNonInferior.pass;
  return { ...merged, pass };
}

const PASSING_GUARDRAILS = makeGuardrails();

describe('ciStat', () => {
  it('n=0 -> 全 0', () => {
    const stat = ciStat([]);
    expect(stat).toEqual({ mean: 0, se: 0, ciLow: 0, ciHigh: 0, n: 0 });
  });

  it('n=1 -> SE=0、CI は点推定に潰れる', () => {
    const stat = ciStat([0.42]);
    expect(stat.mean).toBe(0.42);
    expect(stat.se).toBe(0);
    expect(stat.ciLow).toBe(0.42);
    expect(stat.ciHigh).toBe(0.42);
  });

  it('分散のある列 -> mean±1.96*SE がちょうど CI になる', () => {
    const diffs = [0.19, 0.2, 0.21, 0.2, 0.19, 0.2, 0.21, 0.2, 0.19, 0.2];
    const stat = ciStat(diffs);
    expect(stat.ciLow).toBeCloseTo(stat.mean - 1.96 * stat.se, 9);
    expect(stat.ciHigh).toBeCloseTo(stat.mean + 1.96 * stat.se, 9);
  });
});

describe('decideExperiment - 明確な改善 -> accept', () => {
  it('dDiv 差 +0.2・SE 小 -> accept（優越性 + 非劣性 + ガードレール合格）', () => {
    const dDiv = [0.19, 0.2, 0.21, 0.2, 0.19, 0.2, 0.21, 0.2, 0.19, 0.2]; // mean≈0.199, ciLow≈0.194
    const gDiff = [0.001, -0.001, 0.0, 0.001, -0.001, 0.0, 0.001, -0.001, 0.0, 0.001]; // ほぼ 0（非劣性）
    const cmp = pairedComparison({ dDiv, gDiff }, PASSING_GUARDRAILS);
    expect(cmp.targets.dDiv.ciLow).toBeGreaterThanOrEqual(DELTA_MIN_DDIV);
    const result = decideExperiment(cmp, 1);
    expect(result.decision).toBe('accept');
  });
});

describe('decideExperiment - ガードレール違反 -> reject（G ごとに 1 ケース）', () => {
  const clearlyImprovingDiffs = {
    dDiv: [0.19, 0.2, 0.21, 0.2, 0.19, 0.2, 0.21, 0.2, 0.19, 0.2],
    gDiff: [0.001, -0.001, 0.0, 0.001, -0.001, 0.0, 0.001, -0.001, 0.0, 0.001],
  };

  it('G1 crash-free 違反 -> reject（改善が明確でもガードレール優先）', () => {
    const guardrails = makeGuardrails({ g1CrashFree: failCheck({ crashes: 3 }) });
    const cmp = pairedComparison(clearlyImprovingDiffs, guardrails);
    const result = decideExperiment(cmp, 1);
    expect(result.decision).toBe('reject');
    expect(result.reason).toContain('G1');
  });

  it('G2 tier1-range 違反 -> reject', () => {
    const guardrails = makeGuardrails({ g2Tier1Range: failCheck({ tier1Median: 200 }) });
    const cmp = pairedComparison(clearlyImprovingDiffs, guardrails);
    const result = decideExperiment(cmp, 1);
    expect(result.decision).toBe('reject');
    expect(result.reason).toContain('G2');
  });

  it('G3 tier0-range 違反 -> reject', () => {
    const guardrails = makeGuardrails({ g3Tier0Range: failCheck({ tier0Median: 5000 }) });
    const cmp = pairedComparison(clearlyImprovingDiffs, guardrails);
    const result = decideExperiment(cmp, 1);
    expect(result.decision).toBe('reject');
    expect(result.reason).toContain('G3');
  });

  it('G4 adoption-non-inferior 違反 -> reject', () => {
    const guardrails = makeGuardrails({
      g4AdoptionNonInferior: failCheck({ baselineMaxShare: 0.5, candidateMaxShare: 0.9 }),
    });
    const cmp = pairedComparison(clearlyImprovingDiffs, guardrails);
    const result = decideExperiment(cmp, 1);
    expect(result.decision).toBe('reject');
    expect(result.reason).toContain('G4');
  });

  it('G5 dominance-non-inferior 違反 -> reject', () => {
    const guardrails = makeGuardrails({
      g5DominanceNonInferior: failCheck({ baselineMaxAbsZ: 1, candidateMaxAbsZ: 5 }),
    });
    const cmp = pairedComparison(clearlyImprovingDiffs, guardrails);
    const result = decideExperiment(cmp, 1);
    expect(result.decision).toBe('reject');
    expect(result.reason).toContain('G5');
  });
});

describe('decideExperiment - 曖昧（差≈0） -> continue、バッチ上限到達 -> reject（保守的破棄）', () => {
  // mean≈0.028, ciLow≈-0.0004（優越でない）, ciHigh≈0.0564（見込みなしでもない）: 純粋にあいまい
  const ambiguousDDiv = [-0.05, 0.0, 0.05, 0.1, 0.02, -0.02, 0.08, 0.01, 0.06, 0.03];
  const smallGDiff = ambiguousDDiv.map(v => v * 0.1); // δ_min(gDiff)=0.02 に対して十分小さく安全

  it('バッチ途中（batchIndex < MAX_BATCHES） -> continue', () => {
    const cmp = pairedComparison({ dDiv: ambiguousDDiv, gDiff: smallGDiff }, PASSING_GUARDRAILS);
    expect(cmp.targets.dDiv.ciLow).toBeLessThan(DELTA_MIN_DDIV);
    expect(cmp.targets.dDiv.ciHigh).toBeGreaterThanOrEqual(DELTA_MIN_DDIV);
    const result = decideExperiment(cmp, 3);
    expect(result.decision).toBe('continue');
  });

  it('バッチ上限到達（batchIndex >= MAX_BATCHES）で同じ曖昧データ -> reject（保守的破棄）', () => {
    const cmp = pairedComparison({ dDiv: ambiguousDDiv, gDiff: smallGDiff }, PASSING_GUARDRAILS);
    const result = decideExperiment(cmp, MAX_BATCHES);
    expect(result.decision).toBe('reject');
    expect(result.reason).toContain('batch-budget-exhausted');
  });

  it('両ターゲットとも見込みなし（ciHigh < δ_min の両方） -> バッチ途中でも reject', () => {
    const hopeless = [0.0, 0.01, -0.01, 0.0, 0.01, -0.01, 0.0, 0.01, 0.0, -0.01];
    const cmp = pairedComparison({ dDiv: hopeless, gDiff: hopeless.map(v => v * 0.1) }, PASSING_GUARDRAILS);
    expect(cmp.targets.dDiv.ciHigh).toBeLessThan(DELTA_MIN_DDIV);
    expect(cmp.targets.gDiff.ciHigh).toBeLessThan(DELTA_MIN_GDIFF);
    const result = decideExperiment(cmp, 1); // batchIndex=1 (< MAX_BATCHES) でも reject
    expect(result.decision).toBe('reject');
    expect(result.reason).toContain('no-promise');
  });
});

describe('decideExperiment - ヒステリシス: 改善が正でも ciLow < δ_min なら accept しない', () => {
  it('dDiv 平均 +0.03（正）だが ciLow≈0.019 < δ_min=0.05 -> accept しない', () => {
    const diffs = [0.02, 0.04, 0.03, 0.02, 0.04, 0.03, 0.02, 0.04, 0.03, 0.03]; // mean=0.03 前後、SE小
    const cmp = pairedComparison({ dDiv: diffs, gDiff: diffs.map(v => v * 0.1) }, PASSING_GUARDRAILS);
    expect(cmp.targets.dDiv.mean).toBeGreaterThan(0); // 改善方向は正
    expect(cmp.targets.dDiv.ciLow).toBeLessThan(DELTA_MIN_DDIV); // だが有意水準に届かない
    const result = decideExperiment(cmp, 1);
    expect(result.decision).not.toBe('accept');
  });
});
