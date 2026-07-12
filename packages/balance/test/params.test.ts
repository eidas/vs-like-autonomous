/**
 * applyParamChange / getParamValue / cooldownViolation 単体テスト — M6a-kickoff-prompt.md §2.6。
 */

import { describe, it, expect } from 'vitest';
import { DEFAULT_CONTENT } from '@game/content';
import { applyParamChange, getParamValue, cooldownViolation } from '../src/index.js';
import type { ExperimentRecord } from '../src/index.js';

function fakeRecord(overrides: Partial<ExperimentRecord> = {}): ExperimentRecord {
  return {
    experimentId: 'x',
    timestamp: '',
    hypothesis: 'h',
    paramChanges: [],
    seedSetId: 'm6-balance-v1',
    holdoutSeedSetId: 'm6-holdout-v1',
    baselineMetrics: {},
    candidateMetrics: {},
    decision: 'reject',
    reason: 'r',
    batchesUsed: 1,
    holdout: null,
    ensemble: null,
    botVersion: 'test',
    gdiffVersion: 'survival-v1',
    ...overrides,
  };
}

describe('applyParamChange / getParamValue', () => {
  it('weapons.<id>.<field> を非破壊で書き換える', () => {
    const before = getParamValue(DEFAULT_CONTENT, 'weapons.wand.baseDamage');
    expect(before).toBe(1);
    const patched = applyParamChange(DEFAULT_CONTENT, 'weapons.wand.baseDamage', 99);
    expect(getParamValue(patched, 'weapons.wand.baseDamage')).toBe(99);
    // 元の content は変更されない（非破壊）
    expect(DEFAULT_CONTENT.weapons.find(w => w.id === 'wand')!.baseDamage).toBe(1);
    expect(patched).not.toBe(DEFAULT_CONTENT);
    expect(patched.weapons).not.toBe(DEFAULT_CONTENT.weapons);
    // 他の武器は変化なし
    expect(patched.weapons.find(w => w.id === 'axe')).toEqual(
      DEFAULT_CONTENT.weapons.find(w => w.id === 'axe'),
    );
  });

  it('enemyDefs.<id>.<field> を非破壊で書き換える', () => {
    const patched = applyParamChange(DEFAULT_CONTENT, 'enemyDefs.goblin.xpValue', 8);
    expect(getParamValue(patched, 'enemyDefs.goblin.xpValue')).toBe(8);
    expect(DEFAULT_CONTENT.enemyDefs.find(e => e.id === 'goblin')!.xpValue).toBe(2);
  });

  it('passives.<id>.modifiers.<key> を非破壊で書き換える', () => {
    const before = getParamValue(DEFAULT_CONTENT, 'passives.power.modifiers.damage');
    expect(before).toBeCloseTo(0.1, 9);
    const patched = applyParamChange(DEFAULT_CONTENT, 'passives.power.modifiers.damage', 0.5);
    expect(getParamValue(patched, 'passives.power.modifiers.damage')).toBe(0.5);
    expect(DEFAULT_CONTENT.passives.find(p => p.id === 'power')!.modifiers.damage).toBeCloseTo(0.1, 9);
  });

  it('waveRules.<id>.<field> を非破壊で書き換える', () => {
    const patched = applyParamChange(DEFAULT_CONTENT, 'waveRules.wave1.spawnIntervalTicks', 5);
    expect(getParamValue(patched, 'waveRules.wave1.spawnIntervalTicks')).toBe(5);
    expect(DEFAULT_CONTENT.waveRules.find(w => w.id === 'wave1')!.spawnIntervalTicks).toBe(18);
  });

  it('xpCurve.<field> を非破壊で書き換える', () => {
    const patched = applyParamChange(DEFAULT_CONTENT, 'xpCurve.growth', 2.0);
    expect(getParamValue(patched, 'xpCurve.growth')).toBe(2.0);
    expect(DEFAULT_CONTENT.xpCurve.growth).toBe(1.4);
  });

  it('未知のセクション -> 例外', () => {
    expect(() => applyParamChange(DEFAULT_CONTENT, 'bogus.foo', 1)).toThrow();
  });
});

describe('cooldownViolation', () => {
  it('直近 5 件の accept に同じ path が無ければ false', () => {
    const log: ExperimentRecord[] = [
      fakeRecord({ decision: 'accept', paramChanges: [{ path: 'enemyDefs.goblin.xpValue', from: 2, to: 3 }] }),
    ];
    expect(cooldownViolation(log, 'enemyDefs.orc.xpValue')).toBe(false);
  });

  it('直近 5 件の accept に同じ path があれば true', () => {
    const log: ExperimentRecord[] = [
      fakeRecord({ decision: 'accept', paramChanges: [{ path: 'enemyDefs.goblin.xpValue', from: 2, to: 3 }] }),
    ];
    expect(cooldownViolation(log, 'enemyDefs.goblin.xpValue')).toBe(true);
  });

  it('reject の実験は無視される（accept のみカウント）', () => {
    const log: ExperimentRecord[] = [
      fakeRecord({ decision: 'reject', paramChanges: [{ path: 'enemyDefs.goblin.xpValue', from: 2, to: 3 }] }),
    ];
    expect(cooldownViolation(log, 'enemyDefs.goblin.xpValue')).toBe(false);
  });

  it('6 件前の accept は直近 5 件から外れるので無視される', () => {
    const old = fakeRecord({ decision: 'accept', paramChanges: [{ path: 'enemyDefs.goblin.xpValue', from: 2, to: 3 }] });
    const filler = fakeRecord({ decision: 'accept', paramChanges: [{ path: 'weapons.wand.baseDamage', from: 1, to: 2 }] });
    const log: ExperimentRecord[] = [old, filler, filler, filler, filler, filler];
    expect(log.filter(e => e.decision === 'accept').length).toBe(6);
    expect(cooldownViolation(log, 'enemyDefs.goblin.xpValue')).toBe(false);
  });

  it('5 件前ちょうど（直近 5 件の先頭）の accept は違反としてカウントされる', () => {
    const target = fakeRecord({ decision: 'accept', paramChanges: [{ path: 'enemyDefs.goblin.xpValue', from: 2, to: 3 }] });
    const filler = fakeRecord({ decision: 'accept', paramChanges: [{ path: 'weapons.wand.baseDamage', from: 1, to: 2 }] });
    const log: ExperimentRecord[] = [target, filler, filler, filler, filler];
    expect(cooldownViolation(log, 'enemyDefs.goblin.xpValue')).toBe(true);
  });
});
