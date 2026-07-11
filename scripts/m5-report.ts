/**
 * M5 レポートスクリプト — 多様性スコア D_div・難易度適合 G_diff の実測
 * （design.md §9.2・§9.3、M5-kickoff-prompt.md §4）。
 *
 *   pnpm run m5-report
 *
 * M5 ではルーブリックに組み込まない（採点・履歴には影響せず、stdout に JSON を出すだけ）。
 * 実測値が低くても content・bots・しきい値をいじって「改善」しない。報告するだけ。
 *
 * 内容:
 *   1. ビルド行列（4 武器ビルド × m3-battery-v1 の先頭 12 シード × 60 秒、Tier1 ボット）
 *      → 挙動署名 → D_div。
 *   2. greedy-dps 自由選択 50 ラン（seeds 1..50・60 秒、Tier1 ボット）→ difficultyFit（binSec=5）。
 *   3. Tier0（idle）の difficultyFit も同条件で出す（回廊中心は同じ 0.5 でよい）。
 *
 * 壁時計は使用しない（runBattery/runBuildMatrix 内の計測のみ）。
 */

import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { DEFAULT_CONTENT } from '@game/content';
import { IdleBot, GreedySurvivalBot, GreedyDpsPolicy } from '@game/bots';
import type { Bot, UpgradePolicy } from '@game/bots';
import { runBuildMatrix, runBattery } from '@game/harness';
import {
  computeSignature,
  diversityScore,
  difficultyFit,
  difficultyFitSurvival,
  GDIFF_M_VERSION,
  median,
} from '@game/eval';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const SEED_SET_ID = 'm3-battery-v1';
const MAX_DURATION_SEC = 60;
const DT_SEC = 1 / 60;
const MAX_TICKS = Math.floor(MAX_DURATION_SEC / DT_SEC);
const BIN_SEC = 5;

function loadSeedSet(id: string): number[] {
  const seedSetsPath = join(ROOT, 'state', 'seed_sets.json');
  const raw = JSON.parse(readFileSync(seedSetsPath, 'utf-8')) as Record<
    string,
    { seeds: number[] }
  >;
  const entry = raw[id];
  if (!entry) throw new Error(`Seed set "${id}" not found in seed_sets.json`);
  return entry.seeds;
}

// ---------------------------------------------------------------------------
// 1. 多様性スコア D_div — ビルド行列
// ---------------------------------------------------------------------------

function buildDiversitySection() {
  const seeds = loadSeedSet(SEED_SET_ID).slice(0, 12);
  const targetBuilds = DEFAULT_CONTENT.weapons.map(w => [w.id]);

  const matrix = runBuildMatrix({
    targetBuilds,
    seeds,
    content: DEFAULT_CONTENT,
    config: { maxDurationSec: MAX_DURATION_SEC },
    botFactory: () => new GreedySurvivalBot(),
  });

  const builds = matrix.map(entry => {
    const signature = computeSignature(entry.buildId, entry.telemetries);
    const ticks = entry.telemetries.map(t => t.survivalTicks);
    const medianSurvivalTicks = median(ticks);
    const weight = MAX_TICKS > 0 ? medianSurvivalTicks / MAX_TICKS : 0;
    return { buildId: entry.buildId, signature, weight, medianSurvivalTicks };
  });

  const { Q, dDiv, pairwise } = diversityScore(
    builds.map(b => ({ signature: b.signature, weight: b.weight })),
  );

  return {
    seedSetId: SEED_SET_ID,
    seedsUsed: seeds,
    maxDurationSec: MAX_DURATION_SEC,
    builds: builds.map(b => ({
      buildId: b.buildId,
      weight: b.weight,
      medianSurvivalTicks: b.medianSurvivalTicks,
      signature: b.signature,
    })),
    Q,
    dDiv,
    pairwise,
  };
}

// ---------------------------------------------------------------------------
// 2/3. 難易度適合 G_diff — Tier1 自由選択 / Tier0
// ---------------------------------------------------------------------------

function difficultySection(
  tierLabel: string,
  botFactory: () => Bot,
  upgradePolicy?: UpgradePolicy,
) {
  const seeds = Array.from({ length: 50 }, (_, i) => i + 1);
  const result = runBattery({
    seeds,
    botFactory,
    content: DEFAULT_CONTENT,
    config: { maxDurationSec: MAX_DURATION_SEC },
    upgradePolicy,
  });
  const fit = difficultyFit(result.telemetries, BIN_SEC);
  // M6a-kickoff-prompt.md §1: 生存曲線ベースの G_diff を additive に追加（既存フィールドは残す）。
  const fitSurvival = difficultyFitSurvival(result.telemetries, BIN_SEC, MAX_DURATION_SEC);

  return {
    tier: tierLabel,
    seedsUsed: seeds.length,
    maxDurationSec: MAX_DURATION_SEC,
    binSec: BIN_SEC,
    ...fit,
    gDiffSurvival: {
      mVersion: GDIFF_M_VERSION,
      ...fitSurvival,
    },
  };
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function main(): void {
  const diversity = buildDiversitySection();
  const tier1FreeChoice = difficultySection(
    'tier1-greedy-survival-greedy-dps-free-choice',
    () => new GreedySurvivalBot(),
    new GreedyDpsPolicy(),
  );
  const tier0Idle = difficultySection('tier0-idle', () => new IdleBot());

  const report = {
    diversity,
    difficulty: {
      tier1FreeChoice,
      tier0Idle,
    },
  };

  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

main();
