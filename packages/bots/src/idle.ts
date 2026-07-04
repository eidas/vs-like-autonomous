import type { FrameInput, GameSnapshot } from '@game/sim-core';
import type { Bot } from './types.js';

/**
 * Tier 0: idle ボット。
 * 常に静止する（moveX: 0, moveY: 0）。
 * ベースライン比較用。
 */
export class IdleBot implements Bot {
  readonly id = 'idle';

  decide(_snapshot: GameSnapshot): FrameInput {
    return { moveX: 0, moveY: 0 };
  }
}
