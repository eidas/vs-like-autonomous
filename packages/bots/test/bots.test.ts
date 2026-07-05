import { describe, it, expect } from 'vitest';
import { Simulation, type GameSnapshot, type RunTelemetry, type SimContent, type SimConfig } from '@game/sim-core';
import { DEFAULT_CONTENT } from '@game/content';
import { IdleBot, GreedySurvivalBot, type Bot } from '../src/index.js';

// ハーネス相当のヘルパー（bots パッケージ内で自己完結させるため再定義）
// M4a: pendingOffer がある場合は choose:0 で先頭選択（ランダム選択はシード非依存で安定）
function runOne(
  seed: number,
  bot: Bot,
  content: SimContent,
  config?: Partial<SimConfig>,
): RunTelemetry {
  const sim = new Simulation({ seed, content, config });
  while (!sim.isEnded()) {
    const snap: GameSnapshot = sim.snapshot();
    if (snap.pendingOffer !== null) {
      sim.step({ moveX: 0, moveY: 0, choose: 0 });
    } else {
      const input = bot.decide(snap);
      sim.step(input);
    }
  }
  return sim.telemetry();
}

// テスト用短縮設定
const SHORT_CFG = { maxDurationSec: 60 };

describe('bots - Bot interface', () => {
  it('IdleBot has id "idle"', () => {
    expect(new IdleBot().id).toBe('idle');
  });

  it('GreedySurvivalBot has id "greedy-survival"', () => {
    expect(new GreedySurvivalBot().id).toBe('greedy-survival');
  });

  it('IdleBot always returns zero input', () => {
    const bot = new IdleBot();
    const mockSnap: GameSnapshot = {
      tick: 0, playerX: 5, playerY: 3, playerHp: 100, playerMaxHp: 100,
      kills: 0, elapsedSec: 0, enemies: [], bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null, gems: [],
    };
    const out = bot.decide(mockSnap);
    expect(out.moveX).toBe(0);
    expect(out.moveY).toBe(0);
  });

  it('GreedySurvivalBot flees from nearby enemies', () => {
    const bot = new GreedySurvivalBot();
    // 敵がプレイヤーの右にいる → 左方向（moveX < 0）へ逃げるはず
    const snap: GameSnapshot = {
      tick: 10, playerX: 0, playerY: 0, playerHp: 80, playerMaxHp: 100,
      kills: 0, elapsedSec: 0.17,
      enemies: [{ x: 3, y: 0, hp: 3 }],
      bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null, gems: [],
    };
    const out = bot.decide(snap);
    expect(out.moveX).toBeLessThan(0); // 左へ逃げる
    expect(out.moveY).toBeCloseTo(0, 5); // 縦方向は動かない
  });

  it('GreedySurvivalBot returns toward origin when no nearby enemies', () => {
    const bot = new GreedySurvivalBot();
    // 敵は遠くにいる（半径外）、プレイヤーは右にいる → 原点（左）方向へ戻る
    const snap: GameSnapshot = {
      tick: 10, playerX: 10, playerY: 0, playerHp: 100, playerMaxHp: 100,
      kills: 0, elapsedSec: 0.17,
      enemies: [{ x: 30, y: 0, hp: 3 }], // 半径外
      bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null, gems: [],
    };
    const out = bot.decide(snap);
    expect(out.moveX).toBeLessThan(0); // 原点方向（左）へ
  });

  it('GreedySurvivalBot seeks nearest gem when safe (design.md §8.1)', () => {
    const bot = new GreedySurvivalBot();
    // 敵は半径外（安全）、ジェムが 2 つ → 最寄り（右 x=3）へ向かうはず
    const snap: GameSnapshot = {
      tick: 10, playerX: 0, playerY: 0, playerHp: 100, playerMaxHp: 100,
      kills: 1, elapsedSec: 0.17,
      enemies: [{ x: 30, y: 0, hp: 3 }], // 半径外
      bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null,
      gems: [{ x: 3, y: 0, value: 2 }, { x: -8, y: 0, value: 2 }],
    };
    const out = bot.decide(snap);
    expect(out.moveX).toBeGreaterThan(0); // 最寄りジェム（右）へ
    expect(out.moveY).toBeCloseTo(0, 5);
  });

  it('GreedySurvivalBot still flees when enemies are near, even if gems exist', () => {
    const bot = new GreedySurvivalBot();
    // 敵が至近（右）、ジェムも右 → 生存優先で逃走（左）するはず
    const snap: GameSnapshot = {
      tick: 10, playerX: 0, playerY: 0, playerHp: 50, playerMaxHp: 100,
      kills: 1, elapsedSec: 0.17,
      enemies: [{ x: 2, y: 0, hp: 3 }], // 危険圏内
      bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null,
      gems: [{ x: 3, y: 0, value: 2 }],
    };
    const out = bot.decide(snap);
    expect(out.moveX).toBeLessThan(0); // 逃走が優先
  });

  it('GreedySurvivalBot collects gems E2E: picks up at least one gem on a majority of seeds', () => {
    // ボットの「回収能力」を直接検証する（バランス結果ではなく）。
    // xpValue を跳ね上げた content ではジェム 1 個の回収 = レベルアップなので、
    // finalLevel >= 2 が「少なくとも 1 個拾えた」ことの観測になる。
    // DEFAULT_CONTENT でのレベルアップ頻度は content バランスの問題（M6 の領分）。
    const gemRichContent = {
      ...DEFAULT_CONTENT,
      enemyDefs: DEFAULT_CONTENT.enemyDefs.map(e => ({ ...e, xpValue: 100 })),
    };
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const bot = new GreedySurvivalBot();
    const levels = seeds.map(s => runOne(s, bot, gemRichContent, SHORT_CFG).finalLevel);
    const pickedUp = levels.filter(l => l >= 2).length;
    expect(pickedUp).toBeGreaterThan(seeds.length / 2);
  });

  it('GreedySurvivalBot output vector is unit length or zero', () => {
    const bot = new GreedySurvivalBot();
    const snap: GameSnapshot = {
      tick: 5, playerX: 2, playerY: 3, playerHp: 90, playerMaxHp: 100,
      kills: 0, elapsedSec: 0.08,
      enemies: [{ x: 3, y: 4, hp: 3 }],
      bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null, gems: [],
    };
    const out = bot.decide(snap);
    const len = Math.sqrt(out.moveX * out.moveX + out.moveY * out.moveY);
    expect(len).toBeCloseTo(1, 5);
  });
});

describe('bots - determinism with bot (ボット込み決定論)', () => {
  it('same seed + IdleBot -> identical traceChecksum', () => {
    const bot = new IdleBot();
    const a = runOne(42, bot, DEFAULT_CONTENT, SHORT_CFG);
    const b = runOne(42, bot, DEFAULT_CONTENT, SHORT_CFG);
    expect(a.traceChecksum).toBe(b.traceChecksum);
  });

  it('same seed + GreedySurvivalBot -> identical traceChecksum', () => {
    const bot = new GreedySurvivalBot();
    const a = runOne(42, bot, DEFAULT_CONTENT, SHORT_CFG);
    const b = runOne(42, bot, DEFAULT_CONTENT, SHORT_CFG);
    expect(a.traceChecksum).toBe(b.traceChecksum);
  });

  it('different seeds + GreedySurvivalBot -> different traceChecksum', () => {
    const bot = new GreedySurvivalBot();
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const checksums = new Set(seeds.map(s => runOne(s, bot, DEFAULT_CONTENT, SHORT_CFG).traceChecksum));
    // シードが異なれば経路も異なるはず（すべて同一になる確率は天文学的に低い）
    expect(checksums.size).toBeGreaterThan(1);
  });

  it('CRN precondition: fixed seed set reproduces per-seed with GreedySurvivalBot', () => {
    const bot = new GreedySurvivalBot();
    const seeds = [10, 20, 30, 40, 50];
    const run1 = seeds.map(s => runOne(s, bot, DEFAULT_CONTENT, SHORT_CFG).traceChecksum);
    const run2 = seeds.map(s => runOne(s, bot, DEFAULT_CONTENT, SHORT_CFG).traceChecksum);
    expect(run2).toEqual(run1);
  });
});

describe('bots - effectiveness (Tier1 > Tier0)', () => {
  it('GreedySurvivalBot survives longer than IdleBot on average (10+ seeds)', () => {
    // 測定条件: maxDurationSec: 60、seeds 1..12 の 12 本
    // Tier1 が Tier0 の平均生存 tick を上回ることで「動いているフリ」を防ぐ
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const idle = new IdleBot();
    const greedy = new GreedySurvivalBot();

    const idleTicks = seeds.map(s => runOne(s, idle, DEFAULT_CONTENT, SHORT_CFG).survivalTicks);
    const greedyTicks = seeds.map(s => runOne(s, greedy, DEFAULT_CONTENT, SHORT_CFG).survivalTicks);

    const idleAvg = idleTicks.reduce((a, b) => a + b, 0) / idleTicks.length;
    const greedyAvg = greedyTicks.reduce((a, b) => a + b, 0) / greedyTicks.length;

    // greedy は idle より平均生存 tick が多いはず
    expect(greedyAvg).toBeGreaterThan(idleAvg);
  });
});
