import type { UpgradeChoice, UpgradeOffer } from '@game/sim-core';
import { Rng } from '@game/sim-core';
import type { UpgradePolicy } from './types.js';

/**
 * RandomPolicy: picks a random choice (0..2) using Rng — deterministic, no Math.random.
 */
export class RandomPolicy implements UpgradePolicy {
  readonly id = 'random';

  choose(offer: UpgradeOffer, rng?: Rng): number {
    const r = rng ?? new Rng(0xdeadbeef);
    const n = offer.choices.length;
    if (n === 0) return 0;
    return r.int(n);
  }
}

/**
 * GreedyDpsPolicy: picks the choice that maximizes DPS increase.
 * Fully deterministic — no Rng needed.
 */
export class GreedyDpsPolicy implements UpgradePolicy {
  readonly id = 'greedy-dps';

  choose(offer: UpgradeOffer, _rng?: Rng): number {
    const { choices } = offer;
    if (choices.length === 0) return 0;

    let bestIdx = 0;
    let bestScore = -Infinity;

    for (let i = 0; i < choices.length; i++) {
      const score = this._scoreChoice(choices[i]!);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    return bestIdx;
  }

  private _scoreChoice(choice: UpgradeChoice): number {
    if (choice.kind === 'new-weapon' || choice.kind === 'weapon-level') {
      // Approximate DPS at new level for a generic weapon def
      // We use the newLevel to estimate DPS delta
      const lv = choice.newLevel;
      // baseDamage is unknown here — use normalized approximation
      // DPS ∝ damage(lv) * projectileCount / cooldown(lv)
      // damage(lv) = baseDamage * (1 + 0.25*(lv-1))
      // cooldown(lv) = cooldownTicks * 0.92^(lv-1)
      const damageScale = 1 + 0.25 * (lv - 1);
      const cooldownScale = Math.pow(0.92, lv - 1);
      // Relative DPS at new level vs no weapon (or prev level)
      if (choice.kind === 'new-weapon') {
        // New weapon: estimate base DPS contribution (normalized, projectileCount unknown = 1)
        return damageScale / cooldownScale;
      } else {
        // Weapon level: gain is DPS(newLv) - DPS(currentLv)
        const prevLv = choice.currentLevel;
        const prevDamage = 1 + 0.25 * (prevLv - 1);
        const prevCooldown = Math.pow(0.92, prevLv - 1);
        const newDps = damageScale / cooldownScale;
        const prevDps = prevDamage / prevCooldown;
        return newDps - prevDps;
      }
    } else if (choice.kind === 'new-passive' || choice.kind === 'passive-level') {
      // Passives: score as a utility boost (lower than new weapons, but still valuable)
      // Just give them a fixed score based on level gain
      return 0.5 * choice.newLevel;
    }
    return 0;
  }
}

/**
 * ScriptedPolicy: attempts to acquire items in a specified order.
 * Falls back to GreedyDpsPolicy when the next wanted item isn't in the current offer.
 * Deterministic.
 */
export class ScriptedPolicy implements UpgradePolicy {
  readonly id = 'scripted';
  private _build: string[];
  private _greedy = new GreedyDpsPolicy();

  constructor(build: string[]) {
    this._build = build;
  }

  choose(offer: UpgradeOffer, rng?: Rng): number {
    const { choices } = offer;
    if (choices.length === 0) return 0;

    // Find next wanted item not yet acquired (by tracking what we want)
    // We look through the build list for a refId that appears in the current offer
    for (const wantedId of this._build) {
      for (let i = 0; i < choices.length; i++) {
        if (choices[i]!.refId === wantedId) {
          return i;
        }
      }
    }

    // Fallback to greedy
    return this._greedy.choose(offer, rng);
  }
}
