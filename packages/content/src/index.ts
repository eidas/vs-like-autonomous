import type { SimContent } from '@game/sim-core';
import { GOBLIN, ORC, TANK } from './enemies.js';
import { WAND, AXE, KNIFE, ORBIT } from './weapons.js';
import { POWER, BOOTS, MAGNET } from './passives.js';
import { WAVE_1, WAVE_2, WAVE_3 } from './waves.js';
import { applyOverrides } from './overrides.js';
import type { ContentOverride } from './overrides.js';
import balanceOverrides from './balance-overrides.json';

export { GOBLIN, ORC, TANK } from './enemies.js';
export { WAND, AXE, KNIFE, ORBIT } from './weapons.js';
export { POWER, BOOTS, MAGNET } from './passives.js';
export { WAVE_1, WAVE_2, WAVE_3 } from './waves.js';
export { applyOverrides } from './overrides.js';
export type { ContentOverride } from './overrides.js';

/**
 * 手書きの基準コンテンツ（M6b-kickoff-prompt.md §1）。凍結。値を直接変更しない
 * （バランス調整は balance-overrides.json 経由のオーバーライドでのみ行う）。
 */
export const BASE_CONTENT: SimContent = {
  weapons: [WAND, AXE, KNIFE, ORBIT],
  passives: [POWER, BOOTS, MAGNET],
  enemyDefs: [GOBLIN, ORC, TANK],
  waveRules: [WAVE_1, WAVE_2, WAVE_3],
  startingWeaponId: 'wand',
  maxWeaponSlots: 3,
  maxPassiveSlots: 3,
  xpCurve: { base: 8, growth: 1.4 },
};

/**
 * 実効コンテンツ = BASE_CONTENT + balance-overrides.json（M6a/M6b の自動バランスループが採用した変更）。
 * オーバーライドが空の間は BASE_CONTENT とビット単位で不変（packages/balance/test/m6b.test.ts で担保）。
 * renderer・harness・score-cycle・m5-report はこちらを使うことで採用結果に自動追従する。
 */
export const DEFAULT_CONTENT: SimContent = applyOverrides(
  BASE_CONTENT,
  balanceOverrides as ContentOverride[],
);
