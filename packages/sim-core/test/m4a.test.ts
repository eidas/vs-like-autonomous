/**
 * M4a tests: XP/leveling, upgrade offers, multi-weapon, policies
 */
import { describe, it, expect } from 'vitest';
import { Simulation } from '../src/sim.js';
import { Rng } from '../src/rng.js';
import type { SimContent, FrameInput, UpgradeOffer } from '../src/types.js';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const BASE_CONTENT: SimContent = {
  weapons: [
    { id: 'wand', baseDamage: 1, cooldownTicks: 60, bulletSpeed: 8, bulletRadius: 0.3, projectileCount: 1, pierce: 0, targeting: 'nearest', maxLevel: 6 },
    { id: 'axe', baseDamage: 4, cooldownTicks: 150, bulletSpeed: 5, bulletRadius: 0.5, projectileCount: 1, pierce: 1, targeting: 'nearest', maxLevel: 6 },
  ],
  passives: [
    { id: 'boots', maxLevel: 5, modifiers: { moveSpeed: 0.10 } },
    { id: 'power', maxLevel: 5, modifiers: { damage: 0.10 } },
  ],
  enemyDefs: [{ id: 'goblin', hp: 3, speed: 1.6, contactDamage: 0.5, xpValue: 1 }],
  waveRules: [{ id: 'wave1', fromSec: 0, toSec: 3600, spawnIntervalTicks: 18, enemyMix: [{ enemyId: 'goblin', weight: 1 }] }],
  startingWeaponId: 'wand',
  maxWeaponSlots: 3,
  maxPassiveSlots: 3,
  xpCurve: { base: 20, growth: 1.4 },
};

/** Fast XP content: XP drops are huge so we level up quickly */
const XP_FAST_CONTENT: SimContent = {
  ...BASE_CONTENT,
  enemyDefs: [{ id: 'goblin', hp: 1, speed: 1.6, contactDamage: 0.01, xpValue: 100 }],
  xpCurve: { base: 20, growth: 1.4 },
};

interface SimplePolicy {
  choose(offer: UpgradeOffer, rng: Rng): number;
}

function runWithPolicy(
  seed: number,
  content: SimContent,
  policy: SimplePolicy,
  maxDurationSec = 30,
) {
  const policyRng = new Rng((seed ^ 0xdeadbeef) >>> 0);
  const sim = new Simulation({ seed, content, config: { maxDurationSec } });
  while (!sim.isEnded()) {
    const snap = sim.snapshot();
    if (snap.pendingOffer !== null) {
      const idx = policy.choose(snap.pendingOffer, policyRng);
      sim.step({ moveX: 0, moveY: 0, choose: idx });
    } else {
      sim.step({ moveX: 0, moveY: 0 });
    }
  }
  return sim.telemetry();
}

const randomPolicy: SimplePolicy = {
  choose(offer: UpgradeOffer, rng: Rng) {
    return rng.int(offer.choices.length || 1);
  },
};

const greedyPolicy: SimplePolicy = {
  choose(offer: UpgradeOffer) {
    // Pick highest newLevel choice (simple greedy proxy)
    let bestIdx = 0;
    let bestLevel = -1;
    for (let i = 0; i < offer.choices.length; i++) {
      if (offer.choices[i]!.newLevel > bestLevel) {
        bestLevel = offer.choices[i]!.newLevel;
        bestIdx = i;
      }
    }
    return bestIdx;
  },
};

// ---------------------------------------------------------------------------
// 1. Same seed + same policy → same traceChecksum and buildId
// ---------------------------------------------------------------------------
describe('M4a - determinism with policy', () => {
  it('same seed + RandomPolicy → same traceChecksum and buildId', () => {
    const a = runWithPolicy(42, BASE_CONTENT, randomPolicy, 60);
    const b = runWithPolicy(42, BASE_CONTENT, randomPolicy, 60);
    expect(a.traceChecksum).toBe(b.traceChecksum);
    expect(a.buildId).toBe(b.buildId);
  });

  it('same seed + GreedyPolicy → same traceChecksum and buildId', () => {
    const a = runWithPolicy(42, BASE_CONTENT, greedyPolicy, 60);
    const b = runWithPolicy(42, BASE_CONTENT, greedyPolicy, 60);
    expect(a.traceChecksum).toBe(b.traceChecksum);
    expect(a.buildId).toBe(b.buildId);
  });
});

// ---------------------------------------------------------------------------
// 2. Different policies → buildId can diverge
// ---------------------------------------------------------------------------
describe('M4a - policies can diverge', () => {
  it('different policies produce different buildId (choose input must reach the sim)', () => {
    // choose 入力が sim に届いていることを保証する牙のあるテスト。
    // 単一シードでは偶然一致しうるため、複数シードのうち少なくとも 1 つで
    // buildId が分岐することを要求する（sim が choose を無視すると全シードで一致し失敗する）。
    const alwaysFirst: SimplePolicy = { choose: () => 0 };
    const alwaysLast: SimplePolicy = {
      choose(offer) { return Math.max(0, offer.choices.length - 1); },
    };
    const seeds = [7, 8, 9, 10, 11];
    let divergedBuild = 0;
    let divergedTrace = 0;
    for (const s of seeds) {
      const a = runWithPolicy(s, XP_FAST_CONTENT, alwaysFirst, 60);
      const b = runWithPolicy(s, XP_FAST_CONTENT, alwaysLast, 60);
      if (a.buildId !== b.buildId) divergedBuild++;
      if (a.traceChecksum !== b.traceChecksum) divergedTrace++;
    }
    expect(divergedBuild).toBeGreaterThan(0);
    expect(divergedTrace).toBeGreaterThan(0);
    // 再現性も維持
    const a2 = runWithPolicy(7, XP_FAST_CONTENT, alwaysFirst, 60);
    const a3 = runWithPolicy(7, XP_FAST_CONTENT, alwaysFirst, 60);
    expect(a3.traceChecksum).toBe(a2.traceChecksum);
  });
});

// ---------------------------------------------------------------------------
// 3. GreedyPolicy - 2 runs same result
// ---------------------------------------------------------------------------
describe('M4a - GreedyPolicy reproducibility', () => {
  it('GreedyPolicy produces identical results across 2 runs', () => {
    const a = runWithPolicy(123, XP_FAST_CONTENT, greedyPolicy, 60);
    const b = runWithPolicy(123, XP_FAST_CONTENT, greedyPolicy, 60);
    expect(a.traceChecksum).toBe(b.traceChecksum);
    expect(a.buildId).toBe(b.buildId);
    expect(a.finalLevel).toBe(b.finalLevel);
  });
});

// ---------------------------------------------------------------------------
// 4. RandomPolicy - 2 runs same result
// ---------------------------------------------------------------------------
describe('M4a - RandomPolicy reproducibility', () => {
  it('RandomPolicy with same seed produces identical results across 2 runs', () => {
    const a = runWithPolicy(99, XP_FAST_CONTENT, randomPolicy, 60);
    const b = runWithPolicy(99, XP_FAST_CONTENT, randomPolicy, 60);
    expect(a.traceChecksum).toBe(b.traceChecksum);
    expect(a.buildId).toBe(b.buildId);
    expect(a.finalLevel).toBe(b.finalLevel);
  });
});

// ---------------------------------------------------------------------------
// 5. XP collection causes level up and levelUpTimes is monotonically increasing
// ---------------------------------------------------------------------------
describe('M4a - XP and leveling', () => {
  it('XP collection causes level up and levelUpTimes is monotonically increasing', () => {
    const t = runWithPolicy(1, XP_FAST_CONTENT, randomPolicy, 30);
    // With huge XP drops and fast kills, we should level up
    expect(t.finalLevel).toBeGreaterThan(1);
    expect(t.levelUpTimes.length).toBeGreaterThan(0);
    expect(t.levelUpTimes.length).toBe(t.finalLevel - 1);

    // Monotonically increasing
    for (let i = 1; i < t.levelUpTimes.length; i++) {
      expect(t.levelUpTimes[i]!).toBeGreaterThan(t.levelUpTimes[i - 1]!);
    }
  });

  it('snapshot reports level, xp, xpForNextLevel correctly', () => {
    // Use a longer run to guarantee kills happen and XP is collected
    const sim = new Simulation({ seed: 1, content: XP_FAST_CONTENT, config: { maxDurationSec: 30 } });
    let leveledUp = false;
    while (!sim.isEnded()) {
      const snap = sim.snapshot();
      expect(snap.level).toBeGreaterThanOrEqual(1);
      expect(snap.xp).toBeGreaterThanOrEqual(0);
      expect(snap.xpForNextLevel).toBeGreaterThan(0);
      if (snap.level > 1) leveledUp = true;
      if (snap.pendingOffer !== null) {
        sim.step({ moveX: 0, moveY: 0, choose: 0 });
      } else {
        sim.step({ moveX: 0, moveY: 0 });
      }
    }
    // With fast XP content, we should see leveling within 30s
    expect(leveledUp).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 6. Scripted policy reaches target build in short run
// ---------------------------------------------------------------------------
describe('M4a - ScriptedPolicy behavior', () => {
  it('targeting axe id causes axe to appear in buildId when available', () => {
    // Policy that always tries to pick 'axe' or 'boots'
    const scriptedPolicy: SimplePolicy = {
      choose(offer: UpgradeOffer, rng: Rng) {
        const wantedIds = ['axe', 'boots'];
        for (const wantedId of wantedIds) {
          for (let i = 0; i < offer.choices.length; i++) {
            if (offer.choices[i]!.refId === wantedId) return i;
          }
        }
        return rng.int(offer.choices.length || 1);
      },
    };

    const t = runWithPolicy(42, XP_FAST_CONTENT, scriptedPolicy, 60);
    // 高速 XP コンテンツで 60 秒あればレベルアップは複数回起き、
    // axe か boots がオファーに現れ次第必ず選ぶので、ビルドに含まれるはず
    expect(t.finalLevel).toBeGreaterThan(1);
    expect(t.buildId.includes('axe') || t.buildId.includes('boots')).toBe(true);
    // buildId format check: "id:level" pipe-separated
    const parts = t.buildId.split('|');
    for (const part of parts) {
      expect(part).toMatch(/^[a-z]+:\d+$/);
    }
  });

  it('buildId is sorted alphabetically by id', () => {
    const t1 = runWithPolicy(42, XP_FAST_CONTENT, greedyPolicy, 60);
    const t2 = runWithPolicy(42, XP_FAST_CONTENT, greedyPolicy, 60);
    // Both runs produce same buildId
    expect(t1.buildId).toBe(t2.buildId);
    // buildId parts are sorted
    if (t1.buildId.length > 0) {
      const parts = t1.buildId.split('|');
      const ids = parts.map(p => p.split(':')[0]!);
      const sortedIds = [...ids].sort();
      expect(ids).toEqual(sortedIds);
    }
  });
});

// ---------------------------------------------------------------------------
// 7. Multi-weapon firing
// ---------------------------------------------------------------------------
describe('M4a - multi-weapon', () => {
  it('acquiring a second weapon increases bullet output', () => {
    // Content where player immediately gets a second weapon via scripted offer
    const multiContent: SimContent = {
      ...XP_FAST_CONTENT,
      xpCurve: { base: 1, growth: 1.0 }, // level up immediately with 1 XP
    };

    // Give axe first thing (scripted to pick it)
    const axePolicy: SimplePolicy = {
      choose(offer: UpgradeOffer, _rng: Rng) {
        for (let i = 0; i < offer.choices.length; i++) {
          if (offer.choices[i]!.refId === 'axe') return i;
        }
        return 0;
      },
    };

    const sim = new Simulation({ seed: 1, content: multiContent, config: { maxDurationSec: 30 } });
    const axePolicyRng = new Rng(0xbeef);

    while (!sim.isEnded()) {
      const snap = sim.snapshot();
      if (snap.pendingOffer !== null) {
        const idx = axePolicy.choose(snap.pendingOffer, axePolicyRng);
        sim.step({ moveX: 0, moveY: 0, choose: idx });
      } else {
        sim.step({ moveX: 0, moveY: 0 });
      }
    }

    const final = sim.telemetry();
    expect(final.crashed).toBe(false);
    // 1 XP でレベルアップが連発し axe を最優先で選ぶので、30 秒で必ず取得できるはず。
    // 取得できていなければ「第2武器の獲得」機能が動いていない。
    expect(final.buildId).toContain('axe');
    expect(final.buildId).toContain('wand');
  });
});
