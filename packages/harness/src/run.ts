import { Simulation, Rng, type SimContent, type RunTelemetry, type SimConfig } from '@game/sim-core';
import type { Bot, UpgradePolicy } from '@game/bots';
import { RandomPolicy, ScriptedPolicy } from '@game/bots';

/**
 * 1 ラン実行して RunTelemetry を返す。
 *
 * ループは「snapshot → bot.decide → sim.step」。
 * pendingOffer が存在する場合は upgradePolicy.choose() を使ってアップグレードを解決する。
 * renderer に依存せず、Node/tsx で完結する。
 * 壁時計は使用しない（performance.now は呼び出し元 runBattery のみ使用）。
 *
 * 例外が発生した場合は部分テレメトリを返し、crashed: true を立てる。
 */
export function runOne(
  seed: number,
  bot: Bot,
  content: SimContent,
  config?: Partial<SimConfig>,
  upgradePolicy?: UpgradePolicy,
): RunTelemetry {
  const policy = upgradePolicy ?? new RandomPolicy();
  // Deterministic Rng for RandomPolicy when seeded from run seed
  const policyRng = new Rng((seed ^ 0xdeadbeef) >>> 0);

  const sim = new Simulation({ seed, content, config });
  try {
    while (!sim.isEnded()) {
      const snap = sim.snapshot();
      if (snap.pendingOffer !== null) {
        // Resolve the pending offer
        const choiceIdx = policy.choose(snap.pendingOffer, policyRng);
        sim.step({ moveX: 0, moveY: 0, choose: choiceIdx });
      } else {
        const input = bot.decide(snap);
        sim.step(input);
      }
    }
    return sim.telemetry();
  } catch (err) {
    // 例外は握り潰さず、部分テレメトリ + crashed: true を返す
    console.error(`[runOne] seed=${seed} crashed:`, err);
    const partial = sim.telemetry();
    return { ...partial, crashed: true };
  }
}

export interface BatteryResult {
  telemetries: RunTelemetry[];
  wallTimeMs: number;
  runsPerMinute: number;
}

export interface BatteryConfig {
  seeds: number[];
  botFactory: () => Bot;
  content: SimContent;
  config?: Partial<SimConfig>;
  upgradePolicy?: UpgradePolicy;
}

/**
 * シード列を順に実行し、バッテリー結果を返す。
 *
 * wallTimeMs の計測には performance.now() を使用する（ハーネス側の実行時間計測は許可）。
 */
export function runBattery(opts: BatteryConfig): BatteryResult {
  const { seeds, botFactory, content, config, upgradePolicy } = opts;

  const start = performance.now();
  const telemetries: RunTelemetry[] = [];

  for (const seed of seeds) {
    const bot = botFactory();
    telemetries.push(runOne(seed, bot, content, config, upgradePolicy));
  }

  const wallTimeMs = performance.now() - start;
  const runsPerMinute = wallTimeMs > 0 ? (seeds.length / wallTimeMs) * 60_000 : 0;

  return { telemetries, wallTimeMs, runsPerMinute };
}

// ---------------------------------------------------------------------------
// runBuildMatrix
// ---------------------------------------------------------------------------

export interface BuildMatrixOpts {
  /**
   * 各ビルドのターゲットアイテム ID 列。ScriptedPolicy に渡す。
   * 例: [['wand'], ['axe'], ['knife'], ['orbit']]
   */
  targetBuilds: string[][];
  /** CRN: 全ビルド同一シード集合。 */
  seeds: number[];
  content: SimContent;
  config?: Partial<SimConfig>;
  botFactory: () => Bot;
}

export interface BuildMatrixEntry {
  /** ターゲット指定の正規化キー（build.join('|')）。 */
  buildId: string;
  telemetries: RunTelemetry[];
}

/**
 * ビルド行列バッテリー（design.md §10.5 CRN）。
 *
 * 各 targetBuild に対し ScriptedPolicy(build) で全シードを実行する。
 * 全ビルドが同一シード集合を使うため CRN の原則を満たす。
 * 壁時計は使用しない（runOne が保証）。
 */
export function runBuildMatrix(opts: BuildMatrixOpts): BuildMatrixEntry[] {
  const { targetBuilds, seeds, content, config, botFactory } = opts;

  return targetBuilds.map(build => {
    const buildId = build.join('|');
    const policy = new ScriptedPolicy(build);
    const telemetries: RunTelemetry[] = [];

    for (const seed of seeds) {
      const bot = botFactory();
      telemetries.push(runOne(seed, bot, content, config, policy));
    }

    return { buildId, telemetries };
  });
}
