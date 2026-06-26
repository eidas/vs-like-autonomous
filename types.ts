/**
 * M0 時点の最小型定義。
 * 本格的なテレメトリ（kills / 各種 series など §7.2）は M2〜M3 で拡張する。
 * M0 の目的は「決定論エンジンの骨格」と「ハッシュ一致テスト」なので、
 * あらゆる非決定性が表面化するだけの最小フィールドに絞っている。
 */

export interface SimConfig {
  /** 固定タイムステップ（秒）。実時間から切り離す。既定 1/60。 */
  dtSec: number;
  /** 1 ラン上限（秒）。既定 1800（30 分）。 */
  maxDurationSec: number;
  playerHp: number;
  contactRadius: number;
  /** 接触 1 回あたり、1 tick で与える接触ダメージ。 */
  contactDamage: number;
  /** 敵の基準速度（units/秒）。実際の速度は spawn 時に rng で個体ジッタを掛ける。 */
  enemySpeed: number;
  spawnIntervalTicks: number;
  spawnRingRadius: number;
}

export interface SimInput {
  seed: number;
  /** 一部だけ上書き可。残りは既定値（§sim.ts DEFAULTS）。 */
  config?: Partial<SimConfig>;
}

export type EndedReason = 'died' | 'survived';

export interface RunTelemetry {
  seed: number;
  endedReason: EndedReason;
  survivalTicks: number;
  survivalTimeSec: number;
  peakEntityCount: number;
  totalContactEvents: number;
  playerHpRemaining: number;
  /** 毎 tick で全エンティティ状態を畳み込む。どこかで状態が分岐すれば値が変わる。 */
  traceChecksum: number;
  /** rng 内部状態の最終値。呼び出し回数が同じなら一致する決定論カナリア。 */
  rngFinalState: number;
}
