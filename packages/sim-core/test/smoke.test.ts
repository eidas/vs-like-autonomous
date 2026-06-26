import { describe, it, expect } from 'vitest';
import { Simulation } from '../src/sim.js';
import type { SimContent } from '../src/types.js';

const CONTENT: SimContent = {
  weapon: { id: 'wand', damage: 1, cooldownTicks: 60, bulletSpeed: 8, bulletRadius: 0.3 },
  enemyDefs: [{ id: 'goblin', hp: 3, speed: 1.6, contactDamage: 0.5 }],
  waveRules: [{ id: 'wave1', enemyId: 'goblin', spawnIntervalTicks: 18 }],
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
