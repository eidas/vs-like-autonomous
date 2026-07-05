/**
 * M5 sim-core telemetry additions: killDistanceHistogram, movementEntropy
 * (design.md §9.2 の材料。M5-kickoff-prompt.md §1・§6)
 *
 * 既存テスト（determinism.test.ts / m4a.test.ts / smoke.test.ts）は無変更。
 */
import { describe, it, expect } from 'vitest';
import { runSimulation } from '../src/sim.js';
import type { SimContent, FrameInput } from '../src/types.js';

const CONTENT: SimContent = {
  weapons: [
    { id: 'wand', baseDamage: 2, cooldownTicks: 20, bulletSpeed: 8, bulletRadius: 0.3, projectileCount: 1, pierce: 0, targeting: 'nearest', maxLevel: 6 },
  ],
  passives: [],
  enemyDefs: [{ id: 'goblin', hp: 2, speed: 1.6, contactDamage: 0.5, xpValue: 1 }],
  waveRules: [{ id: 'wave1', fromSec: 0, toSec: 3600, spawnIntervalTicks: 18, enemyMix: [{ enemyId: 'goblin', weight: 1 }] }],
  startingWeaponId: 'wand',
  maxWeaponSlots: 3,
  maxPassiveSlots: 3,
  xpCurve: { base: 8, growth: 1.4 },
};

const CFG = { maxDurationSec: 30 };

describe('M5 sim-core - killDistanceHistogram', () => {
  it('sums to kills (idle bot; wand auto-fires at nearest enemy over 30s)', () => {
    const t = runSimulation(1, CONTENT, [], CFG);
    expect(t.kills).toBeGreaterThan(0);
    const histSum = t.killDistanceHistogram.reduce((a, b) => a + b, 0);
    expect(histSum).toBe(t.kills);
  });

  it('is always a fixed 8-bin array', () => {
    const t = runSimulation(2, CONTENT, [], CFG);
    expect(t.killDistanceHistogram).toHaveLength(8);
  });

  it('a run with zero kills has an all-zero histogram (Σ=0)', () => {
    // toSec=0 -> wave window never active (elapsedSec >= toSec always) -> no enemies ever spawn
    const noSpawnContent: SimContent = {
      ...CONTENT,
      waveRules: [{ id: 'wave1', fromSec: 0, toSec: 0, spawnIntervalTicks: 18, enemyMix: [{ enemyId: 'goblin', weight: 1 }] }],
    };
    const t = runSimulation(9, noSpawnContent, [], { maxDurationSec: 2 });
    expect(t.kills).toBe(0);
    expect(t.killDistanceHistogram).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('determinism: same seed -> identical histogram across 2 runs', () => {
    const a = runSimulation(3, CONTENT, [], CFG);
    const b = runSimulation(3, CONTENT, [], CFG);
    expect(b.killDistanceHistogram).toEqual(a.killDistanceHistogram);
  });
});

describe('M5 sim-core - movementEntropy', () => {
  it('idle bot (zero input every tick) -> movementEntropy = 0 exactly (no movement ticks)', () => {
    const t = runSimulation(4, CONTENT, [], CFG);
    expect(t.movementEntropy).toBe(0);
  });

  it('constant single-direction movement -> movementEntropy = 0 exactly (single sector, no spread)', () => {
    const inputs: FrameInput[] = Array.from({ length: 400 }, () => ({ moveX: 1, moveY: 0 }));
    const t = runSimulation(5, CONTENT, inputs, CFG);
    expect(t.movementEntropy).toBe(0);
  });

  it('uniform cycling through all 8 sectors -> movementEntropy close to 1 (maximal spread)', () => {
    const inputs: FrameInput[] = [];
    const reps = 50;
    for (let r = 0; r < reps; r++) {
      for (let k = 0; k < 8; k++) {
        // Sector centers ((k+0.5) * 45deg) avoid any boundary-rounding ambiguity.
        const angle = (k + 0.5) * (Math.PI / 4);
        inputs.push({ moveX: Math.cos(angle), moveY: Math.sin(angle) });
      }
    }
    const t = runSimulation(6, CONTENT, inputs, CFG);
    expect(t.movementEntropy).toBeCloseTo(1, 6);
  });

  it('is within [0,1] for a generic mixed-movement run (plausibility)', () => {
    const inputs: FrameInput[] = Array.from({ length: 300 }, (_, i) => ({
      moveX: i % 40 < 20 ? 1 : -1,
      moveY: i % 17 < 8 ? 1 : 0,
    }));
    const t = runSimulation(7, CONTENT, inputs, CFG);
    expect(t.movementEntropy).toBeGreaterThanOrEqual(0);
    expect(t.movementEntropy).toBeLessThanOrEqual(1);
  });

  it('determinism: same seed + same input sequence -> identical movementEntropy across 2 runs', () => {
    const inputs: FrameInput[] = Array.from({ length: 200 }, (_, i) => ({
      moveX: Math.sin(i),
      moveY: Math.cos(i),
    }));
    const a = runSimulation(8, CONTENT, inputs, CFG);
    const b = runSimulation(8, CONTENT, inputs, CFG);
    expect(b.movementEntropy).toBe(a.movementEntropy);
  });
});

describe('M5 sim-core - new fields do not perturb existing determinism guarantees', () => {
  it('traceChecksum still matches for identical seed+inputs (new fields not folded into checksum)', () => {
    const inputs: FrameInput[] = Array.from({ length: 300 }, (_, i) => ({
      moveX: i % 60 < 30 ? 1 : -1,
      moveY: 0,
    }));
    const a = runSimulation(42, CONTENT, inputs, CFG);
    const b = runSimulation(42, CONTENT, inputs, CFG);
    expect(a.traceChecksum).toBe(b.traceChecksum);
    expect(a.rngFinalState).toBe(b.rngFinalState);
  });
});
