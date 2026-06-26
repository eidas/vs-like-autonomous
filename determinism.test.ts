import { describe, it, expect } from 'vitest';
import { runSimulation } from '../src/sim';
import { hashTelemetry } from '../src/hash';

describe('sim-core determinism (M0)', () => {
  // M0 の受け入れ基準：同一シードの 2 ラン → テレメトリハッシュが完全一致。
  it('same seed -> identical telemetry hash', () => {
    const a = hashTelemetry(runSimulation({ seed: 12345 }));
    const b = hashTelemetry(runSimulation({ seed: 12345 }));
    expect(a).toBe(b);
  });

  it('same seed -> deeply identical telemetry object', () => {
    const a = runSimulation({ seed: 777 });
    const b = runSimulation({ seed: 777 });
    expect(b).toEqual(a);
  });

  // seed 感度：sim が定数を返していないこと（=シードが効いていること）の健全性確認。
  it('different seeds -> hashes diverge', () => {
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
    const hashes = new Set(seeds.map((s) => hashTelemetry(runSimulation({ seed: s }))));
    expect(hashes.size).toBeGreaterThan(1);
  });

  // §10.1 の前提：共通乱数法（CRN）。同一シード集合は per-seed で完全再現される。
  it('CRN precondition: a fixed seed set reproduces per-seed', () => {
    const seeds = [10, 20, 30];
    const run1 = seeds.map((s) => hashTelemetry(runSimulation({ seed: s })));
    const run2 = seeds.map((s) => hashTelemetry(runSimulation({ seed: s })));
    expect(run2).toEqual(run1);
  });

  // 設定上書きでも決定論が保たれること。
  it('determinism holds under custom config', () => {
    const cfg = { config: { maxDurationSec: 60, enemySpeed: 2.4 } };
    const a = hashTelemetry(runSimulation({ seed: 99, ...cfg }));
    const b = hashTelemetry(runSimulation({ seed: 99, ...cfg }));
    expect(a).toBe(b);
  });
});
