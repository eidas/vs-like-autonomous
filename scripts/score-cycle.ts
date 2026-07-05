/**
 * スコアサイクルスクリプト — M3
 *
 * 使い方:
 *   pnpm run score              # 採点 + 履歴追記 + 退行チェック
 *   pnpm run score -- --dry-run # 採点のみ（履歴追記・git 操作なし）
 *   pnpm run score -- --rollback # 採点 + 追記 + 退行時に git revert HEAD
 *
 * 注: 壁時計（Date.now / performance.now）はタイムスタンプと速度計測のみ使用。
 */

import { execSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { DEFAULT_CONTENT } from '@game/content';
import { IdleBot, GreedySurvivalBot, BOT_VERSION } from '@game/bots';
import { runBattery } from '@game/harness';
import { scoreRubric, RUBRIC_VERSION } from '@game/eval';
import type { RubricScore } from '@game/eval';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const SEED_SET_ID = 'm3-battery-v1';
const MAX_DURATION_SEC = 60;
const REGRESSION_THRESHOLD = 0.01;

interface HistoryEntry {
  timestamp: string;
  commit: string;
  rubricVersion: number;
  seedSetId: string;
  components: Record<string, number>;
  total: number;
  /** ボット識別子（測定エポックの記録、M5-kickoff-prompt.md §5）。既存エントリには無い。 */
  botVersion?: string;
}

function loadSeedSet(): number[] {
  const seedSetsPath = join(ROOT, 'state', 'seed_sets.json');
  const raw = JSON.parse(readFileSync(seedSetsPath, 'utf-8')) as Record<
    string,
    { seeds: number[] }
  >;
  const entry = raw[SEED_SET_ID];
  if (!entry) throw new Error(`Seed set "${SEED_SET_ID}" not found in seed_sets.json`);
  return entry.seeds;
}

function loadHistory(): HistoryEntry[] {
  const historyPath = join(ROOT, 'state', 'score_history.json');
  try {
    return JSON.parse(readFileSync(historyPath, 'utf-8')) as HistoryEntry[];
  } catch {
    return [];
  }
}

function saveHistory(history: HistoryEntry[]): void {
  const historyPath = join(ROOT, 'state', 'score_history.json');
  writeFileSync(historyPath, JSON.stringify(history, null, 2) + '\n', 'utf-8');
}

function getCommitHash(): string {
  try {
    return execSync('git rev-parse HEAD', { cwd: ROOT }).toString().trim();
  } catch {
    return 'unknown';
  }
}

function findPreviousEntry(
  history: HistoryEntry[],
  rubricVersion: number,
  seedSetId: string,
): HistoryEntry | undefined {
  // 直前エントリ（同一 rubricVersion + seedSetId）を後ろから探す
  for (let i = history.length - 1; i >= 0; i--) {
    const e = history[i]!;
    if (e.rubricVersion === rubricVersion && e.seedSetId === seedSetId) {
      return e;
    }
  }
  return undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const rollback = args.includes('--rollback') && !dryRun;

  const seeds = loadSeedSet();
  const config = { maxDurationSec: MAX_DURATION_SEC };

  console.log(`[score-cycle] seedSet=${SEED_SET_ID} seeds=${seeds.length} dryRun=${dryRun}`);

  // Tier 0 バッテリー
  const t0Start = performance.now();
  const tier0Result = runBattery({
    seeds,
    botFactory: () => new IdleBot(),
    content: DEFAULT_CONTENT,
    config,
  });

  // Tier 1 バッテリー
  const tier1Result = runBattery({
    seeds,
    botFactory: () => new GreedySurvivalBot(),
    content: DEFAULT_CONTENT,
    config,
  });
  const totalWallMs = performance.now() - t0Start;

  // runsPerMinute は全ラン（tier0 + tier1）の合算
  const totalRuns = seeds.length * 2;
  const runsPerMinute = totalWallMs > 0 ? (totalRuns / totalWallMs) * 60_000 : 0;

  // ルーブリック採点
  const score: RubricScore = scoreRubric({
    tier0Runs: tier0Result.telemetries,
    tier1Runs: tier1Result.telemetries,
    runsPerMinute,
    maxDurationSec: MAX_DURATION_SEC,
  });

  console.log('[score-cycle] result:');
  console.log(JSON.stringify({ ...score.components, total: score.total }, null, 2));
  console.log(`[score-cycle] runsPerMinute=${runsPerMinute.toFixed(1)}`);

  if (dryRun) {
    console.log('[score-cycle] --dry-run: 履歴に追記しません');
    process.exit(0);
  }

  // 履歴追記
  const history = loadHistory();
  const newEntry: HistoryEntry = {
    timestamp: new Date().toISOString(),
    commit: getCommitHash(),
    rubricVersion: RUBRIC_VERSION,
    seedSetId: SEED_SET_ID,
    components: score.components as unknown as Record<string, number>,
    total: score.total,
    botVersion: BOT_VERSION,
  };

  // 直前エントリと比較（退行チェック）
  const prev = findPreviousEntry(history, RUBRIC_VERSION, SEED_SET_ID);
  const decline = prev !== undefined ? prev.total - score.total : 0;

  history.push(newEntry);
  saveHistory(history);

  if (prev !== undefined) {
    console.log(`[score-cycle] 前回 total=${prev.total.toFixed(4)} 今回 total=${score.total.toFixed(4)} 差分=${(-decline).toFixed(4)}`);
  }

  if (decline > REGRESSION_THRESHOLD) {
    process.stderr.write(
      `[score-cycle] ❌ スコア退行検出: ${prev!.total.toFixed(4)} → ${score.total.toFixed(4)} (低下 ${decline.toFixed(4)} > ${REGRESSION_THRESHOLD})\n`,
    );

    if (rollback) {
      console.log('[score-cycle] --rollback: git revert --no-edit HEAD を実行します');
      try {
        execSync('git revert --no-edit HEAD', { cwd: ROOT, stdio: 'inherit' });
      } catch (err) {
        process.stderr.write(`[score-cycle] git revert 失敗: ${String(err)}\n`);
      }
    }

    process.exit(1);
  }

  console.log('[score-cycle] ✅ 退行なし。完了');
  process.exit(0);
}

main().catch(err => {
  process.stderr.write(`[score-cycle] 致命的エラー: ${String(err)}\n`);
  process.exit(1);
});
