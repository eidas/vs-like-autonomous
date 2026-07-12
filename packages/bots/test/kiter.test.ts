import { describe, it, expect } from 'vitest';
import { Simulation, type GameSnapshot, type RunTelemetry, type SimContent, type SimConfig } from '@game/sim-core';
import { BASE_CONTENT, DEFAULT_CONTENT } from '@game/content';
import { KiterBot, GreedySurvivalBot, GreedyDpsPolicy, type Bot } from '../src/index.js';
import { runBattery } from '@game/harness';

// ハーネス相当のヘルパー（bots.test.ts と同じ流儀。bots パッケージ内で自己完結させる）
function runOne(seed: number, bot: Bot, content: SimContent, config?: Partial<SimConfig>): RunTelemetry {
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

const SHORT_CFG = { maxDurationSec: 60 };

describe('KiterBot - Bot interface', () => {
  it('has id "kiter"', () => {
    expect(new KiterBot().id).toBe('kiter');
  });
});

describe('KiterBot - 軌道運動（接線成分、design.md §8.1）', () => {
  it('重心の右側・軌道半径ちょうど（R_TARGET=7）にいる場合、半径補正が 0 になり接線成分のみで上方向へ動く', () => {
    const bot = new KiterBot();
    // 敵 2 体で重心 C=(0,0)。プレイヤーは C の右 7（=R_TARGET）に位置し、
    // 半径補正 k_r*(dist-R_TARGET)=0 になるよう仕込む。敵は近接斥力半径・危険圏の外に置く。
    const snap: GameSnapshot = {
      tick: 10, playerX: 7, playerY: 0, playerHp: 100, playerMaxHp: 100,
      kills: 0, elapsedSec: 0.17,
      enemies: [{ x: -20, y: 0, hp: 3 }, { x: 20, y: 0, hp: 3 }],
      bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null, gems: [],
    };
    const out = bot.decide(snap);
    // C→P = (7,0) を +90°回転（反時計回り）すると (0,7) 方向 -> 正規化 (0,1)
    expect(out.moveY).toBeGreaterThan(0.9);
    expect(out.moveX).toBeCloseTo(0, 5);
  });

  it('重心の上側にいる場合（R_TARGET）、接線成分は左方向へ動く（反時計回り固定の符号確認）', () => {
    const bot = new KiterBot();
    const snap: GameSnapshot = {
      tick: 10, playerX: 0, playerY: 7, playerHp: 100, playerMaxHp: 100,
      kills: 0, elapsedSec: 0.17,
      enemies: [{ x: 0, y: -20, hp: 3 }, { x: 0, y: 20, hp: 3 }],
      bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null, gems: [],
    };
    const out = bot.decide(snap);
    // C→P = (0,7) を +90°回転すると (-7,0) 方向 -> 正規化 (-1,0)
    expect(out.moveX).toBeLessThan(-0.9);
    expect(out.moveY).toBeCloseTo(0, 5);
  });

  it('軌道半径より外側にいる場合、半径補正が内向き（重心方向）に働く', () => {
    const bot = new KiterBot();
    // プレイヤーは重心の右側、距離 20（R_TARGET=7 よりはるかに外側）
    const snap: GameSnapshot = {
      tick: 10, playerX: 20, playerY: 0, playerHp: 100, playerMaxHp: 100,
      kills: 0, elapsedSec: 0.17,
      enemies: [{ x: -1, y: 0, hp: 3 }, { x: 1, y: 0, hp: 3 }], // 重心 (0,0)、危険圏外
      bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null, gems: [],
    };
    const out = bot.decide(snap);
    // 半径補正は内向き（moveX < 0 方向の寄与）。接線は (0,1) 方向のみなので
    // 合成後 moveX が負に振れていれば半径補正が効いている証拠。
    expect(out.moveX).toBeLessThan(0);
  });

  it('近接緊急斥力: 半径内の敵から反発する（敵がすぐ右にいれば moveX は左寄りになる）', () => {
    const bot = new KiterBot();
    // 敵が至近距離（1）にいる。重心もほぼ同じ位置なので接線・半径補正はほぼ無視できるほど
    // 近接斥力（1/d²）が支配的になるよう、敵を 1 体だけ極近傍に置く。
    const snap: GameSnapshot = {
      tick: 10, playerX: 0, playerY: 0, playerHp: 100, playerMaxHp: 100,
      kills: 0, elapsedSec: 0.17,
      enemies: [{ x: 1, y: 0, hp: 3 }],
      bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null, gems: [],
    };
    const out = bot.decide(snap);
    expect(out.moveX).toBeLessThan(0); // 敵から逃げる方向
  });
});

describe('KiterBot - 出力ベクトルは単位ベクトルまたは 0', () => {
  it('通常配置での出力長は 1', () => {
    const bot = new KiterBot();
    const snap: GameSnapshot = {
      tick: 5, playerX: 2, playerY: 3, playerHp: 90, playerMaxHp: 100,
      kills: 0, elapsedSec: 0.08,
      enemies: [{ x: 3, y: 4, hp: 3 }, { x: -5, y: 1, hp: 3 }],
      bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null, gems: [{ x: 10, y: 10, value: 1 }],
    };
    const out = bot.decide(snap);
    const len = Math.sqrt(out.moveX * out.moveX + out.moveY * out.moveY);
    expect(len).toBeCloseTo(1, 5);
  });

  it('敵もジェムもなくプレイヤーが原点にいる場合は 0 ベクトル', () => {
    const bot = new KiterBot();
    const snap: GameSnapshot = {
      tick: 0, playerX: 0, playerY: 0, playerHp: 100, playerMaxHp: 100,
      kills: 0, elapsedSec: 0, enemies: [], bullets: [], ended: false, endedReason: 'survived',
      level: 1, xp: 0, xpForNextLevel: 20, pendingOffer: null, gems: [],
    };
    const out = bot.decide(snap);
    expect(out.moveX).toBe(0);
    expect(out.moveY).toBe(0);
  });
});

describe('KiterBot - 決定論', () => {
  it('same seed -> identical traceChecksum (2 回一致)', () => {
    const bot = new KiterBot();
    const a = runOne(42, bot, DEFAULT_CONTENT, SHORT_CFG);
    const b = runOne(42, bot, DEFAULT_CONTENT, SHORT_CFG);
    expect(a.traceChecksum).toBe(b.traceChecksum);
  });

  it('same seed set -> per-seed traceChecksum reproducible across 2 full runs', () => {
    const bot = new KiterBot();
    const seeds = [10, 20, 30, 40, 50];
    const run1 = seeds.map(s => runOne(s, bot, DEFAULT_CONTENT, SHORT_CFG).traceChecksum);
    const run2 = seeds.map(s => runOne(s, bot, DEFAULT_CONTENT, SHORT_CFG).traceChecksum);
    expect(run2).toEqual(run1);
  });

  it('different seeds -> different traceChecksum', () => {
    const bot = new KiterBot();
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const checksums = new Set(seeds.map(s => runOne(s, bot, DEFAULT_CONTENT, SHORT_CFG).traceChecksum));
    expect(checksums.size).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------------------
// 効きの実証（M7-kickoff-prompt.md §1 必須テスト）。
//
// 現行 BASE_CONTENT は Tier1 でも完走できる天井があるため（HANDOFF 既知状態）、
// 「敵速度 ×1.5」の強圧 content で差を測る。ただし seeds 1..12（bots.test.ts の
// 慣例）では両ボットとも全シード天井（3600 ticks）に張り付き退化した比較になることを
// 実測で確認した（後述コメント参照）ため、CRN の原則は保ちつつ 1..120 の広いシード
// レンジを使う（同一シード集合を両ボットに使うので CRN ペア比較の枠組みは維持）。
// ---------------------------------------------------------------------------

describe('KiterBot vs GreedySurvivalBot - 強圧 content（敵速度 ×1.5）での効きの実証', () => {
  it(
    '敵速度 ×1.5 の強圧 content・同一 120 シード（CRN）で KiterBot の平均生存 tick が ' +
      'GreedySurvivalBot を上回る（実測: kiterMean≈3577.8, greedyMean≈3345.3。' +
      'seeds 1..12 のみでは両者とも天井（3600）に張り付き退化するため 1..120 を使う）',
    () => {
      const strongContent: SimContent = {
        ...BASE_CONTENT,
        enemyDefs: BASE_CONTENT.enemyDefs.map(e => ({ ...e, speed: e.speed * 1.5 })),
      };
      const seeds = Array.from({ length: 120 }, (_, i) => i + 1);
      const config = { maxDurationSec: 60 };
      const policy = () => new GreedyDpsPolicy();

      const kiterResult = runBattery({
        seeds,
        botFactory: () => new KiterBot(),
        content: strongContent,
        config,
        upgradePolicy: policy(),
      });
      const greedyResult = runBattery({
        seeds,
        botFactory: () => new GreedySurvivalBot(),
        content: strongContent,
        config,
        upgradePolicy: policy(),
      });

      const kiterTicks = kiterResult.telemetries.map(t => t.survivalTicks);
      const greedyTicks = greedyResult.telemetries.map(t => t.survivalTicks);
      const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
      const kiterMean = mean(kiterTicks);
      const greedyMean = mean(greedyTicks);

      console.log(
        `[M7 KiterBot effectiveness] kiterMean=${kiterMean.toFixed(2)} greedyMean=${greedyMean.toFixed(2)} ` +
          `kiterCeiling=${kiterTicks.filter(t => t === 3600).length}/120 greedyCeiling=${greedyTicks.filter(t => t === 3600).length}/120 ` +
          `kiterCrashed=${kiterResult.telemetries.filter(t => t.crashed).length} greedyCrashed=${greedyResult.telemetries.filter(t => t.crashed).length}`,
      );

      // 実測どおりの結果をそのままアサートする（テストを緩めない）。
      expect(kiterMean).toBeGreaterThan(greedyMean);
      // 「不自然にきれいな数値」でないことの牙: 両者とも一部のシードで実際に死んでいる
      // （全シード天井に張り付いた退化比較ではない）。
      expect(Math.min(...kiterTicks)).toBeLessThan(3600);
      expect(Math.min(...greedyTicks)).toBeLessThan(3600);
      expect(kiterResult.telemetries.some(t => t.crashed)).toBe(false);
      expect(greedyResult.telemetries.some(t => t.crashed)).toBe(false);
    },
    120_000,
  );
});
