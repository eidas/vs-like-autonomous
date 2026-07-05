import type { SimContent } from '@game/sim-core';
import { GOBLIN, ORC, TANK } from './enemies.js';
import { WAND, AXE, KNIFE, ORBIT } from './weapons.js';
import { POWER, BOOTS, MAGNET } from './passives.js';
import { WAVE_1, WAVE_2, WAVE_3 } from './waves.js';

export { GOBLIN, ORC, TANK } from './enemies.js';
export { WAND, AXE, KNIFE, ORBIT } from './weapons.js';
export { POWER, BOOTS, MAGNET } from './passives.js';
export { WAVE_1, WAVE_2, WAVE_3 } from './waves.js';

export const DEFAULT_CONTENT: SimContent = {
  weapons: [WAND, AXE, KNIFE, ORBIT],
  passives: [POWER, BOOTS, MAGNET],
  enemyDefs: [GOBLIN, ORC, TANK],
  waveRules: [WAVE_1, WAVE_2, WAVE_3],
  startingWeaponId: 'wand',
  maxWeaponSlots: 3,
  maxPassiveSlots: 3,
  xpCurve: { base: 8, growth: 1.4 },
};
