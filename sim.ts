/**
 * 決定論的・ヘッドレス・固定タイムステップの sim 本体（M0 最小実装）。
 *
 * 設計上の不変条件（§3, §4）：
 *  - 描画・入力・音声・壁時計に一切依存しない純粋関数。
 *  - 乱数はすべて Rng（mulberry32）経由。
 *  - エンティティは構造体配列（SoA: 並列な数値配列）で保持し、添字昇順で反復する
 *    （順序非依存コンテナを使わない）。
 *
 * M0 ではプレイヤーは原点に静止（ボットは M2、武器・XP は M1 以降）。
 * 敵がリング外周から個体速度で原点へ収束し、接触でプレイヤー HP を削る。
 * spawn 方向と個体速度ジッタが seed 依存なので、結果（死亡時刻・軌跡）は seed で変わる。
 */
import { Rng } from './rng';
import type { EndedReason, RunTelemetry, SimConfig, SimInput } from './types';

const DEFAULTS: SimConfig = {
  dtSec: 1 / 60,
  maxDurationSec: 1800,
  playerHp: 100,
  contactRadius: 0.5,
  contactDamage: 0.5,
  enemySpeed: 1.6,
  spawnIntervalTicks: 18,
  spawnRingRadius: 12,
};

// traceChecksum 用：浮動小数を 32bit 整数ペアとして取り出して畳み込む。
const _f64 = new Float64Array(1);
const _u32 = new Uint32Array(_f64.buffer);

function foldChecksum(acc: number, x: number): number {
  _f64[0] = x;
  let h = acc >>> 0;
  h = Math.imul(h ^ _u32[0]!, 0x01000193) >>> 0;
  h = Math.imul(h ^ _u32[1]!, 0x01000193) >>> 0;
  return h >>> 0;
}

export function runSimulation(input: SimInput): RunTelemetry {
  const cfg: SimConfig = { ...DEFAULTS, ...(input.config ?? {}) };
  const rng = new Rng(input.seed);

  // プレイヤー（M0 は原点静止）
  const px = 0;
  const py = 0;
  let playerHp = cfg.playerHp;

  // 敵：structure-of-arrays
  const ex: number[] = [];
  const ey: number[] = [];
  const es: number[] = []; // 個体速度（units/秒）

  const totalTicks = Math.floor(cfg.maxDurationSec / cfg.dtSec);
  const contactSq = cfg.contactRadius * cfg.contactRadius;

  let peakEntityCount = 0;
  let totalContactEvents = 0;
  let traceChecksum = 0;
  let endedReason: EndedReason = 'survived';
  let tick = 0;

  for (tick = 0; tick < totalTicks; tick++) {
    // --- spawn（リング外周。三角関数を避け、方向ベクトルを引いて正規化）---
    if (tick % cfg.spawnIntervalTicks === 0) {
      let dx = rng.range(-1, 1);
      let dy = rng.range(-1, 1);
      let len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-6) {
        dx = 1;
        dy = 0;
        len = 1;
      }
      ex.push(px + (dx / len) * cfg.spawnRingRadius);
      ey.push(py + (dy / len) * cfg.spawnRingRadius);
      es.push(cfg.enemySpeed * rng.range(0.8, 1.2));
    }

    // --- 敵更新（原点へ追尾）＋接触判定。添字昇順で決定論的に反復 ---
    for (let i = 0; i < ex.length; i++) {
      const step = es[i]! * cfg.dtSec;
      let dx = px - ex[i]!;
      let dy = py - ey[i]!;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len > 1e-6) {
        ex[i]! += (dx / len) * step;
        ey[i]! += (dy / len) * step;
      }
      const cdx = px - ex[i]!;
      const cdy = py - ey[i]!;
      if (cdx * cdx + cdy * cdy <= contactSq) {
        playerHp -= cfg.contactDamage;
        totalContactEvents++;
      }
    }

    if (ex.length > peakEntityCount) peakEntityCount = ex.length;

    // --- トレースチェックサム（あらゆる状態分岐を拾う）---
    traceChecksum = foldChecksum(traceChecksum, playerHp);
    for (let i = 0; i < ex.length; i++) {
      traceChecksum = foldChecksum(traceChecksum, ex[i]!);
      traceChecksum = foldChecksum(traceChecksum, ey[i]!);
    }

    if (playerHp <= 0) {
      endedReason = 'died';
      break;
    }
  }

  const survivalTicks = endedReason === 'died' ? tick + 1 : totalTicks;

  return {
    seed: input.seed,
    endedReason,
    survivalTicks,
    survivalTimeSec: survivalTicks * cfg.dtSec,
    peakEntityCount,
    totalContactEvents,
    playerHpRemaining: playerHp,
    traceChecksum,
    rngFinalState: rng.getState(),
  };
}
