export interface SimConfig {
  dtSec: number;
  maxDurationSec: number;
  playerHp: number;
  playerSpeed: number;
  contactRadius: number;
  spawnRingRadius: number;
  /** Width of each telemetry bin in seconds. Default: 5. */
  telemetryBinSec: number;
}

export interface FrameInput {
  moveX: number;
  moveY: number;
}

export interface WeaponDef {
  id: string;
  damage: number;
  cooldownTicks: number;
  bulletSpeed: number;
  bulletRadius: number;
}

export interface EnemyDef {
  id: string;
  hp: number;
  speed: number;
  contactDamage: number;
}

export interface WaveRule {
  id: string;
  enemyId: string;
  spawnIntervalTicks: number;
}

export interface SimContent {
  weapon: WeaponDef;
  enemyDefs: EnemyDef[];
  waveRules: WaveRule[];
}

export interface SimInit {
  seed: number;
  content: SimContent;
  config?: Partial<SimConfig>;
}

export interface GameSnapshot {
  tick: number;
  playerX: number;
  playerY: number;
  playerHp: number;
  playerMaxHp: number;
  kills: number;
  elapsedSec: number;
  enemies: ReadonlyArray<{ x: number; y: number; hp: number }>;
  bullets: ReadonlyArray<{ x: number; y: number }>;
  ended: boolean;
  endedReason: EndedReason;
}

export type EndedReason = 'died' | 'survived';

export interface RunTelemetry {
  seed: number;
  endedReason: EndedReason;
  survivalTicks: number;
  survivalTimeSec: number;
  peakEntityCount: number;
  totalContactEvents: number;
  kills: number;
  playerHpRemaining: number;
  traceChecksum: number;
  rngFinalState: number;
  /** Per-bin average enemy count. Bin width = SimConfig.telemetryBinSec. */
  enemyPressureSeries: number[];
  /** Per-bin kill count. */
  clearPowerSeries: number[];
  /** Per-bin total damage dealt to enemies. */
  damageDealtSeries: number[];
  /** True if the harness caught an exception during this run. */
  crashed: boolean;
}
