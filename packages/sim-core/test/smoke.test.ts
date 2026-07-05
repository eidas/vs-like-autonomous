import { describe, it, expect } from 'vitest';
import { Simulation } from '../src/sim.js';
import type { SimContent } from '../src/types.js';

const CONTENT: SimContent = {
  weapons: [{ id: 'wand', baseDamage: 1, cooldownTicks: 60, bulletSpeed: 8, bulletRadius: 0.3, projectileCount: 1, pierce: 0, targeting: 'nearest', maxLevel: 6 }],
  passives: [],
  enemyDefs: [{ id: 'goblin', hp: 3, speed: 1.6, contactDamage: 0.5, xpValue: 1 }],
  waveRules: [{ id: 'wave1', fromSec: 0, toSec: 3600, spawnIntervalTicks: 18, enemyMix: [{ enemyId: 'goblin', weight: 1 }] }],
  startingWeaponId: 'wand',
  maxWeaponSlots: 3,
  maxPassiveSlots: 3,
  xpCurve: { base: 8, growth: 1.4 },
};

describe('headless smoke', () => {
  it('runs 600 ticks without throwing', () => {
    const sim = new Simulation({ seed: 1, content: CONTENT });
    for (let i = 0; i < 600 && !sim.isEnded(); i++) {
      sim.step({ moveX: 0, moveY: 0 });
    }
    const snap = sim.snapshot();
    expect(snap.tick).toBeGreaterThan(0);
  });

  it('sim advances state over time', () => {
    const sim = new Simulation({ seed: 99, content: CONTENT });
    for (let i = 0; i < 200; i++) sim.step({ moveX: 0, moveY: 0 });
    const snap = sim.snapshot();
    expect(snap.enemies.length).toBeGreaterThan(0);
  });
});
