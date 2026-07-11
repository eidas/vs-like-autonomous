/**
 * ループドライバ — M6b-kickoff-prompt.md §3.3（design.md §10.10 仮説駆動山登り 1 サイクル）。
 *
 * 測定 → 提案 → 感度 → 実験（M6a runExperiment）→ 採用なら永続化 → 単調性ゲート（§10.7）。
 * timestamp の壁時計書き込みは「CLI/ドライバのログ書き込み時のみ例外」（M6b-kickoff-prompt.md
 * 厳守事項）としてここで許容する。それ以外は純関数。
 */

import { existsSync, readFileSync, writeFileSync } from 'fs';
import type { SimContent } from '@game/sim-core';
import { BASE_CONTENT, applyOverrides } from '@game/content';
import type { ContentOverride } from '@game/content';
import { IdleBot, GreedySurvivalBot } from '@game/bots';
import { runBattery } from '@game/harness';
import { scoreRubric } from '@game/eval';
import { measureHealth, proposeHypotheses } from './hypotheses.js';
import type { Hypothesis } from './hypotheses.js';
import { estimateSensitivity, proposeStep } from './sensitivity.js';
import { getParamValue, applyParamChange } from './params.js';
import { runExperiment } from './experiment.js';
import { evaluateBlock } from './metrics.js';
import { loadSeedSet } from './seed-sets.js';
import type { ExperimentRecord, ParamChange } from './types.js';
import {
  HEALTH_BATCH_SIZE,
  MAX_DURATION_SEC,
  SENSITIVITY_DDIV_DEFICIT,
  MONOTONICITY_DECLINE_THRESHOLD,
  RUBRIC_SEED_SET_ID,
  RUBRIC_MAX_DURATION_SEC,
} from './constants.js';

// ---------------------------------------------------------------------------
// ファイル I/O ヘルパー（overrides / experiment log）。
// テストは一時パスを渡すこと（M6b-kickoff-prompt.md 厳守事項: 実リポジトリを書き換えない）。
// ---------------------------------------------------------------------------

function loadOverrides(overridesPath: string): ContentOverride[] {
  if (!existsSync(overridesPath)) return [];
  const raw = readFileSync(overridesPath, 'utf-8').trim();
  if (raw === '') return [];
  return JSON.parse(raw) as ContentOverride[];
}

function saveOverrides(overridesPath: string, overrides: ContentOverride[]): void {
  writeFileSync(overridesPath, JSON.stringify(overrides, null, 2) + '\n', 'utf-8');
}

function loadExperimentLogFile(experimentLogPath: string): ExperimentRecord[] {
  if (!existsSync(experimentLogPath)) return [];
  const raw = readFileSync(experimentLogPath, 'utf-8').trim();
  if (raw === '') return [];
  return JSON.parse(raw) as ExperimentRecord[];
}

function appendExperimentLog(experimentLogPath: string, record: ExperimentRecord): void {
  const log = loadExperimentLogFile(experimentLogPath);
  log.push(record);
  writeFileSync(experimentLogPath, JSON.stringify(log, null, 2) + '\n', 'utf-8');
}

/**
 * BASE_CONTENT + overridesPath のオーバーライドから実効 content を毎回組み立てる
 * （content パッケージの静的 DEFAULT_CONTENT は使わない。採用直後の次サイクルに
 * 反映するため、ファイルから都度再構築する。M6b-kickoff-prompt.md §3.3 手順1）。
 */
export function loadEffectiveContent(overridesPath: string): SimContent {
  const overrides = loadOverrides(overridesPath);
  return applyOverrides(BASE_CONTENT, overrides);
}

// ---------------------------------------------------------------------------
// 指標関数（estimateSensitivity に注入する実測版）。
// ---------------------------------------------------------------------------

function gDiffMetric(content: SimContent, seeds: number[]): number {
  return evaluateBlock(content, seeds, MAX_DURATION_SEC).gDiff;
}

function dDivMetric(content: SimContent, seeds: number[]): number {
  return evaluateBlock(content, seeds, MAX_DURATION_SEC).dDiv;
}

function isIntegerParam(path: string): boolean {
  const field = path.split('.').pop() ?? '';
  return field.endsWith('Ticks');
}

/**
 * 単調性ゲート（design.md §10.7）用のルーブリック採点。score-cycle.ts と同一の
 * バッテリー構成（Tier0=IdleBot・Tier1=GreedySurvivalBot、既定 RandomPolicy、m3-battery-v1）。
 */
function computeRubricTotal(content: SimContent, seeds: number[]): number {
  const config = { maxDurationSec: RUBRIC_MAX_DURATION_SEC };
  const t0Start = performance.now();
  const tier0Result = runBattery({ seeds, botFactory: () => new IdleBot(), content, config });
  const tier1Result = runBattery({ seeds, botFactory: () => new GreedySurvivalBot(), content, config });
  const totalWallMs = performance.now() - t0Start;
  const totalRuns = seeds.length * 2;
  const runsPerMinute = totalWallMs > 0 ? (totalRuns / totalWallMs) * 60_000 : 0;

  const score = scoreRubric({
    tier0Runs: tier0Result.telemetries,
    tier1Runs: tier1Result.telemetries,
    runsPerMinute,
    maxDurationSec: RUBRIC_MAX_DURATION_SEC,
  });
  return score.total;
}

// ---------------------------------------------------------------------------
// runCycle
// ---------------------------------------------------------------------------

export interface CycleResult {
  cycle: number;
  hypothesis: Hypothesis | null;
  sensitivity?: { gradient: number };
  proposedChange?: ParamChange;
  record?: ExperimentRecord;
  persisted: boolean;
  rollback?: { before: number; after: number };
  reason: string;
}

export interface RunCycleOpts {
  overridesPath: string;
  experimentLogPath: string;
  seedSetId: string;
  holdoutSeedSetId: string;
  sensitivitySeedSetId: string;
  runExperimentFn?: typeof runExperiment;
  /**
   * 逸脱点（M6b-kickoff-prompt.md には明記なし。CLI の --dry-run が「永続化・ログ追記なしで
   * サイクル内容を出す」ためには判定そのものは実行する必要があり、runCycle が担う以外に
   * 現実的な実装がないため追加した）。true なら測定・提案・実験・単調性ゲートまで実行するが
   * overridesPath・experimentLogPath への書き込みは一切行わない。
   */
  dryRun?: boolean;
  /**
   * 逸脱点（M6b-kickoff-prompt.md には明記なし）。単調性ゲート（§10.7）用の scoreRubric 計測を
   * 注入可能にする（既定は実測の computeRubricTotal）。runExperimentFn と同じ理由（単体テスト用）:
   * §4 の受け入れ基準「rubric が退行する candidate を仕込む」を、実パイプラインが選ぶ hyp.path/
   * newValue に依存せず決定的に再現するには、この差し替え口が必要だった。呼び出し順序は
   * 常に「採用前 content」→「採用後 candidate」の 2 回（本番の computeRubricTotal と同じ）。
   */
  computeRubricTotalFn?: (content: SimContent, seeds: number[]) => number;
}

export function runCycle(opts: RunCycleOpts): CycleResult {
  const priorLog = loadExperimentLogFile(opts.experimentLogPath);
  const cycle = priorLog.length + 1;

  const content = loadEffectiveContent(opts.overridesPath);

  const healthSeeds = loadSeedSet(opts.seedSetId).slice(0, HEALTH_BATCH_SIZE);
  const health = measureHealth(content, healthSeeds);
  const hypotheses = proposeHypotheses(health, priorLog, content);

  if (hypotheses.length === 0) {
    return {
      cycle,
      hypothesis: null,
      persisted: false,
      reason: 'no-hypothesis: all rules inert or cooldown-blocked',
    };
  }

  const attemptedRules: string[] = [];
  let chosen: { hyp: Hypothesis; gradient: number; newValue: number } | null = null;

  for (const hyp of hypotheses) {
    attemptedRules.push(hyp.rule);
    const metric = hyp.targetMetric === 'gDiff' ? gDiffMetric : dDivMetric;
    const sensitivitySeeds = loadSeedSet(opts.sensitivitySeedSetId);
    const integerParam = isIntegerParam(hyp.path);
    const sensitivity = estimateSensitivity({
      content,
      path: hyp.path,
      seeds: sensitivitySeeds,
      metric,
      integerParam,
    });
    const deficit = hyp.targetMetric === 'gDiff' ? 1 - health.gDiffFit.gDiff : SENSITIVITY_DDIV_DEFICIT;
    const currentValue = getParamValue(content, hyp.path);
    const newValue = proposeStep({
      currentValue,
      gradient: sensitivity.gradient,
      deficit,
      integerParam,
    });
    if (newValue === null) continue;
    chosen = { hyp, gradient: sensitivity.gradient, newValue };
    break;
  }

  if (!chosen) {
    return {
      cycle,
      hypothesis: null,
      persisted: false,
      reason: `sensitivity-step-impossible: tried rules=[${attemptedRules.join(',')}], all gradients ~0`,
    };
  }

  const { hyp, gradient, newValue } = chosen;
  const currentValue = getParamValue(content, hyp.path);
  const candidate = applyParamChange(content, hyp.path, newValue);
  const paramChange: ParamChange = { path: hyp.path, from: currentValue, to: newValue };

  const runFn = opts.runExperimentFn ?? runExperiment;
  const record = runFn({
    baseline: content,
    candidate,
    paramChanges: [paramChange],
    hypothesis: hyp.hypothesis,
    seedSetId: opts.seedSetId,
    holdoutSeedSetId: opts.holdoutSeedSetId,
  });
  // CLI/ドライバのログ書き込み時 timestamp のみ壁時計例外（M6b-kickoff-prompt.md 厳守事項）。
  record.timestamp = new Date().toISOString();

  if (record.decision === 'accept') {
    const rubricFn = opts.computeRubricTotalFn ?? computeRubricTotal;
    const rubricSeeds = loadSeedSet(RUBRIC_SEED_SET_ID);
    const beforeTotal = rubricFn(content, rubricSeeds);
    const afterTotal = rubricFn(candidate, rubricSeeds);
    const decline = beforeTotal - afterTotal;

    if (decline > MONOTONICITY_DECLINE_THRESHOLD) {
      const originalReason = record.reason;
      record.decision = 'rollback';
      record.reason =
        `monotonicity-gate: rubric total declined ${decline.toFixed(4)} > ${MONOTONICITY_DECLINE_THRESHOLD} ` +
        `(before=${beforeTotal.toFixed(4)}, after=${afterTotal.toFixed(4)}); original: ${originalReason}`;

      if (!opts.dryRun) {
        appendExperimentLog(opts.experimentLogPath, record);
      }

      return {
        cycle,
        hypothesis: hyp,
        sensitivity: { gradient },
        proposedChange: paramChange,
        record,
        persisted: false,
        rollback: { before: beforeTotal, after: afterTotal },
        reason: record.reason,
      };
    }

    if (!opts.dryRun) {
      const overrides = loadOverrides(opts.overridesPath);
      const newEntry: ContentOverride = {
        path: hyp.path,
        value: newValue,
        experimentId: record.experimentId,
        adoptedAt: new Date().toISOString(),
      };
      saveOverrides(opts.overridesPath, [...overrides, newEntry]);
      appendExperimentLog(opts.experimentLogPath, record);
    }

    return {
      cycle,
      hypothesis: hyp,
      sensitivity: { gradient },
      proposedChange: paramChange,
      record,
      persisted: !opts.dryRun,
      reason: record.reason,
    };
  }

  // reject: 実験ログにのみ残す（永続化はしない）
  if (!opts.dryRun) {
    appendExperimentLog(opts.experimentLogPath, record);
  }

  return {
    cycle,
    hypothesis: hyp,
    sensitivity: { gradient },
    proposedChange: paramChange,
    record,
    persisted: false,
    reason: record.reason,
  };
}
