import type { WaveRule } from '@game/sim-core';

export const WAVE_1: WaveRule = {
  id: 'wave1',
  fromSec: 0,
  toSec: 20,
  spawnIntervalTicks: 18,
  enemyMix: [{ enemyId: 'goblin', weight: 1 }],
};

export const WAVE_2: WaveRule = {
  id: 'wave2',
  fromSec: 20,
  toSec: 40,
  spawnIntervalTicks: 15,
  enemyMix: [
    { enemyId: 'goblin', weight: 0.6 },
    { enemyId: 'orc', weight: 0.4 },
  ],
};

export const WAVE_3: WaveRule = {
  id: 'wave3',
  fromSec: 40,
  toSec: 3600,
  spawnIntervalTicks: 12,
  enemyMix: [
    { enemyId: 'goblin', weight: 0.3 },
    { enemyId: 'orc', weight: 0.5 },
    { enemyId: 'tank', weight: 0.2 },
  ],
};
