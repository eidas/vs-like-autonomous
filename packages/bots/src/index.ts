export type { Bot, UpgradePolicy } from './types.js';
export { IdleBot } from './idle.js';
export { GreedySurvivalBot } from './greedy-survival.js';
export { KiterBot } from './kiter.js';
export { RandomPolicy, GreedyDpsPolicy, ScriptedPolicy } from './upgrade-policy.js';

/**
 * ボット識別子（測定エポックの記録用、M5-kickoff-prompt.md §5）。
 * ボットのロジックを変更したらこの値も更新する。score_history のエントリに刻んで、
 * スコア比較がどのボット世代のものか追跡できるようにする（HANDOFF.md TODO(M5)）。
 *
 * M7 注記: Tier 2 KiterBot の追加はルーブリック採点（Tier0/Tier1 のみ）に影響しないため
 * この値は変えない（score-guard の高水位比較は botVersion でエポックを切るので、
 * ここを変えると score 履歴のエポックが切れてしまう。M7-kickoff-prompt.md §2
 * 「実験ログの botVersion のみ更新」）。実験ログ側は @game/balance の
 * EXPERIMENT_BOT_VERSION（'tier1-potential-field-v2+tier2-kiter-v1'）を使う。
 */
export const BOT_VERSION = 'tier1-potential-field-v2';
