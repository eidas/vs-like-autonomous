/**
 * 仮説生成 — M6b-kickoff-prompt.md §3.1（design.md §10.10 仮説駆動）。
 *
 * 決定的ルールベース（乱数禁止）。measureHealth は 1 バッチ分の evaluateBlock を実行し、
 * gDiffFit（全ビン付き DifficultyFitResult）・adoption（選択肢空間の支配）・
 * dominance（生存力の支配、forced-build 行列）・dDiv を集約する。
 * proposeHypotheses は R1〜R5（凍結・優先順位固定）を上から評価し、クールダウン中の
 * path はスキップして次のルールへ進む。全ルール不発なら空配列。
 */

import type { SimContent, WaveRule } from '@game/sim-core';
import { CORRIDOR_HALF_WIDTH, detectAdoptionDominance, detectDominance } from '@game/eval';
import type { AdoptionReport, DominanceReport, DifficultyFitResult } from '@game/eval';
import { difficultyFitSurvival } from '@game/eval';
import { evaluateBlock } from './metrics.js';
import { toBuildPerformances } from './guardrails.js';
import { cooldownViolation } from './params.js';
import type { ExperimentRecord } from './types.js';
import { MAX_DURATION_SEC, BIN_SEC } from './constants.js';

export interface HealthReport {
  /** difficultyFitSurvival（Tier1 自由選択、累積）。R1/R2 は m と回廊のビン別逸脱を見る。 */
  gDiffFit: DifficultyFitResult;
  /** 自由選択ランから（選択肢空間の支配、design.md §10.5 タイプ2）。 */
  adoption: AdoptionReport;
  /** ビルド行列から（生存力の支配、design.md §10.5 タイプ1）。 */
  dominance: DominanceReport;
  dDiv: number;
}

export type HypothesisRule =
  | 'R5-dominant-nerf'
  | 'R3-adoption-nerf'
  | 'R4-dead-buff'
  | 'R1-too-easy'
  | 'R2-too-hard';

export interface Hypothesis {
  rule: HypothesisRule;
  path: string;
  direction: 'up' | 'down';
  targetMetric: 'gDiff' | 'dDiv';
  /** 人間可読の仮説文（実験ログに載る）。 */
  hypothesis: string;
}

/**
 * 1 コンテンツ × 1 シードブロックのヘルス測定（design.md §10.2 の「健全度」計測）。
 * evaluateBlock を 1 回だけ実行し、そこから得た freeChoiceRuns/matrixTelemetries を
 * 使い回して gDiffFit・adoption・dominance・dDiv を組み立てる（シミュレーションの
 * 重複実行を避ける。gDiff の再計算自体は telemetry からの純粋な後処理なので安価）。
 */
export function measureHealth(content: SimContent, seeds: number[]): HealthReport {
  const block = evaluateBlock(content, seeds, MAX_DURATION_SEC);
  const gDiffFit = difficultyFitSurvival(block.freeChoiceRuns, BIN_SEC, MAX_DURATION_SEC);
  const adoption = detectAdoptionDominance(block.freeChoiceRuns);
  const dominance = detectDominance(toBuildPerformances(block.matrixTelemetries));

  return { gDiffFit, adoption, dominance, dDiv: block.dDiv };
}

// ---------------------------------------------------------------------------
// R1/R2: gDiff コリドー逸脱（over/under）→ wave の spawnIntervalTicks
// ---------------------------------------------------------------------------

/**
 * difficultyFitSurvival の回廊中心曲線 center_k = 1.0 − 0.4·(t_k/maxDurationSec) のミラー。
 * @game/eval の difficulty.ts では非 export の内部定数なのでここで複製する
 * （値が変われば追随が必要。CORRIDOR_HALF_WIDTH 自体は @game/eval からそのまま輸入する）。
 */
function survivalCorridorCenterAt(tkEnd: number, maxDurationSec: number): number {
  if (maxDurationSec <= 0) return 1.0;
  return 1.0 - 0.4 * (tkEnd / maxDurationSec);
}

interface OverUnderTotals {
  overTotal: number;
  underTotal: number;
  perBinOver: number[];
  perBinUnder: number[];
}

function overUnderTotals(m: number[], binSec: number, maxDurationSec: number): OverUnderTotals {
  let overTotal = 0;
  let underTotal = 0;
  const perBinOver: number[] = [];
  const perBinUnder: number[] = [];

  for (let k = 0; k < m.length; k++) {
    const tkEnd = (k + 1) * binSec;
    const center = survivalCorridorCenterAt(tkEnd, maxDurationSec);
    const upper = center + CORRIDOR_HALF_WIDTH;
    const lower = center - CORRIDOR_HALF_WIDTH;
    const mk = m[k]!;
    const over = Math.max(0, mk - upper);
    const under = Math.max(0, lower - mk);
    perBinOver.push(over);
    perBinUnder.push(under);
    overTotal += over;
    underTotal += under;
  }

  return { overTotal, underTotal, perBinOver, perBinUnder };
}

function waveForBin(k: number, binSec: number, waveRules: WaveRule[]): WaveRule | null {
  const tkEnd = (k + 1) * binSec;
  return waveRules.find(w => tkEnd >= w.fromSec && tkEnd < w.toSec) ?? null;
}

/**
 * per-bin 逸脱の最大値を達成するビン（同値タイなら複数）を wave にマップし、
 * 最多得票の wave を返す（同数なら waveRules の並び順＝fromSec 昇順で先頭。決定的）。
 */
function pickExtremeBinWave(perBin: number[], binSec: number, waveRules: WaveRule[]): WaveRule | null {
  const maxVal = Math.max(0, ...perBin);
  if (maxVal <= 0) return null;

  const counts = new Map<string, number>();
  for (let k = 0; k < perBin.length; k++) {
    if (perBin[k] !== maxVal) continue;
    const w = waveForBin(k, binSec, waveRules);
    if (!w) continue;
    counts.set(w.id, (counts.get(w.id) ?? 0) + 1);
  }
  if (counts.size === 0) return null;

  let best: WaveRule | null = null;
  let bestCount = -1;
  for (const w of waveRules) {
    const c = counts.get(w.id) ?? 0;
    if (c > bestCount) {
      bestCount = c;
      best = w;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// R3: 選択肢空間の支配（adoption）→ 主要武器の baseDamage down
// ---------------------------------------------------------------------------

/** normalizeBuild 済みビルド文字列（例 "power|wand"）から辞書順最初の武器 id を返す（決定的）。 */
function firstWeaponId(normalizedBuildId: string, content: SimContent): string | null {
  const weaponIds = new Set(content.weapons.map(w => w.id));
  const ids = normalizedBuildId.split('|').filter(Boolean);
  for (const id of ids) {
    if (weaponIds.has(id)) return id;
  }
  return null;
}

// ---------------------------------------------------------------------------
// ルール本体（凍結の優先順位: R5 > R3 > R4 > R1 > R2）
// ---------------------------------------------------------------------------

function ruleR5(health: HealthReport, log: ExperimentRecord[]): Hypothesis | null {
  const candidates = [...health.dominance.dominant].sort(
    (a, b) => b.z - a.z || a.buildId.localeCompare(b.buildId),
  );
  for (const c of candidates) {
    const path = `weapons.${c.buildId}.baseDamage`;
    if (cooldownViolation(log, path)) continue;
    return {
      rule: 'R5-dominant-nerf',
      path,
      direction: 'down',
      targetMetric: 'dDiv',
      hypothesis:
        `Build "${c.buildId}" dominates forced-survival (robust z=${c.z.toFixed(2)} > 3); ` +
        `nerf ${path} to restore diversity`,
    };
  }
  return null;
}

function ruleR3(health: HealthReport, log: ExperimentRecord[], content: SimContent): Hypothesis | null {
  const candidates = [...health.adoption.dominant].sort();
  for (const buildKey of candidates) {
    const weaponId = firstWeaponId(buildKey, content);
    if (!weaponId) continue;
    const path = `weapons.${weaponId}.baseDamage`;
    if (cooldownViolation(log, path)) continue;
    const share = health.adoption.shares[buildKey] ?? 0;
    return {
      rule: 'R3-adoption-nerf',
      path,
      direction: 'down',
      targetMetric: 'dDiv',
      hypothesis:
        `Build "${buildKey}" captures ${(share * 100).toFixed(1)}% free-choice adoption share (> 60%); ` +
        `nerf primary weapon ${path}`,
    };
  }
  return null;
}

function ruleR4(health: HealthReport, log: ExperimentRecord[]): Hypothesis | null {
  const candidates = [...health.dominance.dead].sort(
    (a, b) => a.z - b.z || a.buildId.localeCompare(b.buildId),
  );
  for (const c of candidates) {
    const path = `weapons.${c.buildId}.baseDamage`;
    if (cooldownViolation(log, path)) continue;
    return {
      rule: 'R4-dead-buff',
      path,
      direction: 'up',
      targetMetric: 'dDiv',
      hypothesis: `Build "${c.buildId}" is dead-weight (robust z=${c.z.toFixed(2)}); buff ${path}`,
    };
  }
  return null;
}

function ruleR1(health: HealthReport, log: ExperimentRecord[], content: SimContent): Hypothesis | null {
  const { overTotal, underTotal, perBinOver } = overUnderTotals(
    health.gDiffFit.m,
    BIN_SEC,
    MAX_DURATION_SEC,
  );
  if (!(overTotal > 0 && overTotal > underTotal)) return null;
  const wave = pickExtremeBinWave(perBinOver, BIN_SEC, content.waveRules);
  if (!wave) return null;
  const path = `waveRules.${wave.id}.spawnIntervalTicks`;
  if (cooldownViolation(log, path)) return null;
  return {
    rule: 'R1-too-easy',
    path,
    direction: 'down',
    targetMetric: 'gDiff',
    hypothesis:
      `gDiff corridor deviation is over-dominant (overTotal=${overTotal.toFixed(4)} > ` +
      `underTotal=${underTotal.toFixed(4)}, too easy); tighten ${wave.id} by lowering spawnIntervalTicks`,
  };
}

function ruleR2(health: HealthReport, log: ExperimentRecord[], content: SimContent): Hypothesis | null {
  const { overTotal, underTotal, perBinUnder } = overUnderTotals(
    health.gDiffFit.m,
    BIN_SEC,
    MAX_DURATION_SEC,
  );
  if (!(underTotal > 0 && underTotal > overTotal)) return null;
  const wave = pickExtremeBinWave(perBinUnder, BIN_SEC, content.waveRules);
  if (!wave) return null;
  const path = `waveRules.${wave.id}.spawnIntervalTicks`;
  if (cooldownViolation(log, path)) return null;
  return {
    rule: 'R2-too-hard',
    path,
    direction: 'up',
    targetMetric: 'gDiff',
    hypothesis:
      `gDiff corridor deviation is under-dominant (underTotal=${underTotal.toFixed(4)} > ` +
      `overTotal=${overTotal.toFixed(4)}, too hard); relax ${wave.id} by raising spawnIntervalTicks`,
  };
}

/**
 * R1〜R5（凍結・優先順位固定: R5 > R3 > R4 > R1 > R2）を上から評価する。
 * クールダウン中の path はそのルールでは不発として扱い、次のルールへ進む。
 * 決定的（同一入力を 2 回呼んでも同一配列）。全ルール不発なら空配列。
 *
 * signature は M6b-kickoff-prompt.md §3.1 のスケッチに content 引数を追加している
 * （逸脱点として報告。R3 は normalizeBuild 済み文字列から「武器 id」を判別するため、
 * R1/R2 は waveRules を列挙するため、content が不可欠 — HealthReport は生 content を
 * 保持しないため、proposeHypotheses 単独では解決できない）。
 */
export function proposeHypotheses(
  health: HealthReport,
  log: ExperimentRecord[],
  content: SimContent,
): Hypothesis[] {
  const results: Hypothesis[] = [];

  const r5 = ruleR5(health, log);
  if (r5) results.push(r5);

  const r3 = ruleR3(health, log, content);
  if (r3) results.push(r3);

  const r4 = ruleR4(health, log);
  if (r4) results.push(r4);

  const r1 = ruleR1(health, log, content);
  if (r1) results.push(r1);

  const r2 = ruleR2(health, log, content);
  if (r2) results.push(r2);

  return results;
}
