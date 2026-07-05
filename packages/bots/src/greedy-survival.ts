import type { FrameInput, GameSnapshot } from '@game/sim-core';
import type { Bot } from './types.js';

/**
 * Tier 1: greedy-survival ボット。
 *
 * design.md §8.1 の定義どおり「ポテンシャル場操舵だけの軽量・決定論的ボット」。
 * 「最も近い/密な敵クラスタから離れ、安全なときだけ最寄りジェムへ」を
 * if/else の優先順位でなく力の合成で実現する（優先順位型はジェム接近と逃走の
 * 振動を起こし、ジェムを永遠に拾えないことが実測で判明している）。
 *
 * 力の設計（決定論的・純関数・Math.random 禁止・添字昇順の走査）:
 * - 敵: 斥力 W_ENEMY / d²（近いほど急激に強く、遠い敵はほぼ無視）
 * - ジェム: 引力 W_GEM / d（緩やか。敵斥力が近距離で必ず勝つ）
 * - 原点: 弱い定引力（マップ端への逸走防止。ジェム・敵の力に負ける）
 * 合成ベクトルを正規化して返す（速度は sim 側で playerSpeed を掛ける）。
 *
 * 内部状態を持たないため、同一 snapshot → 同一出力が保証される。
 */

const ENEMY_REPULSE_RADIUS_SQ = 8 * 8;   // これより遠い敵は無視
const GEM_ATTRACT_RADIUS_SQ = 12 * 12;   // これより遠いジェムは無視
const W_ENEMY = 6;                       // 斥力係数（1/d² に掛ける）
const W_GEM = 1;                         // 引力係数（1/d に掛ける）
const W_ORIGIN = 0.05;                   // 原点への弱い定引力
const EPS = 1e-6;

export class GreedySurvivalBot implements Bot {
  readonly id = 'greedy-survival';

  decide(snapshot: GameSnapshot): FrameInput {
    const { playerX, playerY, enemies, gems } = snapshot;

    let fx = 0;
    let fy = 0;

    // 敵の斥力（1/d²）
    for (const enemy of enemies) {
      const dx = playerX - enemy.x;
      const dy = playerY - enemy.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > ENEMY_REPULSE_RADIUS_SQ || d2 < EPS) continue;
      const d = Math.sqrt(d2);
      const f = W_ENEMY / d2;
      fx += (dx / d) * f;
      fy += (dy / d) * f;
    }

    // ジェムの引力（1/d）
    for (const gem of gems) {
      const dx = gem.x - playerX;
      const dy = gem.y - playerY;
      const d2 = dx * dx + dy * dy;
      if (d2 > GEM_ATTRACT_RADIUS_SQ || d2 < EPS) continue;
      const d = Math.sqrt(d2);
      const f = W_GEM / d;
      fx += (dx / d) * f;
      fy += (dy / d) * f;
    }

    // 原点への弱い定引力（逸走防止）
    const originDist = Math.sqrt(playerX * playerX + playerY * playerY);
    if (originDist > EPS) {
      fx += (-playerX / originDist) * W_ORIGIN;
      fy += (-playerY / originDist) * W_ORIGIN;
    }

    const len = Math.sqrt(fx * fx + fy * fy);
    if (len < EPS) {
      return { moveX: 0, moveY: 0 };
    }
    return { moveX: fx / len, moveY: fy / len };
  }
}
