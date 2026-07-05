import { describe, it, expect } from 'vitest';
import { Simulation, runSimulation } from '../src/sim.js';
import { hashTelemetry } from '../src/hash.js';
import type { SimContent, FrameInput } from '../src/types.js';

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

const SHORT_CFG = { maxDurationSec: 30 };
const ZERO_INPUT: FrameInput = { moveX: 0, moveY: 0 };

function run(seed: number, inputs: FrameInput[] = [], config = SHORT_CFG) {
  return runSimulation(seed, CONTENT, inputs, config);
}

describe('sim-core determinism (M1)', () => {
  it('same seed -> identical telemetry hash', () => {
    const a = hashTelemetry(run(12345));
    const b = hashTelemetry(run(12345));
    expect(a).toBe(b);
  });

  it('same seed -> deeply identical telemetry object', () => {
    const a = run(777);
    const b = run(777);
    expect(b).toEqual(a);
  });

  it('different seeds -> hashes diverge', () => {
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
    const hashes = new Set(seeds.map(s => hashTelemetry(run(s))));
    expect(hashes.size).toBeGreaterThan(1);
  });

  it('CRN precondition: a fixed seed set reproduces per-seed', () => {
    const seeds = [10, 20, 30];
    const run1 = seeds.map(s => hashTelemetry(run(s)));
    const run2 = seeds.map(s => hashTelemetry(run(s)));
    expect(run2).toEqual(run1);
  });

  it('determinism holds under custom config', () => {
    const cfg = { maxDurationSec: 60 };
    const a = hashTelemetry(run(99, [], cfg));
    const b = hashTelemetry(run(99, [], cfg));
    expect(a).toBe(b);
  });

  it('same seed + same input sequence -> identical traceChecksum', () => {
    const inputs: FrameInput[] = Array.from({ length: 300 }, (_, i) => ({
      moveX: i % 60 < 30 ? 1 : -1,
      moveY: 0,
    }));
    const a = run(42, inputs);
    const b = run(42, inputs);
    expect(a.traceChecksum).toBe(b.traceChecksum);
    expect(a.rngFinalState).toBe(b.rngFinalState);
  });

  it('different input sequences -> different traceChecksum (inputs are not ignored)', () => {
    const moveRight: FrameInput[] = Array.from({ length: 600 }, () => ({ moveX: 1, moveY: 0 }));
    const moveUp: FrameInput[] = Array.from({ length: 600 }, () => ({ moveX: 0, moveY: -1 }));
    const idle = run(42);
    const right = run(42, moveRight);
    const up = run(42, moveUp);
    expect(right.traceChecksum).not.toBe(idle.traceChecksum);
    expect(up.traceChecksum).not.toBe(idle.traceChecksum);
    expect(up.traceChecksum).not.toBe(right.traceChecksum);
  });

  it('Simulation.step + snapshot matches runSimulation telemetry', () => {
    const seed = 55;
    const tele = run(seed);
    const sim = new Simulation({ seed, content: CONTENT, config: SHORT_CFG });
    while (!sim.isEnded()) sim.step(ZERO_INPUT);
    const t2 = sim.telemetry();
    expect(t2.traceChecksum).toBe(tele.traceChecksum);
    expect(t2.kills).toBe(tele.kills);
  });
});
