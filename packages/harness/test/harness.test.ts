import { describe, it, expect } from 'vitest';
import { DEFAULT_CONTENT } from '@game/content';
import { IdleBot, GreedySurvivalBot } from '@game/bots';
import { runOne, runBattery } from '../src/run.js';
import type { RunTelemetry } from '@game/sim-core';

// テスト用設定
// 測定条件: maxDurationSec: 60（1ラン最長60秒相当）を使用。
// 速度テストはこの設定で計測する。
const TEST_CFG = { maxDurationSec: 60 };

// -------- RunTelemetry 全フィールド充足チェック --------
function assertTelemetryComplete(t: RunTelemetry): void {
  expect(t.seed).not.toBeNaN();
  expect(t.endedReason).toMatch(/^(died|survived)$/);
  expect(t.survivalTicks).not.toBeNaN();
  expect(t.survivalTicks).toBeGreaterThan(0);
  expect(t.survivalTimeSec).not.toBeNaN();
  expect(t.survivalTimeSec).toBeGreaterThan(0);
  expect(t.peakEntityCount).not.toBeNaN();
  expect(t.peakEntityCount).toBeGreaterThanOrEqual(0);
  expect(t.totalContactEvents).not.toBeNaN();
  expect(t.totalContactEvents).toBeGreaterThanOrEqual(0);
  expect(t.kills).not.toBeNaN();
  expect(t.kills).toBeGreaterThanOrEqual(0);
  expect(typeof t.playerHpRemaining).toBe('number');
  expect(Number.isFinite(t.playerHpRemaining)).toBe(true);
  expect(t.traceChecksum).not.toBeNaN();
  expect(Number.isFinite(t.traceChecksum)).toBe(true);
  expect(t.rngFinalState).not.toBeNaN();
  expect(Number.isFinite(t.rngFinalState)).toBe(true);
  expect(typeof t.buildId).toBe('string');
  expect(Array.isArray(t.levelUpTimes)).toBe(true);
  expect(typeof t.finalLevel).toBe('number');
}

describe('harness - runOne', () => {
  it('Tier 1 ボットが 1 ラン完走し RunTelemetry の全フィールドが埋まる', () => {
    const bot = new GreedySurvivalBot();
    const tele = runOne(1, bot, DEFAULT_CONTENT, TEST_CFG);
    assertTelemetryComplete(tele);
  });

  it('Tier 0 ボットが 1 ラン完走し RunTelemetry の全フィールドが埋まる', () => {
    const bot = new IdleBot();
    const tele = runOne(1, bot, DEFAULT_CONTENT, TEST_CFG);
    assertTelemetryComplete(tele);
  });

  it('seed が telemetry に正しく記録される', () => {
    const bot = new GreedySurvivalBot();
    const tele = runOne(42, bot, DEFAULT_CONTENT, TEST_CFG);
    expect(tele.seed).toBe(42);
  });
});

describe('harness - ボット込み決定論', () => {
  it('same seed + GreedySurvivalBot -> same traceChecksum (2回実行)', () => {
    const a = runOne(123, new GreedySurvivalBot(), DEFAULT_CONTENT, TEST_CFG);
    const b = runOne(123, new GreedySurvivalBot(), DEFAULT_CONTENT, TEST_CFG);
    expect(a.traceChecksum).toBe(b.traceChecksum);
    expect(a.survivalTicks).toBe(b.survivalTicks);
  });

  it('different seeds -> different traceChecksum (GreedySurvivalBot)', () => {
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const checksums = new Set(
      seeds.map(s => runOne(s, new GreedySurvivalBot(), DEFAULT_CONTENT, TEST_CFG).traceChecksum),
    );
    expect(checksums.size).toBeGreaterThan(1);
  });
});

describe('harness - runBattery', () => {
  it('BatteryResult に telemetries, wallTimeMs, runsPerMinute が含まれる', () => {
    const result = runBattery({
      seeds: [1, 2, 3],
      botFactory: () => new GreedySurvivalBot(),
      content: DEFAULT_CONTENT,
      config: TEST_CFG,
    });
    expect(result.telemetries).toHaveLength(3);
    expect(result.wallTimeMs).toBeGreaterThan(0);
    expect(result.runsPerMinute).toBeGreaterThan(0);
  });

  it('各 telemetry の全フィールドが埋まる（バッテリー内）', () => {
    const result = runBattery({
      seeds: [10, 20, 30],
      botFactory: () => new GreedySurvivalBot(),
      content: DEFAULT_CONTENT,
      config: TEST_CFG,
    });
    for (const tele of result.telemetries) {
      assertTelemetryComplete(tele);
    }
  });
});

describe('harness - ヘッドレス速度（100 runs/min 以上）', () => {
  it('20 seeds で 100 runs/min 以上（測定条件: maxDurationSec: 60）', () => {
    // 測定条件:
    //   - maxDurationSec: 60（60秒シミュレーション = 3600tick @ 60fps）
    //   - seeds: 1..20 の 20 本
    //   - ボット: GreedySurvivalBot（Tier 1）
    // CI フラク回避のため閾値は保守的に 100 runs/min とする。
    // 実測では数千 runs/min に達することが多い。
    const seeds = Array.from({ length: 20 }, (_, i) => i + 1);
    const result = runBattery({
      seeds,
      botFactory: () => new GreedySurvivalBot(),
      content: DEFAULT_CONTENT,
      config: TEST_CFG,
    });
    // 実測値は stdout に直接出るため console.log は省略
    expect(result.runsPerMinute).toBeGreaterThan(100);
  });
});

describe('harness - ボット実効性（Tier1 > Tier0）', () => {
  it('GreedySurvivalBot の平均生存 tick が IdleBot を上回る（12 seeds）', () => {
    // 測定条件: maxDurationSec: 60、seeds 1..12
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

    const idleResult = runBattery({
      seeds,
      botFactory: () => new IdleBot(),
      content: DEFAULT_CONTENT,
      config: TEST_CFG,
    });

    const greedyResult = runBattery({
      seeds,
      botFactory: () => new GreedySurvivalBot(),
      content: DEFAULT_CONTENT,
      config: TEST_CFG,
    });

    const idleAvg = idleResult.telemetries.reduce((sum, t) => sum + t.survivalTicks, 0) / seeds.length;
    const greedyAvg = greedyResult.telemetries.reduce((sum, t) => sum + t.survivalTicks, 0) / seeds.length;

    expect(greedyAvg).toBeGreaterThan(idleAvg);
  });
});
