import type { EnemyDef } from '@game/sim-core';

export const GOBLIN: EnemyDef = {
  id: 'goblin',
  hp: 3,
  speed: 1.6,
  contactDamage: 1.0,
  xpValue: 2,
};

export const ORC: EnemyDef = {
  id: 'orc',
  hp: 8,
  speed: 1.2,
  contactDamage: 2.0,
  xpValue: 5,
};

export const TANK: EnemyDef = {
  id: 'tank',
  hp: 20,
  speed: 0.8,
  contactDamage: 4.0,
  xpValue: 12,
};
