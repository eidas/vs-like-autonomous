import type { FrameInput, GameSnapshot } from '@game/sim-core';
import type { Bot } from './types.js';

/**
 * Tier 1: greedy-survival ボット。
 *
 * 移動ルール（決定論的・純関数・Math.random 禁止）:
 *
 * 1. 一定半径（DANGER_RADIUS）内にいる全敵の重心を計算する。
 * 2. 敵の重心が存在する場合、プレイヤーから重心方向の逆ベクトルへ移動する
 *    （近くの敵の塊から逃げる方向）。
 * 3. 危険圏内に敵がいない場合は、原点（0,0）方向へ戻る
 *    （マップの端に逃げ続けるのを防ぐ）。
 * 4. 移動ベクトルは正規化して渡す（速度は sim 側で playerSpeed を掛ける）。
 *
 * 内部状態を持たないため、同一 snapshot → 同一出力が保証される。
 */

const DANGER_RADIUS = 5;
const DANGER_RADIUS_SQ = DANGER_RADIUS * DANGER_RADIUS;

export class GreedySurvivalBot implements Bot {
  readonly id = 'greedy-survival';

  decide(snapshot: GameSnapshot): FrameInput {
    const { playerX, playerY, enemies } = snapshot;

    // 危険圏内の敵だけを収集し、重心を計算する
    let sumX = 0;
    let sumY = 0;
    let nearCount = 0;

    for (const enemy of enemies) {
      const dx = enemy.x - playerX;
      const dy = enemy.y - playerY;
      const distSq = dx * dx + dy * dy;
      if (distSq <= DANGER_RADIUS_SQ) {
        sumX += enemy.x;
        sumY += enemy.y;
        nearCount++;
      }
    }

    let moveX: number;
    let moveY: number;

    if (nearCount > 0) {
      // 近くの敵の重心からプレイヤーへ向かうベクトルの逆 = 敵から離れる方向
      const centroidX = sumX / nearCount;
      const centroidY = sumY / nearCount;
      // プレイヤー → 重心 のベクトルを反転（重心 → プレイヤー ではなく、その逆）
      moveX = playerX - centroidX;
      moveY = playerY - centroidY;
    } else {
      // 安全なら原点方向へ戻る
      moveX = -playerX;
      moveY = -playerY;
    }

    // ゼロベクトルの場合は静止
    const len = Math.sqrt(moveX * moveX + moveY * moveY);
    if (len < 1e-6) {
      return { moveX: 0, moveY: 0 };
    }

    // 正規化（sim 側で playerSpeed を掛けるため大きさ 1 で返す）
    return { moveX: moveX / len, moveY: moveY / len };
  }
}
