/**
 * CLI エントリポイント。
 * `pnpm -F @game/harness battery` で実行可能。
 *
 * 既定設定:
 *   - コンテンツ: @game/content の DEFAULT_CONTENT
 *   - seeds: 1..20（--smoke フラグで 1..5 に短縮）
 *   - ボット: Tier 1 greedy-survival
 *
 * stdout に JSON サマリを出力する:
 *   - 各ランの生存時間・キル・endedReason
 *   - 全体の runs/min
 *
 * オプション:
 *   --smoke   ゲート用スモーク（seeds 1..5 のみ）
 */
import { DEFAULT_CONTENT } from '@game/content';
import { GreedySurvivalBot } from '@game/bots';
import { runBattery } from './run.js';

const isSmoke = process.argv.includes('--smoke');
const seedCount = isSmoke ? 5 : 20;
const seeds = Array.from({ length: seedCount }, (_, i) => i + 1);

const result = runBattery({
  seeds,
  botFactory: () => new GreedySurvivalBot(),
  content: DEFAULT_CONTENT,
  config: { maxDurationSec: 60 },
});

const summary = {
  runsPerMinute: Math.round(result.runsPerMinute * 10) / 10,
  wallTimeMs: Math.round(result.wallTimeMs),
  totalRuns: result.telemetries.length,
  runs: result.telemetries.map(t => ({
    seed: t.seed,
    survivalTimeSec: Math.round(t.survivalTimeSec * 10) / 10,
    survivalTicks: t.survivalTicks,
    kills: t.kills,
    endedReason: t.endedReason,
    playerHpRemaining: Math.round(t.playerHpRemaining * 10) / 10,
  })),
};

process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
