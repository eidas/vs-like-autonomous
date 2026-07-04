import type { FrameInput, GameSnapshot } from '@game/sim-core';

/**
 * プレイ AI の共通インターフェース。
 * ボットは GameSnapshot のみを参照し、sim 内部状態に直接アクセスしない。
 */
export interface Bot {
  readonly id: string;
  decide(snapshot: GameSnapshot): FrameInput;
}
