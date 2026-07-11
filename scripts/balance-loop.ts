/**
 * 自動バランスループ CLI — M6b-kickoff-prompt.md §3.3。
 *
 *   pnpm run balance-loop -- [--cycles 1] [--dry-run]
 *
 * 1 サイクル = 測定 → 仮説提案 → 感度解析 → 実験（M6a runExperiment）→
 * 採用なら永続化（packages/content/src/balance-overrides.json）→ 単調性ゲート（§10.7）。
 * --dry-run は判定まで実行するが、overrides / experiment_log への書き込みは行わない。
 *
 * 壁時計（new Date）は runCycle 内部でのみ使用する（ログ書き込み時 timestamp。
 * M6b-kickoff-prompt.md 厳守事項の例外）。このファイル自体は引数解釈と出力のみ。
 */

import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { runCycle } from '@game/balance';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const SEED_SET_ID = 'm6-balance-v1';
const HOLDOUT_SEED_SET_ID = 'm6-holdout-v1';
const SENSITIVITY_SEED_SET_ID = 'm6-sensitivity-v1';

const OVERRIDES_PATH = join(ROOT, 'packages', 'content', 'src', 'balance-overrides.json');
const EXPERIMENT_LOG_PATH = join(ROOT, 'state', 'experiment_log.json');

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return undefined;
  return process.argv[idx + 1];
}

function main(): void {
  const dryRun = process.argv.includes('--dry-run');
  const cyclesArg = argValue('--cycles');
  const cycles = cyclesArg !== undefined ? Number(cyclesArg) : 1;

  if (!Number.isInteger(cycles) || cycles < 1) {
    process.stderr.write(`[balance-loop] --cycles は正の整数で指定してください: "${cyclesArg}"\n`);
    process.exit(1);
    return;
  }

  console.log(
    `[balance-loop] cycles=${cycles} dryRun=${dryRun} overridesPath=${OVERRIDES_PATH} ` +
      `experimentLogPath=${EXPERIMENT_LOG_PATH}`,
  );

  for (let i = 0; i < cycles; i++) {
    const result = runCycle({
      overridesPath: OVERRIDES_PATH,
      experimentLogPath: EXPERIMENT_LOG_PATH,
      seedSetId: SEED_SET_ID,
      holdoutSeedSetId: HOLDOUT_SEED_SET_ID,
      sensitivitySeedSetId: SENSITIVITY_SEED_SET_ID,
      dryRun,
    });

    console.log(`[balance-loop] --- iteration ${i + 1}/${cycles} (cycle=${result.cycle}) ---`);
    console.log(JSON.stringify(result, null, 2));
    console.log(
      `[balance-loop] hypothesis=${result.hypothesis?.rule ?? 'null'} persisted=${result.persisted} ` +
        `decision=${result.record?.decision ?? 'n/a'} reason=${result.reason}`,
    );
  }

  if (dryRun) {
    console.log('[balance-loop] --dry-run: overrides / experiment_log には一切書き込んでいません');
  }

  process.exit(0);
}

main();
