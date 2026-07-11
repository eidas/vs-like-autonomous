/**
 * バランス実験 CLI — M6a-kickoff-prompt.md §2.7。
 *
 *   pnpm run balance -- --param enemyDefs.goblin.xpValue --to 3 --hypothesis "XP economy too thin"
 *   pnpm run balance -- --param enemyDefs.goblin.xpValue --to 3 --hypothesis "..." --dry-run
 *
 * DEFAULT_CONTENT をベースラインに 1 実験実行 → state/experiment_log.json に追記 → 判定を stdout。
 * --dry-run で追記なし。クールダウン違反時は実験せず exit 1（reason を表示）。
 *
 * 壁時計（new Date）はこの CLI 層でのみ使用する（timestamp の書き込み。§2 厳守事項）。
 * @game/balance の runExperiment 自体は純関数（timestamp は '' を返し、ここで上書きする）。
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { DEFAULT_CONTENT } from '@game/content';
import {
  applyParamChange,
  getParamValue,
  cooldownViolation,
  runExperiment,
  COOLDOWN_CYCLES,
} from '@game/balance';
import type { ExperimentRecord } from '@game/balance';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const SEED_SET_ID = 'm6-balance-v1';
const HOLDOUT_SEED_SET_ID = 'm6-holdout-v1';
const EXPERIMENT_LOG_PATH = join(ROOT, 'state', 'experiment_log.json');

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return undefined;
  return process.argv[idx + 1];
}

function loadLog(): ExperimentRecord[] {
  if (!existsSync(EXPERIMENT_LOG_PATH)) return [];
  try {
    return JSON.parse(readFileSync(EXPERIMENT_LOG_PATH, 'utf-8')) as ExperimentRecord[];
  } catch {
    return [];
  }
}

function saveLog(log: ExperimentRecord[]): void {
  writeFileSync(EXPERIMENT_LOG_PATH, JSON.stringify(log, null, 2) + '\n', 'utf-8');
}

function main(): void {
  const dryRun = process.argv.includes('--dry-run');
  const path = argValue('--param');
  const toStr = argValue('--to');
  const hypothesis = argValue('--hypothesis') ?? '';

  if (!path || toStr === undefined) {
    process.stderr.write(
      '[balance-cycle] 使い方: --param <path> --to <number> [--hypothesis "..."] [--dry-run]\n',
    );
    process.exit(1);
    return;
  }

  const to = Number(toStr);
  if (!Number.isFinite(to)) {
    process.stderr.write(`[balance-cycle] --to の値が数値でない: "${toStr}"\n`);
    process.exit(1);
    return;
  }

  const log = loadLog();
  if (cooldownViolation(log, path)) {
    process.stderr.write(
      `[balance-cycle] クールダウン違反: path="${path}" は直近 ${COOLDOWN_CYCLES} 件の採用実験で変更済み。実験しません。\n`,
    );
    process.exit(1);
    return;
  }

  const from = getParamValue(DEFAULT_CONTENT, path);
  const candidate = applyParamChange(DEFAULT_CONTENT, path, to);

  console.log(
    `[balance-cycle] param=${path} from=${from} to=${to} hypothesis="${hypothesis}" seedSet=${SEED_SET_ID}`,
  );

  const record = runExperiment({
    baseline: DEFAULT_CONTENT,
    candidate,
    paramChanges: [{ path, from, to }],
    hypothesis,
    seedSetId: SEED_SET_ID,
    holdoutSeedSetId: HOLDOUT_SEED_SET_ID,
  });

  // 壁時計はここでのみ使用（runExperiment は純関数、timestamp は '' で返る）。
  record.timestamp = new Date().toISOString();

  console.log(JSON.stringify(record, null, 2));
  console.log(`[balance-cycle] decision=${record.decision} reason=${record.reason}`);

  if (dryRun) {
    console.log('[balance-cycle] --dry-run: experiment_log.json に追記しません');
    process.exit(0);
    return;
  }

  log.push(record);
  saveLog(log);
  console.log('[balance-cycle] state/experiment_log.json に追記しました');
  process.exit(0);
}

main();
