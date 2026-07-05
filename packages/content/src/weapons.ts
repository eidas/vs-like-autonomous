import type { WeaponDef } from '@game/sim-core';

export const WAND: WeaponDef = {
  id: 'wand',
  baseDamage: 1,
  cooldownTicks: 60,
  bulletSpeed: 8,
  bulletRadius: 0.3,
  projectileCount: 1,
  pierce: 0,
  targeting: 'nearest',
  maxLevel: 6,
};

export const AXE: WeaponDef = {
  id: 'axe',
  baseDamage: 4,
  cooldownTicks: 150,
  bulletSpeed: 5,
  bulletRadius: 0.5,
  projectileCount: 1,
  pierce: 1,
  targeting: 'nearest',
  maxLevel: 6,
};

export const KNIFE: WeaponDef = {
  id: 'knife',
  baseDamage: 0.8,
  cooldownTicks: 30,
  bulletSpeed: 12,
  bulletRadius: 0.2,
  projectileCount: 3,
  pierce: 0,
  targeting: 'nearest',
  maxLevel: 6,
};

export const ORBIT: WeaponDef = {
  id: 'orbit',
  baseDamage: 1.5,
  cooldownTicks: 90,
  bulletSpeed: 6,
  bulletRadius: 0.35,
  projectileCount: 4,
  pierce: 0,
  targeting: 'random',
  maxLevel: 6,
};
