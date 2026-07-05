import type { PassiveDef } from '@game/sim-core';

export const POWER: PassiveDef = {
  id: 'power',
  maxLevel: 5,
  modifiers: { damage: 0.10 },
};

export const BOOTS: PassiveDef = {
  id: 'boots',
  maxLevel: 5,
  modifiers: { moveSpeed: 0.10 },
};

export const MAGNET: PassiveDef = {
  id: 'magnet',
  maxLevel: 5,
  modifiers: { pickupRadius: 0.25 },
};
