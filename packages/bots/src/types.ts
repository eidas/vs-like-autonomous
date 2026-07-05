import type { FrameInput, GameSnapshot, UpgradeOffer } from '@game/sim-core';
import type { Rng } from '@game/sim-core';

/**
 * プレイ AI の共通インターフェース。
 * ボットは GameSnapshot のみを参照し、sim 内部状態に直接アクセスしない。
 */
export interface Bot {
  readonly id: string;
  decide(snapshot: GameSnapshot): FrameInput;
}

/**
 * アップグレード選択ポリシー。
 * pendingOffer があるときにどの選択肢（0..2）を選ぶかを決定する。
 */
export interface UpgradePolicy {
  readonly id: string;
  choose(offer: UpgradeOffer, rng?: Rng): number;
}
