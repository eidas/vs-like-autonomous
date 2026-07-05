export type { Bot, UpgradePolicy } from './types.js';
export { IdleBot } from './idle.js';
export { GreedySurvivalBot } from './greedy-survival.js';
export { RandomPolicy, GreedyDpsPolicy, ScriptedPolicy } from './upgrade-policy.js';

/**
 * ボット識別子（測定エポックの記録用、M5-kickoff-prompt.md §5）。
 * ボットのロジックを変更したらこの値も更新する。score_history のエントリに刻んで、
 * スコア比較がどのボット世代のものか追跡できるようにする（HANDOFF.md TODO(M5)）。
 */
export const BOT_VERSION = 'tier1-potential-field-v2';
