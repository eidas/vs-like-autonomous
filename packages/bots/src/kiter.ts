import type { FrameInput, GameSnapshot } from '@game/sim-core';
import type { Bot } from './types.js';

/**
 * Tier 2: kiter ボット（design.md §8.1）。
 *
 * 「円を描いて敵を背後の一塊に誘導し範囲武器を最大化。上級者を模す。」
 * greedy-survival と同じ流儀（ポテンシャル場の合成・決定論的・純関数・内部状態なし・
 * Math.random 禁止・添字昇順の走査）だが、力の中身が「逃走」ではなく「軌道運動」になる。
 *
 * 力の設計（凍結アルゴリズム骨子。M7-kickoff-prompt.md §1。定数は実測で調整）:
 * 1. 敵の重心 C を計算する。
 * 2. 軌道運動: プレイヤーを C の周囲半径 R_TARGET の円軌道に乗せる。
 *    - 接線成分: ベクトル C→P を +90°回転（反時計回り固定）した単位ベクトル。
 *    - 半径補正成分: k_r·(dist(P,C) − R_TARGET) を P→C 方向に加える
 *      （軌道より外側なら内向きに引き戻し、内側なら外向きに押し出す）。
 *    - 近接緊急斥力: 半径 EMERGENCY_RADIUS 以内の敵からの 1/d² 斥力（軌道半径を割った
 *      至近距離での接触回避。軌道運動よりはるかに強く効かせる）。
 * 3. ジェム回収: 危険圏（DANGER_RADIUS 以内）に敵がいないときだけジェム引力（1/d）を加える
 *    （軌道成分より弱い重みで、軌道運動を大きく乱さない）。
 * 4. 敵がいなければ原点への弱い定引力のみ（迷子防止）。
 *
 * 合成ベクトルを正規化して返す（速度は sim 側で playerSpeed を掛ける）。
 * 内部状態を持たないため、同一 snapshot → 同一出力が保証される。
 */

// 定数は実測で調整（M7-kickoff-prompt.md §1）。「敵速度 ×1.5」の強圧 content・
// 120 CRN シード（seeds 1..120）で KiterBot 平均生存 3577.8 ticks > GreedySurvivalBot
// 平均生存 3345.3 ticks（ceiling 119/120 vs 109/120）を実測して以下の値に固定した
// （調整過程は M7 実装報告を参照。x2.5 以上では kiter も崩れることを確認済み＝測定系は健全）。
const ORBIT_RADIUS_TARGET = 7; // R_TARGET
const ORBIT_RADIAL_GAIN = 1.0; // k_r（半径補正の強さ）
const W_TANGENT = 1.0; // 接線成分の重み

const EMERGENCY_RADIUS_SQ = 4.0 * 4.0; // 近接緊急斥力の半径
const W_EMERGENCY = 12; // 近接緊急斥力の係数（1/d² に掛ける。greedy-survival W_ENEMY より強い）

const DANGER_RADIUS_SQ = 5.5 * 5.5; // この範囲に敵がいれば「危険」＝ジェムを無視
const GEM_ATTRACT_RADIUS_SQ = 12 * 12;
const W_GEM = 0.35; // ジェム引力の重み（軌道成分より弱く）

const W_ORIGIN = 0.05; // 敵がいないときの原点への弱い定引力
const EPS = 1e-6;

export class KiterBot implements Bot {
  readonly id = 'kiter';

  decide(snapshot: GameSnapshot): FrameInput {
    const { playerX, playerY, enemies, gems } = snapshot;

    let fx = 0;
    let fy = 0;

    if (enemies.length === 0) {
      // 敵がいなければ原点弱引力のみ
      const originDist = Math.sqrt(playerX * playerX + playerY * playerY);
      if (originDist > EPS) {
        fx += (-playerX / originDist) * W_ORIGIN;
        fy += (-playerY / originDist) * W_ORIGIN;
      }
      const len0 = Math.sqrt(fx * fx + fy * fy);
      if (len0 < EPS) return { moveX: 0, moveY: 0 };
      return { moveX: fx / len0, moveY: fy / len0 };
    }

    // 敵の重心 C（添字昇順の走査で決定論を保つ）
    let cx = 0;
    let cy = 0;
    for (const enemy of enemies) {
      cx += enemy.x;
      cy += enemy.y;
    }
    cx /= enemies.length;
    cy /= enemies.length;

    // C→P ベクトル（重心からプレイヤーへ）
    const px = playerX - cx;
    const py = playerY - cy;
    const dist = Math.sqrt(px * px + py * py);

    if (dist > EPS) {
      // 接線成分: C→P を +90° 回転（反時計回り固定）した単位ベクトル
      const tx = -py / dist;
      const ty = px / dist;
      fx += tx * W_TANGENT;
      fy += ty * W_TANGENT;

      // 半径補正成分: (dist - R_TARGET) を P→C 方向（軌道の外なら内向き、内なら外向き）
      const radialMag = ORBIT_RADIAL_GAIN * (dist - ORBIT_RADIUS_TARGET);
      fx += (-px / dist) * radialMag;
      fy += (-py / dist) * radialMag;
    }
    // dist ≈ 0（プレイヤーが重心とほぼ重なる特殊ケース）は接線・半径補正とも方向不定なので
    // それらは寄与せず、下の近接緊急斥力・ジェム引力のみで動く。

    // 近接緊急斥力（半径 EMERGENCY_RADIUS 以内、1/d²、添字昇順）
    for (const enemy of enemies) {
      const dx = playerX - enemy.x;
      const dy = playerY - enemy.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > EMERGENCY_RADIUS_SQ || d2 < EPS) continue;
      const d = Math.sqrt(d2);
      const f = W_EMERGENCY / d2;
      fx += (dx / d) * f;
      fy += (dy / d) * f;
    }

    // ジェム引力（危険圏に敵がいないときのみ、1/d、添字昇順）
    let dangerNear = false;
    for (const enemy of enemies) {
      const dx = playerX - enemy.x;
      const dy = playerY - enemy.y;
      if (dx * dx + dy * dy <= DANGER_RADIUS_SQ) {
        dangerNear = true;
        break;
      }
    }
    if (!dangerNear) {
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
    }

    const len = Math.sqrt(fx * fx + fy * fy);
    if (len < EPS) {
      return { moveX: 0, moveY: 0 };
    }
    return { moveX: fx / len, moveY: fy / len };
  }
}
