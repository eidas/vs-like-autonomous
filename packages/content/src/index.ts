import type { SimContent } from '@game/sim-core';
import { GOBLIN } from './enemies.js';
import { WAND } from './weapons.js';
import { WAVE_1 } from './waves.js';

export { GOBLIN } from './enemies.js';
export { WAND } from './weapons.js';
export { WAVE_1 } from './waves.js';

export const DEFAULT_CONTENT: SimContent = {
  weapon: WAND,
  enemyDefs: [GOBLIN],
  waveRules: [WAVE_1],
};
